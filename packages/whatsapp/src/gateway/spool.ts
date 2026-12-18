import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "../sqlite";
import { encodeJson } from "../transport/json";
import type { Inbound, Logger } from "../transport";
import { signedHeaders, type EventEnvelope } from "./wire";

const FIRST_RETRY_MS = 1_000;
const MAX_RETRY_MS = 60_000;
const GIVE_UP_MS = 24 * 60 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 30_000;
// Statuses that say the receiver is not there, as opposed to one event failing.
const UNAVAILABLE: ReadonlySet<number> = new Set([502, 503, 504]);

export type Post = (url: string, init: RequestInit) => Promise<Response>;

export interface SpoolOptions {
  readonly db: DatabaseSync;
  readonly channel: string;
  readonly url: string;
  readonly secret: string;
  readonly log: Logger;
  readonly post: Post;
}

interface Row {
  seq: number;
  id: string;
  body: string;
  attempts: number;
  created_at: number;
}

// Events one chat must receive in order share a lane. A lane whose event keeps
// failing does not hold the others back.
function lane(event: Inbound): string {
  switch (event.kind) {
    case "message":
    case "own-message":
      return `chat:${event.message.chat.id}`;
    case "status":
      return `chat:${event.ref.chat.id}`;
    case "contact":
      return `contact:${event.contact.user.id}`;
    case "session":
      return "session";
    case "typing":
      return `chat:${event.chat.id}`;
  }
}

const backoff = (attempts: number) =>
  Math.min(MAX_RETRY_MS, FIRST_RETRY_MS * 2 ** attempts) *
  (0.5 + Math.random() / 2);

// Every event is on disk before anything tries to deliver it, and leaves only
// when the receiver has taken it.
export class Spool {
  private running?: Promise<void>;
  private timer?: ReturnType<typeof setTimeout>;
  private downUntil = 0;
  private downAttempts = 0;
  private closed = false;

  constructor(private readonly options: SpoolOptions) {
    options.db.exec(`
      CREATE TABLE IF NOT EXISTS gateway_spool (
        seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL,
        lane TEXT NOT NULL, body TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0, next_at INTEGER NOT NULL DEFAULT 0,
        dead INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS gateway_spool_lane
        ON gateway_spool (dead, lane, seq);
    `);
  }

  add(event: Inbound): void {
    const id = randomUUID();
    // Only the latest session state matters.
    if (event.kind === "session") {
      this.options.db
        .prepare("DELETE FROM gateway_spool WHERE lane = 'session'")
        .run();
    }
    const envelope: EventEnvelope = {
      id,
      channel: this.options.channel,
      event,
    };
    this.options.db
      .prepare(
        "INSERT INTO gateway_spool (id, lane, body, created_at) VALUES (?, ?, ?, ?)"
      )
      .run(id, lane(event), encodeJson(envelope), Date.now());
    void this.deliver();
  }

  // Posts an event once and keeps nothing. For events that are wrong when late.
  notify(event: Inbound): void {
    const { url, secret, post, channel } = this.options;
    const body = encodeJson({
      id: randomUUID(),
      channel,
      event,
    } satisfies EventEnvelope);
    void post(url, {
      method: "POST",
      headers: signedHeaders(secret, body),
      body,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    }).catch(() => {});
  }

  counts(): { pending: number; dead: number } {
    const row = this.options.db
      .prepare(
        `SELECT COUNT(*) FILTER (WHERE dead = 0) AS pending,
         COUNT(*) FILTER (WHERE dead = 1) AS dead FROM gateway_spool`
      )
      .get();
    return { pending: Number(row?.["pending"]), dead: Number(row?.["dead"]) };
  }

  // Gives the events that were given up on another day of attempts.
  revive(): number {
    const { changes } = this.options.db
      .prepare(
        `UPDATE gateway_spool SET dead = 0, attempts = 0, next_at = 0,
         created_at = ? WHERE dead = 1`
      )
      .run(Date.now());
    void this.deliver();
    return Number(changes);
  }

  // Delivers everything that is due. Calls made while a run is going share it.
  deliver(): Promise<void> {
    this.running ??= this.run();
    return this.running;
  }

  async close(): Promise<void> {
    this.closed = true;
    clearTimeout(this.timer);
    await this.running;
  }

  private async run(): Promise<void> {
    // Lets deliver() hold this run before it can finish.
    await null;
    try {
      clearTimeout(this.timer);
      while (!this.closed && Date.now() >= this.downUntil) {
        const row = this.nextDue();
        if (!row) break;
        await this.attempt(row);
      }
      this.schedule();
    } finally {
      this.running = undefined;
    }
  }

  // The oldest event of each lane is the only one that may go.
  private nextDue(): Row | undefined {
    return this.options.db
      .prepare(
        `SELECT * FROM gateway_spool WHERE seq IN
           (SELECT MIN(seq) FROM gateway_spool WHERE dead = 0 GROUP BY lane)
         AND next_at <= ? ORDER BY seq LIMIT 1`
      )
      .get(Date.now()) as Row | undefined;
  }

  private schedule(): void {
    if (this.closed) return;
    const next = this.options.db
      .prepare(
        `SELECT MIN(next_at) AS at FROM gateway_spool WHERE seq IN
           (SELECT MIN(seq) FROM gateway_spool WHERE dead = 0 GROUP BY lane)`
      )
      .get()?.["at"];
    if (next === null || next === undefined) return;
    const due = Math.max(Number(next), this.downUntil) - Date.now();
    this.timer = setTimeout(() => void this.deliver(), Math.max(due, 0));
  }

  private async attempt(row: Row): Promise<void> {
    const { url, secret, post, db } = this.options;
    let status: number | undefined;
    let failure: string;
    try {
      const response = await post(url, {
        method: "POST",
        headers: signedHeaders(secret, row.body),
        body: row.body,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (response.ok) {
        this.downAttempts = 0;
        db.prepare("DELETE FROM gateway_spool WHERE seq = ?").run(row.seq);
        return;
      }
      status = response.status;
      failure = `status ${status}`;
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
    }

    if (status === undefined || UNAVAILABLE.has(status)) {
      this.downUntil = Date.now() + backoff(this.downAttempts++);
    }
    const dead = Date.now() - Number(row.created_at) > GIVE_UP_MS;
    db.prepare(
      "UPDATE gateway_spool SET attempts = ?, next_at = ?, dead = ? WHERE seq = ?"
    ).run(
      Number(row.attempts) + 1,
      Date.now() + backoff(Number(row.attempts)),
      dead ? 1 : 0,
      row.seq
    );
    this.options.log(
      dead ? "error" : "warn",
      dead ? "Gave up delivering an event" : "Could not deliver an event",
      { event: "gateway_delivery_failed", id: row.id, reason: failure }
    );
  }
}
