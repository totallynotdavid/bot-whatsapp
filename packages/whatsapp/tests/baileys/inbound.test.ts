import type { WAMessage } from "@whiskeysockets/baileys";
import { describe, expect, test } from "vitest";
import { MessageStore } from "../../src/baileys/message-store";
import { BaileysTransport } from "../../src/baileys/transport";
import type { Message } from "../../src/transport";
import { FakeBaileysSocket, silentLogger } from "./fixtures";

const GROUP = "120363000000000000@g.us";
const DIRECT = "51900000004@s.whatsapp.net";

async function createReceiving() {
  const socket = new FakeBaileysSocket();
  const store = new MessageStore();
  const received: Message[] = [];
  const transport = new BaileysTransport({
    channel: "whatsapp",
    connection: {
      connect: async () => {},
      disconnect: async () => {},
      onClose: () => {},
    },
    socket,
    downloadContent: async (raw) =>
      Buffer.from(raw.message?.imageMessage?.mimetype ?? ""),
    logger: silentLogger,
    store,
  });
  await transport.start(async (event) => {
    if (event.kind === "message") received.push(event.message);
  });
  return { socket, store, transport, received };
}

function text(key: WAMessage["key"], body = "!ping"): WAMessage {
  return { key, message: { conversation: body } };
}

function reply(id: string, quotedId: string, mimetype: string): WAMessage {
  return {
    key: { remoteJid: DIRECT, id },
    message: {
      extendedTextMessage: {
        text: "!sticker",
        contextInfo: {
          stanzaId: quotedId,
          quotedMessage: { imageMessage: { mimetype } },
        },
      },
    },
  };
}

describe("who a message is from", () => {
  test.each([
    [
      "a group member",
      { remoteJid: GROUP, participantAlt: "51900000001@s.whatsapp.net" },
    ],
    [
      "a direct chat",
      {
        remoteJid: "123456789@lid",
        remoteJidAlt: "51900000001@s.whatsapp.net",
      },
    ],
  ])("takes the phone %s carries beside its LID", async (_name, addressing) => {
    const { socket, received } = await createReceiving();

    await socket.deliverRaw(
      text({ participant: "123456789@lid", ...addressing, id: "a" })
    );

    expect(received[0]?.sender).toEqual({
      id: "51900000001@s.whatsapp.net",
      phone: "51900000001",
    });
  });

  test("keeps a LID no phone is known for, without inventing one", async () => {
    const { socket, received } = await createReceiving();

    await socket.deliverRaw(text({ remoteJid: "123456789@lid", id: "a" }));

    expect(received[0]?.sender).toEqual({ id: "123456789@lid" });
  });
});

describe("a quoted message", () => {
  test("can be downloaded from the reply that quotes it", async () => {
    const { socket, transport, received } = await createReceiving();

    await socket.deliverRaw(reply("a", "never-seen", "image/jpeg"));
    const media = await transport.download(received[0]!.quoted!.media!);

    expect(media.data.toString()).toBe("image/jpeg");
  });

  test("does not replace the original this process saw", async () => {
    const { socket, store } = await createReceiving();

    await socket.deliverRaw({
      key: { remoteJid: DIRECT, id: "original", fromMe: true },
      message: { imageMessage: { mimetype: "image/png" } },
    });
    await socket.deliverRaw(reply("b", "original", "image/jpeg"));

    expect(store.get("original")?.key.fromMe).toBe(true);
    expect(store.get("original")?.message?.imageMessage?.mimetype).toBe(
      "image/png"
    );
  });
});

test.each([
  ["history sync", { remoteJid: DIRECT, id: "a" }, "append"],
  [
    "a status broadcast",
    {
      remoteJid: "status@broadcast",
      participant: "51900000003@s.whatsapp.net",
      id: "a",
    },
    "notify",
  ],
])("ignores %s", async (_name, key, type) => {
  const { socket, received } = await createReceiving();

  await socket.deliverRaw(text(key), type);

  expect(received).toEqual([]);
});
