import { rmSync } from "node:fs";
import { rm } from "node:fs/promises";
import type {
  ChatRef,
  Logger,
  MessageRef,
  Outgoing,
  SendOutcome,
  Transport,
} from "@bot-whatsapp/transport";
import type { DatabaseSync } from "@bot-whatsapp/whatsapp/sqlite";

export interface SendRequest {
  readonly chat: ChatRef;
  readonly content: Outgoing;
  readonly replyTo?: MessageRef;
  // Queued in its place when the content finally fails.
  readonly fallback?: Outgoing;
  // A temporary file the outbox deletes once the send is sent or failed.
  readonly cleanup?: string;
}

// Queued means not sent yet: the next start sends it.
export type Delivery = SendOutcome | { readonly kind: "queued" };

export interface SendPolicy {
  // Least time between two sends on the channel.
  readonly minGapMs?: number;
  // Holds everything in the queue while true.
  readonly paused?: () => boolean;
}

export const TRANSIENT_RETRY_MS = [5_000, 30_000, 120_000, 600_000] as const;
const AMBIGUOUS_RETRY_MS = 5_000;
const PAUSE_CHECK_MS = 5_000;
const HOUR_MS = 60 * 60 * 1000;
const RETENTION_MS = 7 * 24 * HOUR_MS;

interface Row {
  seq: number;
  chat: string;
  content: string;
  reply_to: string | null;
  fallback: string | null;
  cleanup: string | null;
  attempts: number;
  ambiguous: number;
  next_at: number;
}

export interface OutboxOptions {
  readonly transport: Transport;
  readonly db: DatabaseSync;
  readonly log: Logger;
  readonly policy?: SendPolicy;
  readonly lastSeen?: (chat: ChatRef) => number | null;
}

// Every send of one channel. Rows survive a restart, and one chat's rows go out
// in the order they were queued.
export class Outbox {
  private readonly transport: Transport;
  private readonly db: DatabaseSync;
  private readonly draining = new Map<string, Promise<void>>();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly waiters = new Map<number, (outcome: Delivery) => void>();
  private nextSlot = 0;
  private closing = false;
  private sealed = false;

  constructor(private readonly options: OutboxOptions) {
    this.transport = options.transport;
    this.db = options.db;
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS core_outbox (
        seq INTEGER PRIMARY KEY AUTOINCREMENT, channel TEXT NOT NULL,
        chat_id TEXT NOT NULL, chat TEXT NOT NULL, content TEXT NOT NULL,
        reply_to TEXT, fallback TEXT, cleanup TEXT,
        state TEXT NOT NULL DEFAULT 'queued', attempts INTEGER NOT NULL DEFAULT 0,
        ambiguous INTEGER NOT NULL DEFAULT 0, next_at INTEGER NOT NULL DEFAULT 0,
        reason TEXT, created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS core_outbox_pending
        ON core_outbox (channel, state, chat_id, seq);
    `);
  }

  // Settles what a previous process left and sends what is still queued.
  start(): void {
    const { channel } = this.transport;
    this.db
      .prepare("DELETE FROM core_outbox WHERE created_at < ? AND state != ?")
      .run(Date.now() - RETENTION_MS, "queued");
    // A row left in 'sending' may have gone out: it gets the one ambiguous retry.
    const spent = this.db
      .prepare(
        `SELECT cleanup FROM core_outbox
         WHERE channel = ? AND state = 'sending' AND ambiguous = 1`
      )
      .all(channel);
    for (const row of spent) {
      if (row["cleanup"]) rmSync(String(row["cleanup"]), { force: true });
    }
    this.db
      .prepare(
        `UPDATE core_outbox SET state = 'failed', reason = 'interrupted twice'
         WHERE channel = ? AND state = 'sending' AND ambiguous = 1`
      )
      .run(channel);
    this.db
      .prepare(
        `UPDATE core_outbox SET state = 'queued', ambiguous = 1
         WHERE channel = ? AND state = 'sending'`
      )
      .run(channel);
    const chats = this.db
      .prepare(
        "SELECT DISTINCT chat_id FROM core_outbox WHERE channel = ? AND state = 'queued'"
      )
      .all(channel);
    for (const row of chats) this.drain(String(row["chat_id"]));
  }

  // Resolves when the send reaches a final state. On close(), a send that has
  // to wait resolves as queued.
  send(request: SendRequest): Promise<Delivery> {
    const seq = this.insert(request);
    if (this.sealed) return Promise.resolve({ kind: "queued" });
    const outcome = new Promise<Delivery>((resolve) => {
      this.waiters.set(seq, resolve);
    });
    this.drain(request.chat.id);
    return outcome;
  }

  // From now on each due row gets one more attempt and nothing waits for a
  // retry. What is left stays queued for the next start.
  close(): void {
    if (this.closing) return;
    this.closing = true;
    const chats = [...this.timers.keys()];
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    for (const chatId of chats) this.drain(chatId);
  }

  // Later sends are only queued: the database and transport are about to close.
  seal(): void {
    this.sealed = true;
  }

  async idle(): Promise<void> {
    while (this.draining.size > 0) {
      await Promise.all(this.draining.values());
    }
  }

  private insert(request: SendRequest): number {
    const { chat, content, replyTo, fallback, cleanup } = request;
    const { lastInsertRowid } = this.db
      .prepare(
        `INSERT INTO core_outbox
         (channel, chat_id, chat, content, reply_to, fallback, cleanup, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        this.transport.channel,
        chat.id,
        JSON.stringify(chat),
        encode(content),
        replyTo ? JSON.stringify(replyTo) : null,
        fallback ? encode(fallback) : null,
        cleanup ?? null,
        Date.now()
      );
    return Number(lastInsertRowid);
  }

  private drain(chatId: string): void {
    if (this.draining.has(chatId) || this.timers.has(chatId)) return;
    const run = this.sendQueued(chatId)
      .catch((error: unknown) => {
        this.options.log("error", "The outbox stopped on a chat", {
          error: error instanceof Error ? error.message : String(error),
        });
      })
      .finally(() => this.draining.delete(chatId));
    this.draining.set(chatId, run);
  }

  private async sendQueued(chatId: string): Promise<void> {
    // Lets drain() register this run before it can finish.
    await null;
    for (;;) {
      const row = this.db
        .prepare(
          `SELECT * FROM core_outbox
           WHERE channel = ? AND chat_id = ? AND state = 'queued'
           ORDER BY seq LIMIT 1`
        )
        .get(this.transport.channel, chatId) as Row | undefined;
      if (!row) return;

      const paused = this.options.policy?.paused?.() === true;
      const due = Number(row.next_at) - Date.now();
      if (paused || due > 0) {
        this.wait(chatId, Number(row.seq), paused ? PAUSE_CHECK_MS : due);
        return;
      }
      await this.takeSlot();
      await this.attempt(row);
    }
  }

  private wait(chatId: string, seq: number, ms: number): void {
    if (this.closing) {
      this.release(chatId, seq);
      return;
    }
    const timer = setTimeout(() => {
      this.timers.delete(chatId);
      this.drain(chatId);
    }, ms);
    this.timers.set(chatId, timer);
  }

  // Answers everyone waiting on a chat that will not be sent before exit.
  private release(chatId: string, fromSeq: number): void {
    const rows = this.db
      .prepare(
        "SELECT seq FROM core_outbox WHERE channel = ? AND chat_id = ? AND seq >= ?"
      )
      .all(this.transport.channel, chatId, fromSeq);
    for (const row of rows) {
      this.resolve(Number(row["seq"]), { kind: "queued" });
    }
  }

  private async takeSlot(): Promise<void> {
    const gap = this.options.policy?.minGapMs ?? 0;
    if (gap === 0) return;
    const slot = Math.max(Date.now(), this.nextSlot);
    this.nextSlot = slot + gap;
    if (slot > Date.now()) {
      await new Promise((done) => setTimeout(done, slot - Date.now()));
    }
  }

  private async attempt(row: Row): Promise<void> {
    const seq = Number(row.seq);
    const chat = JSON.parse(row.chat) as ChatRef;
    const content = decode(row.content);
    this.setState(seq, "sending");
    const outcome = this.windowClosed(chat, content)
      ? ({ kind: "permanent", reason: "The reply window is closed" } as const)
      : await this.transport.send(
          chat,
          content,
          row.reply_to ? (JSON.parse(row.reply_to) as MessageRef) : undefined
        );

    const attempts = Number(row.attempts) + 1;
    const delay =
      outcome.kind === "transient"
        ? TRANSIENT_RETRY_MS[Number(row.attempts)]
        : outcome.kind === "ambiguous" && !row.ambiguous
          ? AMBIGUOUS_RETRY_MS
          : undefined;
    if (delay !== undefined) {
      this.db
        .prepare(
          `UPDATE core_outbox SET state = 'queued', attempts = ?, ambiguous = ?,
           next_at = ?, reason = ? WHERE seq = ?`
        )
        .run(
          attempts,
          outcome.kind === "ambiguous" ? 1 : Number(row.ambiguous),
          Date.now() + delay,
          outcome.kind === "sent" ? null : outcome.reason,
          seq
        );
      return;
    }

    if (outcome.kind === "sent") {
      this.setState(seq, "sent");
    } else {
      this.setState(seq, "failed", outcome.reason);
      this.options.log("error", "Could not send a message", {
        outcome: outcome.kind,
        reason: outcome.reason,
      });
      if (row.fallback) {
        this.insert({ chat, content: decode(row.fallback) });
      }
    }
    if (row.cleanup) await rm(row.cleanup, { force: true });
    this.resolve(seq, outcome);
  }

  private windowClosed(chat: ChatRef, content: Outgoing): boolean {
    const hours = this.transport.replyWindowHours;
    if (hours === undefined || content.kind === "template") return false;
    const last = this.options.lastSeen?.(chat) ?? null;
    return last === null || Date.now() - last > hours * HOUR_MS;
  }

  private setState(seq: number, state: string, reason?: string): void {
    this.db
      .prepare("UPDATE core_outbox SET state = ?, reason = ? WHERE seq = ?")
      .run(state, reason ?? null, seq);
  }

  private resolve(seq: number, outcome: Delivery): void {
    this.waiters.get(seq)?.(outcome);
    this.waiters.delete(seq);
  }
}

function encode(content: Outgoing): string {
  return JSON.stringify(content, (_key, value: unknown) =>
    // A Buffer arrives here already turned into {type, data} by its toJSON.
    isBufferJson(value) || value instanceof Uint8Array
      ? {
          $bytes: Buffer.from(
            isBufferJson(value) ? value.data : value
          ).toString("base64"),
        }
      : value
  );
}

function isBufferJson(
  value: unknown
): value is { type: "Buffer"; data: number[] } {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { type?: unknown }).type === "Buffer" &&
    Array.isArray((value as { data?: unknown }).data)
  );
}

function decode(json: string): Outgoing {
  return JSON.parse(json, (_key, value: unknown) => {
    const bytes = (value as { $bytes?: unknown } | null)?.$bytes;
    return typeof bytes === "string" ? Buffer.from(bytes, "base64") : value;
  }) as Outgoing;
}
