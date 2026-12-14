import type { ChatRef, MessageRef } from "@bot-whatsapp/transport";
import type { DatabaseSync } from "@bot-whatsapp/whatsapp/sqlite";

// Longer than any backend redelivers, and than the longest reply window.
const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

// What this bot has already received: the dedupe for every adapter, and when
// each chat last wrote, which the reply window needs.
export class Inbox {
  constructor(private readonly db: DatabaseSync) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS core_inbox (
        channel TEXT NOT NULL, chat_id TEXT NOT NULL, id TEXT NOT NULL,
        at INTEGER NOT NULL, PRIMARY KEY (channel, chat_id, id)
      );
      CREATE TABLE IF NOT EXISTS core_seen (
        channel TEXT NOT NULL, chat_id TEXT NOT NULL, at INTEGER NOT NULL,
        PRIMARY KEY (channel, chat_id)
      );
    `);
    db.prepare("DELETE FROM core_inbox WHERE at < ?").run(
      Date.now() - RETENTION_MS
    );
  }

  seen(chat: ChatRef, at: Date): void {
    this.db
      .prepare(
        `INSERT INTO core_seen VALUES (?, ?, ?) ON CONFLICT (channel, chat_id)
         DO UPDATE SET at = MAX(at, excluded.at)`
      )
      .run(chat.channel, chat.id, at.getTime());
  }

  lastSeen(chat: ChatRef): number | null {
    const row = this.db
      .prepare("SELECT at FROM core_seen WHERE channel = ? AND chat_id = ?")
      .get(chat.channel, chat.id);
    return row ? Number(row["at"]) : null;
  }

  // False when this message was claimed before. A claimed message is never run
  // again, so a crash while a command runs loses it instead of repeating it.
  claim(ref: MessageRef): boolean {
    const { changes } = this.db
      .prepare("INSERT OR IGNORE INTO core_inbox VALUES (?, ?, ?, ?)")
      .run(ref.chat.channel, ref.chat.id, ref.id, Date.now());
    return Number(changes) === 1;
  }
}
