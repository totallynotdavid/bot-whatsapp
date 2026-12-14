import type { WAMessage } from "@whiskeysockets/baileys";
import { describe, expect, test } from "vitest";
import { MessageStore } from "../src/message-store";
import { BaileysSender } from "../src/sender";
import { FakeBaileysSocket, silentLogger } from "./fixtures";

function createSender(): {
  socket: FakeBaileysSocket;
  store: MessageStore;
  sender: BaileysSender;
} {
  const socket = new FakeBaileysSocket();
  const store = new MessageStore();
  const sender = new BaileysSender(
    socket,
    store,
    async () => Buffer.from(""),
    silentLogger
  );
  return { socket, store, sender };
}

describe("BaileysSender", () => {
  test("getSelfId normalizes the connected socket user id and returns null when unset", () => {
    const { socket, sender } = createSender();
    expect(sender.getSelfId()).toBe("51900000001");

    socket.user = undefined;
    expect(sender.getSelfId()).toBeNull();
  });

  test("getMediaInfo reads video/mp4 metadata from a quoted gifPlayback message", async () => {
    const { store, sender } = createSender();
    const quotedGif: WAMessage = {
      key: {
        remoteJid: "120363000000000000@g.us",
        id: "quoted-gif-1",
        fromMe: false,
      },
      message: {
        ephemeralMessage: {
          message: {
            videoMessage: {
              mimetype: "video/mp4",
              gifPlayback: true,
              fileLength: 4321,
            },
          },
        },
      },
    };
    store.record(quotedGif);

    await expect(sender.getMediaInfo("quoted-gif-1")).resolves.toEqual({
      sizeBytes: 4321,
      mimeType: "video/mp4",
    });
  });
});
