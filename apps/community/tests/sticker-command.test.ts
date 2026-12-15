import { describe, expect, test } from "vitest";
import type { MediaType } from "@risinghq/whatsapp/transport";
import { StickerCommand } from "../src/application/commands/sticker-command";
import { LIMITS } from "../src/config/constants";
import {
  OWNER_PHONE,
  REGULAR_PHONE,
  directChat,
  dm,
  groupChat,
  makeBot,
  received,
  refIn,
} from "./fixtures";

const GROUP_ID = "120363000000000001@g.us";

function setup() {
  return makeBot(({ jobs, transport }) => [
    new StickerCommand({
      jobs,
      messaging: transport,
      // Stands in for the image conversion, and records what it was asked.
      toSticker: async (data, animated) =>
        Buffer.from(`webp:${animated ? "animated" : "still"}:${String(data)}`),
    }),
  ]);
}

const media = (
  mimeType: string,
  data = "bytes",
  type: MediaType = "image"
) => ({
  type,
  mimeType,
  data: Buffer.from(data),
});

// A message claiming media the transport cannot produce.
function withMediaRef(mimeType: string, sizeBytes: number) {
  const chat = directChat(REGULAR_PHONE);
  return dm(REGULAR_PHONE, "/sticker", {
    media: { message: refIn(chat), type: "image", mimeType, sizeBytes },
  });
}

const stickers = (bot: ReturnType<typeof setup>) =>
  bot.transport.sent
    .filter((send) => send.content.kind === "sticker")
    .map((send) => ({ chat: send.chat.id, file: String(send.payload) }));

describe("/sticker command", () => {
  test("converts attached media and replies with a sticker", async () => {
    const bot = setup();
    const message = await received(bot.transport, {
      from: REGULAR_PHONE,
      text: "/sticker",
      media: media("image/png", "png-bytes"),
    });

    const result = await bot.executor.execute(message);
    expect(result?.type).toBe("queued");
    await bot.jobs.drain();

    expect(stickers(bot)).toEqual([
      { chat: REGULAR_PHONE, file: "webp:still:png-bytes" },
    ]);
    expect(bot.transport.sent[0]?.replyTo).toEqual(message.ref);
  });

  test("a reply to a media message converts the quoted media, and /s works", async () => {
    const bot = setup();
    await bot.groupRepo.registerOrReactivate(GROUP_ID, "Amigos", OWNER_PHONE);
    const chat = groupChat(GROUP_ID);
    const original = await received(bot.transport, {
      chat,
      from: OWNER_PHONE,
      media: media("image/gif", "gif-bytes"),
    });
    const reply = await received(bot.transport, {
      chat,
      from: REGULAR_PHONE,
      text: "/s",
      quoted: original,
    });

    const result = await bot.executor.execute(reply);
    expect(result?.type).toBe("queued");
    await bot.jobs.drain();

    expect(stickers(bot)).toEqual([
      { chat: GROUP_ID, file: "webp:animated:gif-bytes" },
    ]);
  });

  test("without media or a quoted message nothing is scheduled", async () => {
    const bot = setup();

    const result = await bot.executor.execute(dm(REGULAR_PHONE, "/sticker"));

    expect(result?.type).toBe("error");
    await bot.jobs.drain();
    // Only the refusal: a scheduled job would add a sticker or a failure notice.
    expect(bot.transport.sent).toHaveLength(1);
  });

  test("media over the size limit is rejected", async () => {
    const bot = setup();

    const result = await bot.executor.execute(
      withMediaRef("image/png", LIMITS.MEDIA_MAX_BYTES + 1)
    );

    expect(result?.type).toBe("error");
    await bot.jobs.drain();
    expect(bot.transport.sent).toHaveLength(1);
  });

  test.each([
    "application/pdf",
    "audio/mpeg",
    "audio/ogg",
    "audio/ogg; codecs=opus",
  ])("media of type %s is rejected", async (mimeType) => {
    const bot = setup();

    const result = await bot.executor.execute(withMediaRef(mimeType, 1024));

    expect(result).toEqual({
      type: "error",
      userMessage: "Tipo de archivo no permitido. Solo imágenes y videos.",
    });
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
    const bot = setup();
    const message = await received(bot.transport, {
      from: REGULAR_PHONE,
      text: "/sticker",
      media: media(mimeType),
    });

    const result = await bot.executor.execute(message);

    expect(result?.type).toBe("queued");
    await bot.jobs.drain();
    expect(stickers(bot)).toHaveLength(1);
  });

  test("notifies the chat if the media cannot be downloaded", async () => {
    const bot = setup();

    const result = await bot.executor.execute(withMediaRef("image/png", 1024));

    expect(result?.type).toBe("queued");
    await bot.jobs.drain();
    expect(bot.transport.sent.map((send) => send.content)).toContainEqual({
      kind: "text",
      text: "❌ No pude crear el sticker. Intenta con otro archivo.",
    });
  });
});
