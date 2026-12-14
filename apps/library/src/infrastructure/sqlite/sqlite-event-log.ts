import { redactError, redactPhone } from "@bot-whatsapp/whatsapp";
import type { DatabaseSync } from "@bot-whatsapp/whatsapp/sqlite";
import type { EventLog } from "../../application/ports/event-log";

export class SqliteEventLog implements EventLog {
  constructor(private readonly db: DatabaseSync) {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS command_usage (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        command_id TEXT NOT NULL,
        user_phone_number TEXT NOT NULL,
        command_name TEXT NOT NULL,
        execution_timestamp TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS error_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        message_id TEXT NOT NULL,
        user_phone_number TEXT NOT NULL,
        error_timestamp TEXT NOT NULL,
        error_type TEXT NOT NULL
      );
    `);
  }

  async commandUsed(
    entry: Parameters<EventLog["commandUsed"]>[0]
  ): Promise<void> {
    this.db
      .prepare(
        "INSERT INTO command_usage (command_id, user_phone_number, command_name, execution_timestamp) VALUES (?, ?, ?, ?)"
      )
      .run(
        entry.commandId,
        redactPhone(entry.message.senderPhone),
        entry.commandName,
        entry.at.toISOString()
      );
  }

  async failed(entry: Parameters<EventLog["failed"]>[0]): Promise<void> {
    this.db
      .prepare(
        "INSERT INTO error_logs (message_id, user_phone_number, error_timestamp, error_type) VALUES (?, ?, ?, ?)"
      )
      .run(
        entry.message.ref.id,
        redactPhone(entry.message.senderPhone),
        entry.at.toISOString(),
        redactError(entry.error)
      );
  }
}
