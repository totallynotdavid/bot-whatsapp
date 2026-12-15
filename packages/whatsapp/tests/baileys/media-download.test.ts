import { createCipheriv, createHmac, hkdfSync, randomBytes } from "node:crypto";
import type { WAMessage } from "@whiskeysockets/baileys";
import { afterEach, describe, expect, test, vi } from "vitest";
import { mediaDownloader } from "../../src/baileys/media-download";
import { silentLogger } from "./fixtures";

type Reupload = (stale: WAMessage) => Promise<WAMessage>;

const STALE = "/v/t62.7117-24/stale.enc";
const FRESH = "/v/t62.7117-24/fresh.enc";

// WhatsApp's media format: HKDF-SHA256 of the media key gives the IV, the
// AES-256-CBC key and the MAC key; the file is the ciphertext followed by the
// first 10 bytes of its HMAC.
function encryptVideo(plain: Buffer, mediaKey: Buffer): Buffer {
  const expanded = Buffer.from(
    hkdfSync("sha256", mediaKey, Buffer.alloc(0), "WhatsApp Video Keys", 112)
  );
  const iv = expanded.subarray(0, 16);
  const cipher = createCipheriv("aes-256-cbc", expanded.subarray(16, 48), iv);
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  const mac = createHmac("sha256", expanded.subarray(48, 80))
    .update(Buffer.concat([iv, body]))
    .digest()
    .subarray(0, 10);
  return Buffer.concat([body, mac]);
}

function video(mediaKey: Buffer, directPath: string): WAMessage {
  return {
    key: { remoteJid: "51900000000@s.whatsapp.net", id: "video" },
    message: {
      videoMessage: {
        mimetype: "video/mp4",
        mediaKey,
        directPath,
        url: `https://mmg.whatsapp.net${directPath}`,
      },
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("media whose link no longer works", () => {
  test("is uploaded again when the link has expired", async () => {
    const plain = randomBytes(5000);
    const mediaKey = randomBytes(32);
    const encrypted = encryptVideo(plain, mediaKey);
    vi.stubGlobal("fetch", async (url: string) =>
      url.endsWith(FRESH)
        ? new Response(new Uint8Array(encrypted))
        : new Response("gone", { status: 410 })
    );
    const updateMediaMessage = vi.fn<Reupload>(async () =>
      video(mediaKey, FRESH)
    );

    const bytes = await mediaDownloader(
      { updateMediaMessage },
      silentLogger
    )(video(mediaKey, STALE));

    expect(updateMediaMessage).toHaveBeenCalledOnce();
    expect(Buffer.compare(bytes, plain)).toBe(0);
  });

  test("is not uploaded again when the server fails otherwise", async () => {
    vi.stubGlobal("fetch", async () => new Response("down", { status: 503 }));
    const updateMediaMessage = vi.fn<Reupload>();

    await expect(
      mediaDownloader(
        { updateMediaMessage },
        silentLogger
      )(video(randomBytes(32), STALE))
    ).rejects.toThrow("Failed to fetch stream");
    expect(updateMediaMessage).not.toHaveBeenCalled();
  });
});
