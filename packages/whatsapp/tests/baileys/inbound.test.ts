import { proto, type WAMessage } from "@whiskeysockets/baileys";
import { afterEach, describe, expect, test, vi } from "vitest";
import { MessageStore } from "../../src/baileys/message-store";
import { RESEND_INTERVAL_MS } from "../../src/baileys/resend";
import {
  BaileysTransport,
  type BaileysTransportDeps,
} from "../../src/baileys/transport";
import type { Message } from "../../src/transport";
import { FakeBaileysSocket, silentLogger } from "./fixtures";

const GROUP = "120363000000000000@g.us";
const DIRECT = "51900000004@s.whatsapp.net";

function createTransport(
  socket: FakeBaileysSocket,
  options: Partial<BaileysTransportDeps> = {}
) {
  return new BaileysTransport({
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
    store: new MessageStore(),
    ...options,
  });
}

async function createReceiving() {
  const socket = new FakeBaileysSocket();
  const store = new MessageStore();
  const received: Message[] = [];
  const transport = createTransport(socket, { store });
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
      privateId: "123456789@lid",
    });
  });

  test("keeps a LID no phone is known for, without inventing one", async () => {
    const { socket, received } = await createReceiving();

    await socket.deliverRaw(text({ remoteJid: "123456789@lid", id: "a" }));

    expect(received[0]?.sender).toEqual({
      id: "123456789@lid",
      privateId: "123456789@lid",
    });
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

test("ignores a status broadcast", async () => {
  const { socket, received } = await createReceiving();

  await socket.deliverRaw(
    text({
      remoteJid: "status@broadcast",
      participant: "51900000003@s.whatsapp.net",
      id: "a",
    })
  );

  expect(received).toEqual([]);
});

describe("what reaches the app", () => {
  test("delivers what arrived while the device was offline", async () => {
    const { socket, received } = await createReceiving();

    await socket.deliverRaw(text({ remoteJid: DIRECT, id: "a" }), "append");

    expect(received.map((message) => message.ref.id)).toEqual(["a"]);
  });

  test("marks history and does not keep it for replies", async () => {
    const { socket, store, received } = await createReceiving();

    await socket.deliverHistory([text({ remoteJid: DIRECT, id: "old" })]);

    expect(received[0]?.history).toBe(true);
    expect(store.get("old")).toBeUndefined();
  });

  test("does not echo its own send back as the owner typing", async () => {
    const socket = new FakeBaileysSocket();
    socket.echoSends = true;
    const kinds: string[] = [];
    const transport = createTransport(socket);
    await transport.start(async (event) => {
      kinds.push(event.kind);
    });

    await transport.send(
      { channel: "whatsapp", id: DIRECT, kind: "direct" },
      { kind: "text", text: "hola" }
    );
    await socket.deliverRaw(
      text({ remoteJid: DIRECT, id: "typed", fromMe: true }),
      "append"
    );

    expect(kinds).toEqual(["own-message"]);
  });

  test("drops an ignored chat before anything is kept", async () => {
    const socket = new FakeBaileysSocket();
    const store = new MessageStore();
    const received: string[] = [];
    const transport = createTransport(socket, {
      store,
      ignore: ({ user }) => user.privateId === "123456789@lid",
    });
    await transport.start(async (event) => {
      if (event.kind === "message") received.push(event.message.ref.id);
    });

    await socket.deliverRaw(text({ remoteJid: "123456789@lid", id: "a" }));
    await socket.deliverHistory([
      text({ remoteJid: "123456789@lid", id: "b" }),
    ]);

    expect(received).toEqual([]);
    expect(store.get("a")).toBeUndefined();
  });

  test("applies a rule on a phone to someone known only by their LID", async () => {
    const socket = new FakeBaileysSocket();
    socket.setGroup(GROUP, [
      { userId: "51900000001", lid: "123456789", isAdmin: false },
    ]);
    const received: string[] = [];
    const transport = createTransport(socket, {
      ignore: ({ user }) => user.phone === "51900000001",
    });
    await transport.start(async (event) => {
      if (event.kind === "message") received.push(event.message.ref.id);
    });

    await socket.deliverRaw(text({ remoteJid: "123456789@lid", id: "a" }));

    expect(received).toEqual([]);
  });

  test("revokes a message named by its stored id as its own", async () => {
    const socket = new FakeBaileysSocket();
    const transport = createTransport(socket);

    await transport.edits.revoke({
      chat: { channel: "whatsapp", id: DIRECT, kind: "direct" },
      id: "sent",
    });

    expect(socket.sends[0]?.content).toEqual({
      delete: { remoteJid: DIRECT, id: "sent", fromMe: true },
    });
  });
});

describe("what a message holds", () => {
  async function receive(
    message: WAMessage["message"]
  ): Promise<Message | undefined> {
    const { socket, received } = await createReceiving();
    await socket.deliverRaw({
      key: { remoteJid: DIRECT, id: "a" },
      message,
    });
    return received[0];
  }

  test("names a reaction's emoji and target", async () => {
    const message = await receive({
      reactionMessage: {
        text: "👍",
        key: { remoteJid: DIRECT, id: "target", fromMe: true },
      },
    });

    expect(message).toMatchObject({
      content: "reaction",
      text: "👍",
      quoted: { ref: { id: "target" } },
    });
  });

  test.each([
    ["contact", { contactMessage: { displayName: "Ana" } }],
    ["location", { locationMessage: { degreesLatitude: 1 } }],
    ["poll", { pollCreationMessageV3: { name: "¿Hora?" } }],
    ["unsupported", { orderMessage: {} }],
  ])("says it is a %s", async (content, raw) => {
    expect(await receive(raw)).toMatchObject({ content });
  });

  test("never offers view-once media", async () => {
    const message = await receive({
      viewOnceMessageV2: {
        message: { imageMessage: { mimetype: "image/png" } },
      },
    });

    expect(message?.content).toBe("view-once");
    expect(message?.media).toBeUndefined();
  });

  test("offers a video note as video", async () => {
    const message = await receive({
      ptvMessage: { mimetype: "video/mp4" },
    });

    expect(message?.media?.type).toBe("video");
  });

  test.each([
    [1, "once"],
    [5, "many"],
  ])("reads a forwarding score of %i as %s", async (score, expected) => {
    const message = await receive({
      extendedTextMessage: {
        text: "cadena",
        contextInfo: { isForwarded: true, forwardingScore: score },
      },
    });

    expect(message?.forwarded).toBe(expected);
  });

  test("keeps the ad click that brought a chat", async () => {
    const message = await receive({
      extendedTextMessage: {
        text: "info",
        contextInfo: {
          externalAdReply: { sourceId: "ad", ctwaClid: "click" },
        },
      },
    });

    expect(message?.referral?.clickId).toBe("click");
  });
});

describe("a message that stayed unreadable", () => {
  afterEach(() => vi.useRealTimers());

  test("is asked for again until a readable copy arrives", async () => {
    vi.useFakeTimers();
    const { socket, transport } = await createReceiving();
    const key = { remoteJid: DIRECT, id: "a" };

    await socket.deliverRaw({
      key,
      messageStubType: proto.WebMessageInfo.StubType.CIPHERTEXT,
    });
    await vi.advanceTimersByTimeAsync(RESEND_INTERVAL_MS);
    expect(socket.resendRequests).toEqual([key]);

    await socket.deliverRaw(text(key));
    await vi.advanceTimersByTimeAsync(RESEND_INTERVAL_MS);
    expect(socket.resendRequests).toHaveLength(1);
    await transport.stop();
  });
});
