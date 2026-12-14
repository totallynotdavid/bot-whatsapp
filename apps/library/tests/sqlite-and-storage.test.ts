import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase } from "@bot-whatsapp/whatsapp/sqlite";
import { describe, expect, test } from "vitest";
import { SqliteAttendanceStore } from "../src/infrastructure/sqlite/sqlite-attendance-store";
import { SqliteEventLog } from "../src/infrastructure/sqlite/sqlite-event-log";
import {
  LocalPhotoReader,
  LocalPhotoStorage,
} from "../src/infrastructure/storage/local-photo-storage";
import { makeMessage } from "./fixtures";

describe("library SQLite repositories and local storage", () => {
  test("persists attendance events, librarian names, and redacted event logs", async () => {
    const db = openDatabase(":memory:");
    try {
      const store = new SqliteAttendanceStore(db);
      const log = new SqliteEventLog(db);

      store.registerLibrarian("51911111111", "Ana Perez");
      await expect(store.librarianName("51911111111")).resolves.toBe(
        "Ana Perez"
      );

      const t1 = new Date("2026-12-14T08:00:00Z");
      const t2 = new Date("2026-12-14T18:00:00Z");
      await store.record({
        action: "open",
        managerNumber: "51911111111",
        imageUrl: "51911111111/open.jpg",
        timestamp: t1,
      });
      await store.record({
        action: "close",
        managerNumber: "51911111111",
        imageUrl: "51911111111/close.jpg",
        timestamp: t2,
      });

      await expect(store.latest("open")).resolves.toEqual({
        managerNumber: "51911111111",
        timestamp: t1,
      });
      await expect(store.latest("close")).resolves.toEqual({
        managerNumber: "51911111111",
        timestamp: t2,
      });
      await expect(
        store.openingsBetween(
          new Date("2026-12-14T00:00:00Z"),
          new Date("2026-12-14T23:59:59Z")
        )
      ).resolves.toEqual([
        {
          managerNumber: "51911111111",
          imageUrl: "51911111111/open.jpg",
          timestamp: t1,
        },
      ]);

      const msg = makeMessage({ text: "!abierto" });
      await log.commandUsed({
        commandId: "!abierto",
        commandName: "abierto",
        message: msg,
        phone: "51911111111",
        at: t1,
      });
      await log.failed({
        message: msg,
        phone: "51911111111",
        error: new Error("sensitive message text"),
        at: t1,
      });

      const errorRow = db
        .prepare("SELECT user_phone_number, error_type FROM error_logs")
        .get() as { user_phone_number: string; error_type: string };
      expect({ ...errorRow }).toEqual({
        user_phone_number: "***1111",
        error_type: "Error",
      });
    } finally {
      db.close();
    }
  });

  test("LocalPhotoStorage writes under PHOTOS_DIR and LocalPhotoReader blocks path traversal", async () => {
    const dir = mkdtempSync(join(tmpdir(), "library-photos-test-"));
    try {
      const storage = new LocalPhotoStorage(dir);
      const reader = new LocalPhotoReader(dir);

      const key = await storage.upload("51911111111", Buffer.from("jpeg-data"));
      const downloaded = await reader.download(key);
      expect(readFileSync(downloaded.filePath, "utf8")).toBe("jpeg-data");

      await expect(reader.download("../etc/passwd")).rejects.toThrow(
        /Invalid photo path/
      );
      await expect(reader.download("/etc/passwd")).rejects.toThrow(
        /Invalid photo path/
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
