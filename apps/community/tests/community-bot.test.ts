import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import type { CommandHandler } from "../src/domain/command";
import { Rank } from "../src/domain/user";
import { REGULAR_PHONE, dm, makeBot } from "./fixtures";

const imageFile = join(tmpdir(), `community-bot-${process.pid}.png`);

const metadata = (name: string) => ({
  name,
  aliases: [],
  minRank: Rank.REGULAR,
  description: "",
  usage: `/${name}`,
});

const picture: CommandHandler = {
  metadata: metadata("picture"),
  execute: async () => ({
    type: "media",
    content: { kind: "image", file: { source: imageFile } },
    followUpText: "the note",
    cleanupPath: imageFile,
  }),
};

describe("community bot", () => {
  test("a media result sends the media then the note, both quoting the command, and deletes the file", async () => {
    await writeFile(imageFile, "png-bytes");
    const { executor, transport } = makeBot(() => [picture]);
    const message = dm(REGULAR_PHONE, "/picture");

    await executor.execute(message);

    expect(
      transport.sent.map((send) => [send.content.kind, send.replyTo])
    ).toEqual([
      ["image", message.ref],
      ["text", message.ref],
    ]);
    expect(String(transport.sent[0]?.payload)).toBe("png-bytes");
    expect(existsSync(imageFile)).toBe(false);
  });

  test("the file is deleted even when the media cannot be sent", async () => {
    await writeFile(imageFile, "png-bytes");
    const { executor, transport } = makeBot(() => [picture]);
    transport.failNextSend("permanent");

    await executor.execute(dm(REGULAR_PHONE, "/picture"));

    expect(existsSync(imageFile)).toBe(false);
  });

  test("runs other people's commands only, with their phone number", async () => {
    const senders: string[] = [];
    const whoami: CommandHandler = {
      metadata: metadata("whoami"),
      execute: async ({ message }) => {
        senders.push(message.senderPhone);
        return { type: "none" };
      },
    };
    const { executor, transport } = makeBot(() => [whoami]);
    // Starts the bot, so the transport delivers to it.
    await executor.execute(dm(REGULAR_PHONE, "hola"));
    await transport.receive({
      from: REGULAR_PHONE,
      text: "/whoami",
      own: true,
    });
    await transport.receive({ from: REGULAR_PHONE, text: "/whoami" });

    await expect.poll(() => senders).toEqual([REGULAR_PHONE]);
    expect(transport.sent).toEqual([]);
  });
});
