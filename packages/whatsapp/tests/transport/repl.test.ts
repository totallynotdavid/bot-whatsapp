import { PassThrough } from "node:stream";
import { describe, expect, test } from "vitest";
import { FakeTransport } from "../../src/transport/fake";
import { runRepl } from "../../src/transport/repl";

describe("runRepl", () => {
  test("delivers lines, switches chat, and prints what the bot did in order", async () => {
    const transport = new FakeTransport();
    const seen: string[] = [];
    await transport.start(async (event) => {
      if (event.kind !== "message") return;
      const { chat, ref, text } = event.message;
      seen.push(`${chat.id} ${text}`);
      await transport.reactions?.react(ref, "👍");
      await transport.send(chat, { kind: "text", text: `echo:${text}` }, ref);
    });

    const input = new PassThrough();
    const chunks: string[] = [];
    const output = new PassThrough();
    output.on("data", (chunk: Buffer) => chunks.push(chunk.toString()));
    input.end("/ping\n:dm\n/hola\n:quit\n");

    await runRepl({ transport, input, output, settleMs: 0 });

    expect(seen).toEqual(["group:repl /ping", "51999999999 /hola"]);
    expect(chunks.join("")).toContain(
      "bot> [react 👍]\nbot> echo:/ping\n[mode: dm 51999999999]\n"
    );
  });
});
