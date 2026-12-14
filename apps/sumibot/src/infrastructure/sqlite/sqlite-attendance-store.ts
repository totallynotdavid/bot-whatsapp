import type { DatabaseSync } from "@bot-whatsapp/whatsapp/sqlite";
import type { AttendanceStore } from "../../application/ports/attendance-store";
import type {
  AttendanceAction,
  AttendanceEvent,
  AttendanceRecord,
  OpeningPhoto,
} from "../../domain/attendance";

interface AttendanceRow {
  timestamp: string;
  manager_number: string;
  image_url: string;
}

export class SqliteAttendanceStore implements AttendanceStore {
  constructor(private readonly db: DatabaseSync) {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS library_attendance (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        timestamp TEXT NOT NULL,
        action TEXT NOT NULL,
        manager_number TEXT NOT NULL,
        image_url TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_attendance_action_time
        ON library_attendance (action, timestamp);
      CREATE TABLE IF NOT EXISTS librarians (
        manager_number TEXT PRIMARY KEY,
        full_name TEXT NOT NULL
      );
    `);
  }

  async record(entry: AttendanceRecord): Promise<void> {
    this.db
      .prepare(
        "INSERT INTO library_attendance (timestamp, action, manager_number, image_url) VALUES (?, ?, ?, ?)"
      )
      .run(
        entry.timestamp.toISOString(),
        entry.action,
        entry.managerNumber,
        entry.imageUrl
      );
  }

  async latest(action: AttendanceAction): Promise<AttendanceEvent | null> {
    const row = this.db
      .prepare(
        "SELECT timestamp, manager_number FROM library_attendance WHERE action = ? ORDER BY timestamp DESC LIMIT 1"
      )
      .get(action) as
      | Pick<AttendanceRow, "timestamp" | "manager_number">
      | undefined;

    return row
      ? {
          managerNumber: row.manager_number,
          timestamp: new Date(row.timestamp),
        }
      : null;
  }

  async openingsBetween(from: Date, to: Date): Promise<OpeningPhoto[]> {
    const rows = this.db
      .prepare(
        `SELECT image_url, timestamp, manager_number
         FROM library_attendance
         WHERE action = 'open' AND timestamp >= ? AND timestamp <= ?
         ORDER BY timestamp ASC`
      )
      .all(from.toISOString(), to.toISOString()) as unknown as AttendanceRow[];

    return rows.map((row) => ({
      managerNumber: row.manager_number,
      imageUrl: row.image_url,
      timestamp: new Date(row.timestamp),
    }));
  }

  async librarianName(managerNumber: string): Promise<string | null> {
    const row = this.db
      .prepare("SELECT full_name FROM librarians WHERE manager_number = ?")
      .get(managerNumber) as { full_name: string } | undefined;

    return row?.full_name ?? null;
  }

  registerLibrarian(managerNumber: string, fullName: string): void {
    this.db
      .prepare(
        `INSERT INTO librarians (manager_number, full_name)
         VALUES (?, ?)
         ON CONFLICT(manager_number) DO UPDATE SET full_name = excluded.full_name`
      )
      .run(managerNumber, fullName);
  }
}
