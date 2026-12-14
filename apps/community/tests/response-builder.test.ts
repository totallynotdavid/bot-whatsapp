import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FakeTransport } from "@bot-whatsapp/transport/fake";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { CommandResult } from "../src/domain/command";
import { TempFileStore } from "../src/infrastructure/storage/temp-file-store";
import { ResponseBuilder } from "../src/presentation/response-builder";
import { REGULAR_PHONE, dm } from "./fixtures";

let dir: string;
let tempFiles: TempFileStore;
let transport: FakeTransport;
let builder: ResponseBuilder;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "response-builder-test-"));
  tempFiles = new TempFileStore(dir);
  transport = new FakeTransport();
  builder = new ResponseBuilder(transport, tempFiles);
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function imageResult(owned: boolean): Promise<CommandResult> {
  const filePath = await tempFiles.saveBuffer(Buffer.from("png-bytes"), "png");
  return {
    type: "media",
    content: { kind: "image", file: { source: filePath }, caption: "listo" },
    cleanupPath: owned ? filePath : undefined,
  };
}

describe("ResponseBuilder media replies", () => {
  test("a temp file is sent as a reply and then deleted", async () => {
    const message = dm(REGULAR_PHONE, "/edit");

    await builder.send(await imageResult(true), message);

    expect(transport.sent).toMatchObject([
      { chat: message.chat, replyTo: message.ref },
    ]);
    expect(transport.sent[0]!.payload?.toString()).toBe("png-bytes");
    expect(await readdir(dir)).toEqual([]);
  });

  test("a temp file is deleted even when the send fails", async () => {
    transport.failNextSend("permanent");

    await builder.send(await imageResult(true), dm(REGULAR_PHONE, "/edit"));

    expect(transport.sent).toEqual([]);
    expect(await readdir(dir)).toEqual([]);
  });

  test("a file the reply does not own is kept", async () => {
    await builder.send(await imageResult(false), dm(REGULAR_PHONE, "/edit"));

    expect(await readdir(dir)).toHaveLength(1);
  });
});

describe("ResponseBuilder media follow-up", () => {
  async function voiceNote(): Promise<CommandResult> {
    const filePath = await tempFiles.saveBuffer(
      Buffer.from("ogg-bytes"),
      "ogg"
    );
    return {
      type: "media",
      content: { kind: "audio", file: { source: filePath }, voice: true },
      cleanupPath: filePath,
      followUpText: "Voz utilizada: Sergio",
    };
  }

  test("the follow-up text is sent right after the media", async () => {
    await builder.send(await voiceNote(), dm(REGULAR_PHONE, "/say hola"));

    expect(transport.sent.map((send) => send.content)).toMatchObject([
      { kind: "audio", voice: true },
      { kind: "text", text: "Voz utilizada: Sergio" },
    ]);
    expect(await readdir(dir)).toEqual([]);
  });

  test("a failed media send sends no follow-up, and the file is still deleted", async () => {
    // Only the media send fails, so a follow-up would show up in `sent`.
    transport.failNextSend("permanent");

    await builder.send(await voiceNote(), dm(REGULAR_PHONE, "/say hola"));

    expect(transport.sent).toEqual([]);
    expect(await readdir(dir)).toEqual([]);
  });
});
