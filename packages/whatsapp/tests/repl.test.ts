import { PassThrough } from "node:stream";
import { describe, expect, test } from "vitest";
import { FakeTransport } from "../src/fake";
import { runRepl } from "../src/repl";

describe("runRepl", () => {
  test("delivers lines, switches group/dm mode, and stops on :quit", async () => {
    const transport = new FakeTransport();
    const seen: Array<{ chatId: string; isGroup: boolean; body: string }> = [];
    transport.onMessage(async (msg) => {
      seen.push({ chatId: msg.chatId, isGroup: msg.isGroup, body: msg.body });
      await transport.sendText(msg.chatId, `echo:${msg.body}`, msg.id);
    });

    const input = new PassThrough();
    const outputChunks: string[] = [];
    const output = new PassThrough();
    output.on("data", (chunk: Buffer) => outputChunks.push(chunk.toString()));

    input.end("/ping\n:dm\n/hola\n:quit\n");

    await runRepl({
      transport,
      input,
      output,
      settleMs: 0,
    });

    expect(seen).toEqual([
      { chatId: "120363000000000001@g.us", isGroup: true, body: "/ping" },
      { chatId: "51999999999@s.whatsapp.net", isGroup: false, body: "/hola" },
    ]);
    const text = outputChunks.join("");
    expect(text).toContain("bot> echo:/ping");
    expect(text).toContain("bot> echo:/hola");
  });
});
