import { describe, expect, test } from "vitest";
import { FeatureRegistry } from "../src/features";
import { openDatabase } from "../src/sqlite";

const DEFINITIONS = [
  {
    key: "sticker",
    title: "Stickers",
    description: "Convierte imágenes y videos en stickers.",
    commands: ["sticker"],
  },
  {
    key: "moderation",
    title: "Moderación",
    description: "Advertencias y expulsiones con límites.",
    commands: ["kick", "warn"],
  },
  {
    key: "say",
    title: "Notas de voz",
    description: "Convierte texto a voz.",
    commands: ["say"],
    defaultEnabled: false,
  },
] as const;

describe("FeatureRegistry", () => {
  test("tracks default states and persists per-chat overrides in SQLite", () => {
    const db = openDatabase(":memory:");
    try {
      const registry = new FeatureRegistry(db, DEFINITIONS);

      expect(registry.isEnabled("chat-1", "sticker")).toBe(true);
      expect(registry.isEnabled("chat-1", "say")).toBe(false);
      expect(registry.isCommandEnabled("chat-1", "kick")).toBe(true);
      expect(registry.isCommandEnabled("chat-1", "say")).toBe(false);
      expect(registry.isCommandEnabled("chat-1", "help")).toBe(true);

      expect(registry.setEnabled("chat-1", "moderation", false)).toBe(true);
      expect(registry.setEnabled("chat-1", "say", true)).toBe(true);
      expect(registry.setEnabled("chat-1", "missing", true)).toBe(false);

      expect(registry.isCommandEnabled("chat-1", "kick")).toBe(false);
      expect(registry.isCommandEnabled("chat-1", "warn")).toBe(false);
      expect(registry.isCommandEnabled("chat-1", "say")).toBe(true);
      // Other chats keep defaults.
      expect(registry.isCommandEnabled("chat-2", "kick")).toBe(true);
      expect(registry.isCommandEnabled("chat-2", "say")).toBe(false);

      expect(
        registry.statusForChat("chat-1").map((s) => [s.feature.key, s.enabled])
      ).toEqual([
        ["sticker", true],
        ["moderation", false],
        ["say", true],
      ]);
    } finally {
      db.close();
    }
  });

  test("rejects duplicate keys or overlapping commands", () => {
    const db = openDatabase(":memory:");
    try {
      expect(
        () =>
          new FeatureRegistry(db, [
            { key: "a", title: "A", description: "", commands: ["ping"] },
            { key: "b", title: "B", description: "", commands: ["ping"] },
          ])
      ).toThrow(/claimed/);
    } finally {
      db.close();
    }
  });
});
