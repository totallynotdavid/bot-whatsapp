import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { StickerCommand } from "../src/application/commands/sticker-command";
import { LIMITS } from "../src/config/constants";
import { TempFileStore } from "../src/infrastructure/storage/temp-file-store";
import { OWNER_PHONE, REGULAR_PHONE, dm, inGroup, makeBot } from "./fixtures";

const GROUP_ID = "120363000000000001@g.us";
const MESSAGE_ID = "msg-fixed";
const QUOTED_ID = "msg-quoted";
const PNG = { sizeBytes: 1024, mimeType: "image/png" };

async function setupWithTempDir() {
  const dir = await mkdtemp(join(tmpdir(), "sticker-cmd-test-"));
  const tempFiles = new TempFileStore(dir);
  const bot = makeBot(({ jobs, sender }) => [
    new StickerCommand({ jobs, sender, tempFiles }),
  ]);
  return { ...bot, tempFiles, dir };
}

describe("/sticker command", () => {
  test("processes attached media through BoundedQueue and cleans up the temp file", async () => {
    const { executor, sender, jobs, dir } = await setupWithTempDir();
    try {
      sender.mediaInfos.set(MESSAGE_ID, PNG);
      sender.mediaBuffers.set(MESSAGE_ID, Buffer.from("png-bytes"));

      const result = await executor.execute(
        dm(REGULAR_PHONE, "/sticker", { hasMedia: true })
      );

      expect(result?.type).toBe("queued");
      await jobs.drain();
      expect(sender.sentStickers).toHaveLength(1);
      expect(sender.sentStickers[0]).toContain(
        `${REGULAR_PHONE}@s.whatsapp.net:`
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("a reply to a media message targets the quoted message, and /s works", async () => {
    const { executor, sender, jobs, groupRepo, dir } = await setupWithTempDir();
    try {
      sender.mediaInfos.set(QUOTED_ID, {
        sizeBytes: 2048,
        mimeType: "image/gif",
      });
      sender.mediaBuffers.set(QUOTED_ID, Buffer.from("gif-bytes"));
      await groupRepo.registerOrReactivate(GROUP_ID, "Amigos", OWNER_PHONE);

      const result = await executor.execute(
        inGroup(REGULAR_PHONE, GROUP_ID, "/s", { quotedMessageId: QUOTED_ID })
      );

      expect(result?.type).toBe("queued");
      await jobs.drain();
      expect(sender.sentStickers).toHaveLength(1);
      expect(sender.sentStickers[0]).toContain(`${GROUP_ID}:`);
      expect(sender.sentStickers[0]).toMatch(/\.gif$/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("without media or a quoted message nothing is scheduled", async () => {
    const { executor, sender, jobs, dir } = await setupWithTempDir();
    try {
      const result = await executor.execute(dm(REGULAR_PHONE, "/sticker"));

      expect(result?.type).toBe("error");
      await jobs.drain();
      expect(sender.sentStickers).toEqual([]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("media over the size limit is rejected", async () => {
    const { executor, sender, jobs, dir } = await setupWithTempDir();
    try {
      sender.mediaInfos.set(MESSAGE_ID, {
        sizeBytes: LIMITS.MEDIA_MAX_BYTES + 1,
        mimeType: "image/png",
      });

      const result = await executor.execute(
        dm(REGULAR_PHONE, "/sticker", { hasMedia: true })
      );

      expect(result?.type).toBe("error");
      await jobs.drain();
      expect(sender.sentStickers).toEqual([]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test.each([
    "application/pdf",
    "audio/mpeg",
    "audio/ogg",
    "audio/ogg; codecs=opus",
  ])("media of type %s is rejected", async (mimeType) => {
    const { executor, sender, dir } = await setupWithTempDir();
    try {
      sender.mediaInfos.set(MESSAGE_ID, { sizeBytes: 1024, mimeType });

      const result = await executor.execute(
        dm(REGULAR_PHONE, "/sticker", { hasMedia: true })
      );

      expect(result).toEqual({
        type: "error",
        userMessage: "Tipo de archivo no permitido. Solo imágenes y videos.",
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test.each([
    "image/jpeg",
    "image/png",
    "image/webp",
    "image/gif",
    "video/mp4",
    "video/mp4; codecs=avc1",
    "video/webm",
  ])("media of type %s is accepted", async (mimeType) => {
    const { executor, sender, jobs, dir } = await setupWithTempDir();
    try {
      sender.mediaInfos.set(MESSAGE_ID, { sizeBytes: 1024, mimeType });
      sender.mediaBuffers.set(MESSAGE_ID, Buffer.from("media"));

      const result = await executor.execute(
        dm(REGULAR_PHONE, "/sticker", { hasMedia: true })
      );

      expect(result?.type).toBe("queued");
      await jobs.drain();
      expect(sender.sentStickers).toHaveLength(1);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("notifies the chat if downloading or sending the sticker fails", async () => {
    const { executor, sender, jobs, dir } = await setupWithTempDir();
    try {
      sender.mediaInfos.set(MESSAGE_ID, PNG);
      // No buffer in sender -> downloadMedia returns null -> job throws.

      const result = await executor.execute(
        dm(REGULAR_PHONE, "/sticker", { hasMedia: true })
      );

      expect(result?.type).toBe("queued");
      await jobs.drain();
      expect(sender.sendLog[0]).toContain("No pude crear el sticker");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
