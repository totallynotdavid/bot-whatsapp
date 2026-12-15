import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import {
  importAuthKey,
  keepAuthBackedUp,
  restoreAuth,
  type AuthStore,
} from "../../src/gateway";

const KEY = Buffer.alloc(32, 7).toString("base64");
const folders: string[] = [];

afterEach(async () => {
  await Promise.all(folders.splice(0).map((f) => rm(f, { recursive: true })));
});

function folder() {
  const path = mkdtempSync(join(tmpdir(), "auth-backup-"));
  folders.push(path);
  return path;
}

function memoryStore() {
  const copies = new Map<string, Uint8Array>();
  const store: AuthStore = {
    read: async (channel) => copies.get(channel) ?? null,
    write: async (channel, bytes) => void copies.set(channel, bytes),
    erase: async (channel) => void copies.delete(channel),
  };
  return { copies, store };
}

function login(dir: string, creds = "{}") {
  mkdirSync(join(dir, "auth"), { recursive: true });
  writeFileSync(join(dir, "auth", "creds.json"), creds);
  writeFileSync(join(dir, "auth", "session-1.json"), '{"k":1}');
  writeFileSync(join(dir, "auth", "messages.sqlite"), "not json, not copied");
}

const options = (dir: string, store: AuthStore, key: CryptoKey) => ({
  channel: "ch-1",
  folder: dir,
  key,
  store,
  logger: () => {},
  quietMs: 20,
  maxWaitMs: 200,
});

describe("login backup", () => {
  test("a stopped session leaves a copy that restores on an empty disk", async () => {
    const key = await importAuthKey(KEY);
    const { store, copies } = memoryStore();
    const first = folder();
    login(first, '{"me":"x"}');

    const backup = keepAuthBackedUp(options(first, store, key));
    await backup.stop();

    expect(copies.has("ch-1")).toBe(true);
    const second = folder();
    const result = await restoreAuth({
      channel: "ch-1",
      dir: join(second, "auth"),
      key,
      store,
    });
    expect(result).toBe("restored");
    expect(readFileSync(join(second, "auth", "creds.json"), "utf8")).toBe(
      '{"me":"x"}'
    );
    expect(() => readFileSync(join(second, "auth", "messages.sqlite"))).toThrow(
      "ENOENT"
    );
  });

  test("a change is copied after a quiet moment", async () => {
    const key = await importAuthKey(KEY);
    const { store, copies } = memoryStore();
    const dir = folder();
    login(dir);
    const backup = keepAuthBackedUp(options(dir, store, key));
    await backup.stop();
    const before = copies.get("ch-1");

    const live = keepAuthBackedUp(options(dir, store, key));
    writeFileSync(join(dir, "auth", "session-1.json"), '{"k":2}');
    await new Promise((done) => setTimeout(done, 150));
    await live.stop();

    expect(copies.get("ch-1")).not.toEqual(before);
  });

  test("an existing login is not overwritten by a restore", async () => {
    const key = await importAuthKey(KEY);
    const { store } = memoryStore();
    const dir = folder();
    login(dir, '{"mine":true}');

    const result = await restoreAuth({
      channel: "ch-1",
      dir: join(dir, "auth"),
      key,
      store,
    });

    expect(result).toBe("present");
    expect(readFileSync(join(dir, "auth", "creds.json"), "utf8")).toBe(
      '{"mine":true}'
    );
  });

  test("a store that fails stops the restore instead of pairing afresh", async () => {
    const key = await importAuthKey(KEY);
    const store: AuthStore = {
      read: async () => {
        throw new Error("The auth store answered 500 to a read");
      },
      write: async () => {},
      erase: async () => {},
    };

    await expect(
      restoreAuth({ channel: "ch-1", dir: join(folder(), "auth"), key, store })
    ).rejects.toThrow("500");
  });

  test("a copy made for one channel does not open as another", async () => {
    const key = await importAuthKey(KEY);
    const { store, copies } = memoryStore();
    const dir = folder();
    login(dir);
    await keepAuthBackedUp(options(dir, store, key)).stop();
    copies.set("ch-2", copies.get("ch-1")!);

    await expect(
      restoreAuth({ channel: "ch-2", dir: join(folder(), "auth"), key, store })
    ).rejects.toThrow(/.+/);
  });

  test("a logout erases the copy, but a fresh disk never does", async () => {
    const key = await importAuthKey(KEY);
    const { store, copies } = memoryStore();
    const dir = folder();
    login(dir);
    await keepAuthBackedUp(options(dir, store, key)).stop();

    const fresh = folder();
    await keepAuthBackedUp(options(fresh, store, key)).stop();
    expect(copies.has("ch-1")).toBe(true);

    const live = keepAuthBackedUp(options(dir, store, key));
    await rm(join(dir, "auth"), { recursive: true });
    await live.stop();
    expect(copies.has("ch-1")).toBe(false);
  });
});
