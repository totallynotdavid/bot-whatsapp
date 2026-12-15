// A session's login is a folder of small files. The gateway keeps an encrypted
// copy of that folder in a store outside its disk, so a replacement gateway can
// take the session over without a new pairing.

import { existsSync, mkdirSync, watch } from "node:fs";
import { readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import type { Logger } from "../transport";

const CREDS = "creds.json";
const IV_BYTES = 12;

/** Where the encrypted copies live. `read` is null when none exists. */
export interface AuthStore {
  read(channel: string): Promise<Uint8Array | null>;
  write(channel: string, bytes: Uint8Array): Promise<void>;
  erase(channel: string): Promise<void>;
}

// Baileys keeps its retry store beside the keys. It changes on every message
// and a lost copy only costs a resend.
const isStore = (name: string) => name.startsWith("messages.sqlite");

async function pack(dir: string): Promise<Uint8Array> {
  const files: Record<string, string> = {};
  const names = (await readdir(dir)).filter((name) => !isStore(name));
  const contents = await Promise.all(
    names.map((name) => readFile(join(dir, name)))
  );
  names.forEach((name, index) => {
    const content = contents[index] as Buffer;
    // A write in progress leaves half a file. The caller tries again.
    if (name.endsWith(".json")) JSON.parse(content.toString("utf8"));
    files[name] = content.toString("base64");
  });
  return gzipSync(Buffer.from(JSON.stringify(files)));
}

async function unpack(bytes: Uint8Array, dir: string): Promise<void> {
  const files: Record<string, string> = JSON.parse(
    gunzipSync(bytes).toString("utf8")
  );
  const names = Object.keys(files);
  if (names.some((name) => name !== basename(name) || name.startsWith("."))) {
    throw new Error("The login copy names a file outside its folder");
  }
  await rm(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  await Promise.all(
    names.map((name) =>
      writeFile(join(dir, name), Buffer.from(files[name] as string, "base64"))
    )
  );
}

async function seal(key: CryptoKey, channel: string, bytes: Uint8Array) {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const cipher = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: new TextEncoder().encode(channel) },
    key,
    bytes as unknown as ArrayBuffer
  );
  return Buffer.concat([iv, new Uint8Array(cipher)]);
}

async function unseal(key: CryptoKey, channel: string, bytes: Uint8Array) {
  const plain = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: bytes.slice(0, IV_BYTES),
      additionalData: new TextEncoder().encode(channel),
    },
    key,
    bytes.slice(IV_BYTES) as unknown as ArrayBuffer
  );
  return new Uint8Array(plain);
}

/** A 32-byte key, base64 encoded. The channel id is bound to each copy. */
export function importAuthKey(base64: string): Promise<CryptoKey> {
  const raw = Buffer.from(base64, "base64");
  if (raw.length !== 32) throw new Error("The auth key must be 32 bytes");
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, [
    "encrypt",
    "decrypt",
  ]);
}

/**
 * Fills an empty login folder from the store. A store that fails leaves the
 * folder empty and throws, so the session never pairs afresh over a good copy.
 */
export async function restoreAuth(options: {
  channel: string;
  dir: string;
  key: CryptoKey;
  store: AuthStore;
}): Promise<"present" | "restored" | "none"> {
  const { channel, dir, key, store } = options;
  if (existsSync(join(dir, CREDS))) return "present";
  const sealed = await store.read(channel);
  if (!sealed) return "none";
  // Unpack beside the folder and rename, so a crash leaves no half login.
  const staging = `${dir}.restoring`;
  await unpack(await unseal(key, channel, sealed), staging);
  await rm(dir, { recursive: true, force: true });
  await rename(staging, dir);
  return "restored";
}

export interface BackupOptions {
  channel: string;
  /** The session folder. The login is its `auth` folder. */
  folder: string;
  key: CryptoKey;
  store: AuthStore;
  logger: Logger;
  /** Quiet time after a change before the copy is taken. */
  quietMs: number;
  /** The longest a change may wait while changes keep coming. */
  maxWaitMs: number;
}

/**
 * Copies the login to the store after it changes. A login that disappears is
 * erased from the store only once this process has seen it, so a gateway that
 * has not restored yet cannot delete the only copy.
 */
export function keepAuthBackedUp(options: BackupOptions) {
  const { channel, folder, key, store, logger, quietMs, maxWaitMs } = options;
  const dir = join(folder, "auth");
  let seen = existsSync(join(dir, CREDS));
  let quiet: ReturnType<typeof setTimeout> | undefined;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  let running: Promise<void> = Promise.resolve();
  let stopped = false;

  async function copy(): Promise<void> {
    const present = existsSync(join(dir, CREDS));
    if (!present) {
      if (seen) await store.erase(channel);
      seen = false;
      return;
    }
    seen = true;
    await store.write(channel, await seal(key, channel, await pack(dir)));
  }

  function flush(): Promise<void> {
    clearTimeout(quiet);
    clearTimeout(deadline);
    quiet = deadline = undefined;
    running = running.then(copy).catch((error) => {
      logger("warn", "The login copy failed", {
        channel,
        error: String(error),
      });
      if (!stopped) schedule(quietMs * 2);
    });
    return running;
  }

  function schedule(wait: number) {
    clearTimeout(quiet);
    quiet = setTimeout(() => void flush(), wait);
    deadline ??= setTimeout(() => void flush(), maxWaitMs);
  }

  mkdirSync(folder, { recursive: true });
  const watcher = watch(folder, { recursive: true }, (_event, name) => {
    if (!name || stopped) return;
    const path = String(name);
    if (!path.startsWith("auth") || isStore(basename(path))) return;
    schedule(quietMs);
  });
  if (seen) schedule(quietMs);

  return {
    /** Takes the last copy and stops watching. */
    async stop() {
      stopped = true;
      watcher.close();
      await flush();
    },
  };
}

/** The Worker's `/gateway/auth/:channel` routes as a store. */
export function httpAuthStore(options: {
  baseUrl: string;
  token: string;
  gatewayId: string;
}): AuthStore {
  const url = (channel: string) =>
    new URL(`/gateway/auth/${encodeURIComponent(channel)}`, options.baseUrl);
  const headers = {
    authorization: `Bearer ${options.token}`,
    "x-gateway-id": options.gatewayId,
  };
  const check = (response: Response, action: string) => {
    if (!response.ok) {
      throw new Error(
        `The auth store answered ${response.status} to ${action}`
      );
    }
  };
  return {
    async read(channel) {
      const response = await fetch(url(channel), { headers });
      if (response.status === 404) return null;
      check(response, "a read");
      return new Uint8Array(await response.arrayBuffer());
    },
    async write(channel, bytes) {
      check(
        await fetch(url(channel), {
          method: "PUT",
          headers,
          body: bytes as unknown as Blob,
        }),
        "a write"
      );
    },
    async erase(channel) {
      check(
        await fetch(url(channel), { method: "DELETE", headers }),
        "an erase"
      );
    },
  };
}
