import type { DatabaseSync } from "../sqlite";
import { encodeJson, decodeJson } from "../transport/json";
import type { SendOutcome, Transport } from "../transport";
import type { SendCall } from "./wire";

const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

// Sends each key at most once. The key is written before the send, so a crash
// in between leaves a mark that says the message may have left.
export class Sends {
  private readonly inFlight = new Map<string, Promise<SendOutcome>>();

  constructor(
    private readonly db: DatabaseSync,
    private readonly transport: Transport
  ) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS gateway_sends (
        key TEXT PRIMARY KEY, outcome TEXT, created_at INTEGER NOT NULL
      );
    `);
    db.prepare("DELETE FROM gateway_sends WHERE created_at < ?").run(
      Date.now() - RETENTION_MS
    );
  }

  send(call: SendCall): Promise<SendOutcome> {
    const running = this.inFlight.get(call.key);
    if (running) return running;

    const row = this.db
      .prepare("SELECT outcome FROM gateway_sends WHERE key = ?")
      .get(call.key);
    if (row) {
      // No outcome and nothing running: a previous process died mid-send.
      return Promise.resolve(
        row["outcome"]
          ? decodeJson<SendOutcome>(String(row["outcome"]))
          : { kind: "ambiguous", reason: "the gateway stopped while sending" }
      );
    }

    this.db
      .prepare("INSERT INTO gateway_sends (key, created_at) VALUES (?, ?)")
      .run(call.key, Date.now());
    const run = this.perform(call).finally(() =>
      this.inFlight.delete(call.key)
    );
    this.inFlight.set(call.key, run);
    return run;
  }

  // Resolves once every send that started has its outcome written.
  async idle(): Promise<void> {
    await Promise.allSettled(this.inFlight.values());
  }

  private async perform({ key, chat, content, replyTo }: SendCall) {
    const outcome = await this.transport.send(chat, content, replyTo);
    // A transient failure sent nothing, so a repeat must try again.
    if (outcome.kind === "transient") {
      this.db.prepare("DELETE FROM gateway_sends WHERE key = ?").run(key);
    } else {
      this.db
        .prepare("UPDATE gateway_sends SET outcome = ? WHERE key = ?")
        .run(encodeJson(outcome), key);
    }
    return outcome;
  }
}
