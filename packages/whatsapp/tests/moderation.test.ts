import { describe, expect, test } from "vitest";
import { ModerationGuard } from "../src/moderation";
import { openDatabase } from "../src/sqlite";

describe("ModerationGuard", () => {
  test("never allows removing the bot itself or the caller", () => {
    const db = openDatabase(":memory:");
    try {
      const guard = new ModerationGuard(db);
      const chatId = "120363000000000001@g.us";

      expect(
        guard.evaluateRemoval({
          chatId,
          targetId: "51900000001",
          issuerId: "51911111111",
          selfId: "51900000001",
        })
      ).toEqual({ action: "refuse", reason: "bot" });

      expect(
        guard.evaluateRemoval({
          chatId,
          targetId: "51911111111",
          issuerId: "51911111111",
          selfId: "51900000001",
        })
      ).toEqual({ action: "refuse", reason: "self" });

      expect(guard.listLog(chatId).map((e) => e.outcome)).toEqual([
        "refused:self",
        "refused:bot",
      ]);
    } finally {
      db.close();
    }
  });

  test("warns on first kick and kicks on second within the window", () => {
    const db = openDatabase(":memory:");
    try {
      const guard = new ModerationGuard(db);
      const chatId = "120363000000000002@g.us";
      const t0 = new Date("2026-12-14T12:00:00Z");

      const first = guard.evaluateRemoval({
        chatId,
        targetId: "51922222222",
        issuerId: "51911111111",
        selfId: "51900000001",
        now: t0,
      });
      expect(first).toEqual({ action: "warn", warningCount: 1 });

      const second = guard.evaluateRemoval({
        chatId,
        targetId: "51922222222",
        issuerId: "51911111111",
        selfId: "51900000001",
        now: new Date("2026-12-14T13:00:00Z"),
      });
      expect(second).toEqual({ action: "kick" });
      guard.recordRemovalResult({
        chatId,
        targetId: "51922222222",
        issuerId: "51911111111",
        succeeded: true,
        now: new Date("2026-12-14T13:00:00Z"),
      });

      expect(guard.listLog(chatId).map((e) => e.outcome)).toEqual([
        "kicked",
        "warned",
      ]);
    } finally {
      db.close();
    }
  });

  test("enforces the per-group daily removal cap", () => {
    const db = openDatabase(":memory:");
    try {
      const guard = new ModerationGuard(db);
      const chatId = "120363000000000003@g.us";
      guard.updateSettings(chatId, { warnFirst: false, maxPerDay: 2 });
      const now = new Date("2026-12-14T15:00:00Z");

      for (const targetId of ["51922222221", "51922222222"]) {
        const decision = guard.evaluateRemoval({
          chatId,
          targetId,
          issuerId: "51911111111",
          selfId: "51900000001",
          now,
        });
        expect(decision).toEqual({ action: "kick" });
        guard.recordRemovalResult({
          chatId,
          targetId,
          issuerId: "51911111111",
          succeeded: true,
          now,
        });
      }

      const capped = guard.evaluateRemoval({
        chatId,
        targetId: "51922222223",
        issuerId: "51911111111",
        selfId: "51900000001",
        now,
      });
      expect(capped).toEqual({
        action: "refuse",
        reason: "daily-cap",
        limit: 2,
      });
    } finally {
      db.close();
    }
  });
});
