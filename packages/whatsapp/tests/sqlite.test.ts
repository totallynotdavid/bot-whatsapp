import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { openDatabase } from "../src/sqlite";

describe("openDatabase", () => {
  test("opens an in-memory database with foreign keys enabled", () => {
    const db = openDatabase(":memory:");
    try {
      db.exec(
        "CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT NOT NULL)"
      );
      db.prepare("INSERT INTO items (name) VALUES (?)").run("alpha");
      const row = db.prepare("SELECT id, name FROM items").get() as {
        id: number;
        name: string;
      };
      expect({ ...row }).toEqual({ id: 1, name: "alpha" });
      const fk = db.prepare("PRAGMA foreign_keys").get() as {
        foreign_keys: number;
      };
      expect(fk.foreign_keys).toBe(1);
    } finally {
      db.close();
    }
  });

  test("creates parent directories for file-backed databases", () => {
    const dir = mkdtempSync(join(tmpdir(), "bot-whatsapp-sqlite-"));
    try {
      const dbPath = join(dir, "nested", "bot.sqlite");
      const db = openDatabase(dbPath);
      try {
        const journal = db.prepare("PRAGMA journal_mode").get() as {
          journal_mode: string;
        };
        expect(journal.journal_mode.toLowerCase()).toBe("wal");
      } finally {
        db.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
