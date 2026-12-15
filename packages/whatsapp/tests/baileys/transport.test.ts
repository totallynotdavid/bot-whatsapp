import { DisconnectReason, type WAMessage } from "@whiskeysockets/baileys";
import { describe, expect, test } from "vitest";
import { MessageStore } from "../../src/baileys/message-store";
import { ReconnectingBaileysSocket } from "../../src/baileys/reconnecting-socket";
import { createBaileysConnection } from "../../src/baileys/session";
import { BaileysTransport } from "../../src/baileys/transport";
import type { OutgoingKind } from "../../src/transport";
import {
  describeTransportContract,
  type DriverMessage,
  type SentRecord,
  type TransportTestDriver,
} from "../../src/transport/testing";
import { FakeBaileysSocket, FakeRawSocket, silentLogger } from "./fixtures";

const GROUP = "120363000000000000@g.us";
const toJid = (phone: string) => `${phone}@s.whatsapp.net`;

// The library's socket: it opens as soon as it is built, and ending it closes
// it with a connection-closed status, as the real one does.
class LibrarySocket extends FakeRawSocket {
  constructor(private readonly events: string[]) {
    super();
    this.events.push("connected");
    queueMicrotask(() => this.emitOpen());
  }

  override async end(): Promise<void> {
    this.events.push("disconnected");
    this.emitClose(DisconnectReason.connectionClosed);
  }
}

function incoming(input: DriverMessage, id: string): WAMessage {
  const contextInfo = input.mentionPhones && {
    mentionedJid: input.mentionPhones.map(toJid),
  };
  return {
    key: {
      remoteJid: input.group ? GROUP : toJid(input.fromPhone),
      id,
      fromMe: input.own ?? false,
      participant: input.group ? toJid(input.fromPhone) : undefined,
    },
    pushName: input.senderName,
    messageTimestamp: 1_700_000_000,
    message: input.media
      ? {
          imageMessage: {
            mimetype: input.media.mimeType,
            fileLength: input.media.content.length,
            caption: input.text,
            contextInfo,
          },
        }
      : { extendedTextMessage: { text: input.text, contextInfo } },
  };
}

function sentRecords(socket: FakeBaileysSocket): SentRecord[] {
  return socket.sends.flatMap(({ jid, content, quotedId }) => {
    if ("react" in content || "delete" in content) return [];
    const kind: OutgoingKind = "text" in content ? "text" : "image";
    const text = "text" in content ? content.text : undefined;
    return [{ chatId: jid, kind, text, replyToId: quotedId }];
  });
}

function createDriver(): TransportTestDriver {
  const socket = new FakeBaileysSocket();
  const mediaContent = new Map<string, string>();
  const connectionEvents: string[] = [];
  let messageCount = 0;

  // The connection is the adapter's own, down to manageConnection; only the
  // library underneath is fake, so no test opens a real connection.
  let rawSocket: LibrarySocket | undefined;
  const connection = createBaileysConnection(
    new ReconnectingBaileysSocket(),
    async () => ({
      saveCreds: () => {},
      clearCredentials: async () => {},
      buildSocket: () => {
        rawSocket = new LibrarySocket(connectionEvents);
        return rawSocket;
      },
    }),
    silentLogger
  );

  return {
    transport: new BaileysTransport({
      channel: "whatsapp",
      connection,
      socket,
      downloadContent: async (message) =>
        Buffer.from(mediaContent.get(message.key.id ?? "") ?? ""),
      logger: silentLogger,
      store: new MessageStore(),
    }),
    deliver: async (input) => {
      const id = `in-${++messageCount}`;
      if (input.media) mediaContent.set(id, input.media.content);
      await socket.deliverRaw(incoming(input, id));
    },
    sent: () => sentRecords(socket),
    failNextSend: () => socket.failNextSend(),
    endSession: () => rawSocket?.emitClose(DisconnectReason.loggedOut),
    connectionEvents: () => connectionEvents,
    reactions: () =>
      socket.sends.flatMap(({ content }) =>
        "react" in content
          ? [
              {
                messageId: content.react.key?.id ?? "",
                emoji: content.react.text ?? "",
              },
            ]
          : []
      ),
    setGroup: async (members) => {
      socket.setGroup(
        GROUP,
        members.map(({ phone, isAdmin }) => ({ userId: phone, isAdmin }))
      );
      return {
        chat: { channel: "whatsapp", id: GROUP, kind: "group" },
        users: members.map(({ phone }) => ({ id: toJid(phone), phone })),
      };
    },
    revokedIds: () =>
      socket.sends.flatMap(({ content }) =>
        "delete" in content ? [content.delete.id ?? ""] : []
      ),
    // The fake socket records removals without the phone jid's host.
    removedIds: () =>
      socket.events
        .filter((event) => event.startsWith("remove:"))
        .map((event) => toJid(event.split(":")[2] ?? "")),
  };
}

describeTransportContract("baileys", createDriver);

describe("parseChat", () => {
  const parse = (input: string) =>
    createDriver().transport.parseChat(input)?.id;

  test.each([
    ["+51 988 888-888", toJid("51988888888")],
    [toJid("51988888888"), toJid("51988888888")],
    [GROUP, GROUP],
    ["51988888888-1600000000@g.us", "51988888888-1600000000@g.us"],
  ])("reads %j as a chat", (input, id) => {
    expect(parse(input)).toBe(id);
  });

  test.each(["51988888888@broadcast", "team", "12345", ""])(
    "rejects %j",
    (input) => {
      expect(parse(input)).toBeUndefined();
    }
  );
});
