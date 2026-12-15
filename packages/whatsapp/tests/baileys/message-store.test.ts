import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { proto, type WAMessage } from "@whiskeysockets/baileys";
import { describe, expect, test } from "vitest";
import { MessageStore } from "../../src/baileys/message-store";
import { openDatabase } from "../../src/sqlite";

describe("MessageStore SQLite persistence", () => {
  test("round-trips WAMessage binary Uint8Array fields across database reopens", () => {
    const dir = mkdtempSync(join(tmpdir(), "baileys-store-test-"));
    const dbPath = join(dir, "store.sqlite");
    const mediaKey = Uint8Array.from([1, 2, 3, 4, 5, 6]);
    const fileSha256 = Buffer.from([10, 20, 30, 40]);

    try {
      const db1 = openDatabase(dbPath);
      const store1 = new MessageStore(db1);
      const original: WAMessage = {
        key: {
          remoteJid: "120363000000000000@g.us",
          id: "msg-binary-1",
          fromMe: false,
        },
        message: {
          imageMessage: {
            mimetype: "image/png",
            fileLength: 2048,
            mediaKey,
            fileSha256,
          },
        },
      };
      store1.record(original);
      db1.close();

      const db2 = openDatabase(dbPath);
      try {
        const store2 = new MessageStore(db2);
        const loaded = store2.get("msg-binary-1");
        expect(loaded).toBeDefined();
        const img = loaded?.message?.imageMessage;
        expect(img?.mimetype).toBe("image/png");
        expect(img?.mediaKey).toBeInstanceOf(Uint8Array);
        expect(Buffer.from(img!.mediaKey!).equals(Buffer.from(mediaKey))).toBe(
          true
        );
        expect(img?.fileSha256).toBeInstanceOf(Uint8Array);
        expect(
          Buffer.from(img!.fileSha256!).equals(Buffer.from(fileSha256))
        ).toBe(true);
      } finally {
        db2.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a sent message asked for again encodes as it was sent", () => {
    const db = openDatabase(":memory:");
    const sent = proto.WebMessageInfo.fromObject({
      key: {
        remoteJid: "51999999999@s.whatsapp.net",
        id: "sent-1",
        fromMe: true,
      },
      message: {
        extendedTextMessage: {
          text: "https://example.com",
          previewType: proto.Message.ExtendedTextMessage.PreviewType.VIDEO,
        },
        messageContextInfo: { messageSecret: Uint8Array.from([7, 8, 9]) },
      },
    }) as WAMessage;
    const store = new MessageStore(db);
    store.record(sent);

    const again = store.forResend(sent.key);

    expect(proto.Message.encode(again!).finish()).toEqual(
      proto.Message.encode(sent.message!).finish()
    );
    expect(store.forResend({ ...sent.key, fromMe: false })).toBeUndefined();
    db.close();
  });
});
