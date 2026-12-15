import {
  proto,
  type WAMessage,
  type WAMessageKey,
} from "@whiskeysockets/baileys";
import type { DatabaseSync } from "../sqlite";

const MAX_ENTRIES = 2000;
const BYTES_TAG = "__wa_bytes__";

function encodeMessage(message: WAMessage): string {
  return JSON.stringify(message, (_key, value: unknown) => {
    if (value instanceof Uint8Array) {
      return {
        [BYTES_TAG]: Buffer.from(
          value.buffer,
          value.byteOffset,
          value.byteLength
        ).toString("base64"),
      };
    }
    if (
      value &&
      typeof value === "object" &&
      (value as { type?: unknown }).type === "Buffer" &&
      Array.isArray((value as { data?: unknown }).data)
    ) {
      return {
        [BYTES_TAG]: Buffer.from((value as { data: number[] }).data).toString(
          "base64"
        ),
      };
    }
    return value;
  });
}

// A protobuf message serializes its enums as names, which its encoder writes
// as zero, so a stored message goes back through fromObject.
function decodeMessage(raw: string): WAMessage {
  const parsed = JSON.parse(raw, (_key, value: unknown) => {
    if (
      value &&
      typeof value === "object" &&
      BYTES_TAG in value &&
      typeof (value as Record<string, unknown>)[BYTES_TAG] === "string"
    ) {
      return Buffer.from(
        (value as Record<string, string>)[BYTES_TAG]!,
        "base64"
      );
    }
    return value;
  }) as WAMessage;
  if (parsed.message) {
    parsed.message = proto.Message.fromObject(parsed.message);
  }
  return parsed;
}

export class MessageStore {
  private readonly messages = new Map<string, WAMessage>();
  private nextSeq = 0;

  constructor(private readonly db?: DatabaseSync) {
    if (this.db) {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS baileys_messages (
          id TEXT PRIMARY KEY,
          payload TEXT NOT NULL,
          seq INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_baileys_messages_seq
          ON baileys_messages (seq);
      `);
      const maxRow = this.db
        .prepare(
          "SELECT COALESCE(MAX(seq), 0) AS max_seq FROM baileys_messages"
        )
        .get() as { max_seq: number };
      this.nextSeq = maxRow.max_seq;
    }
  }

  record(message: WAMessage): void {
    const id = message.key.id;
    if (!id) return;

    if (this.db) {
      const seq = ++this.nextSeq;
      this.db
        .prepare(
          `INSERT INTO baileys_messages (id, payload, seq)
           VALUES (?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET payload = excluded.payload, seq = excluded.seq`
        )
        .run(id, encodeMessage(message), seq);
      this.db
        .prepare(
          `DELETE FROM baileys_messages
           WHERE id IN (
             SELECT id FROM baileys_messages ORDER BY seq DESC LIMIT -1 OFFSET ?
           )`
        )
        .run(MAX_ENTRIES);
      return;
    }

    if (!this.messages.has(id) && this.messages.size >= MAX_ENTRIES) {
      const oldest = this.messages.keys().next().value;
      if (oldest !== undefined) this.messages.delete(oldest);
    }
    this.messages.set(id, message);
  }

  // Like record(), but never overwrites an id already present. Used for a
  // reply's quoted message (see buildQuotedMessage), which is only a
  // reconstructed stub: if the quoted message was itself received live and
  // is already stored under its real key, that real record must win.
  recordIfAbsent(message: WAMessage): void {
    const id = message.key.id;
    if (id && this.get(id) !== undefined) return;
    this.record(message);
  }

  // Baileys asks for a message again when a recipient could not decrypt it.
  forResend(key: WAMessageKey): proto.IMessage | undefined {
    const stored = key.id ? this.get(key.id) : undefined;
    if (!stored || Boolean(stored.key.fromMe) !== Boolean(key.fromMe)) {
      return undefined;
    }
    return stored.message ?? undefined;
  }

  get(messageId: string): WAMessage | undefined {
    if (this.db) {
      const row = this.db
        .prepare("SELECT payload FROM baileys_messages WHERE id = ?")
        .get(messageId) as { payload: string } | undefined;
      return row ? decodeMessage(row.payload) : undefined;
    }
    return this.messages.get(messageId);
  }
}
