import { Bot } from "@bot-whatsapp/core";
import { openDatabase } from "@bot-whatsapp/whatsapp/sqlite";
import { afterEach, describe, expect, test, vi } from "vitest";
import {
  createNotifyHandler,
  createNotifyServer,
} from "../src/infrastructure/http/notify-server";
import { FakeTransport, OWNER_PHONE, recordingLogger } from "./fixtures";

async function setup(token?: string) {
  const transport = new FakeTransport();
  const { log, entries } = recordingLogger();
  const bot = new Bot({
    transport,
    db: openDatabase(":memory:"),
    log,
    prefix: "!",
    modules: [],
  });
  await bot.start(() => {});
  const handle = createNotifyHandler(
    {
      parseChat: (input) => transport.parseChat(input),
      send: (request) => bot.send(request),
    },
    OWNER_PHONE,
    log,
    token
  );
  return { bot, transport, entries, handle };
}

function post(
  body: unknown,
  path = "/send-message",
  authorization?: string
): Request {
  return new Request(`http://bot.local${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(authorization && { authorization }),
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

describe("POST /send-message", () => {
  test("sends the text to the given number", async () => {
    const { transport, handle } = await setup();

    const response = await handle(
      post({ text: "hola", recipientNumber: "51988888888" })
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "sent" });
    expect(transport.texts).toEqual([{ chatId: "51988888888", text: "hola" }]);
  });

  test("drops the whatsapp-web.js suffix older callers still send", async () => {
    const { transport, handle } = await setup();

    const response = await handle(
      post({ text: "hola", recipientNumber: "51988888888@c.us" })
    );

    expect(response.status).toBe(200);
    expect(transport.texts).toEqual([{ chatId: "51988888888", text: "hola" }]);
  });

  test("sends to a chat address the transport understands", async () => {
    const { transport, handle } = await setup();

    const response = await handle(
      post({ text: "hola", recipientNumber: "group:biblioteca" })
    );

    expect(response.status).toBe(200);
    expect(transport.texts).toEqual([
      { chatId: "group:biblioteca", text: "hola" },
    ]);
  });

  test("sends to the owner when no number is given", async () => {
    const { transport, handle } = await setup();

    const response = await handle(post({ text: "hola" }));

    expect(response.status).toBe(200);
    expect(transport.texts).toEqual([{ chatId: OWNER_PHONE, text: "hola" }]);
  });

  test.each([
    ["no text", { recipientNumber: "51988888888" }],
    ["empty text", { text: "" }],
    ["non-string text", { text: 5 }],
    ["a number that is not digits", { text: "hola", recipientNumber: "abc" }],
    ["a number that is too short", { text: "hola", recipientNumber: "12345" }],
    ["a number that is not a string", { text: "hola", recipientNumber: 5 }],
    [
      "an address the transport does not know",
      { text: "hola", recipientNumber: "51988888888@broadcast" },
    ],
    ["a non-object body", "[1,2]"],
    ["a body that is not JSON", "{oops"],
  ])("rejects %s and sends nothing", async (_name, body) => {
    const { transport, handle } = await setup();

    const response = await handle(post(body));

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ status: "invalid request" });
    expect(transport.texts).toEqual([]);
  });

  test("answers 500 and logs when the send fails", async () => {
    const { transport, handle, entries } = await setup();
    transport.failNextSend("permanent", "connection closed");

    const response = await handle(post({ text: "hola" }));

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ status: "error" });
    expect(entries).toContainEqual({
      level: "error",
      message: "Could not send the requested message",
      metadata: { error: "Send permanent: connection closed" },
    });
  });

  test("answers 202 when the message is still waiting to be sent", async () => {
    const { bot, transport, handle } = await setup();
    transport.failNextSend("transient");
    const send = vi.spyOn(transport, "send");

    const response = handle(post({ text: "hola" }));
    await vi.waitFor(() => expect(send).toHaveBeenCalled());
    await bot.drain();

    expect((await response).status).toBe(202);
    expect(await (await response).json()).toEqual({ status: "queued" });
  });

  test("enforces Bearer token authentication when notifyToken is configured", async () => {
    const { transport, handle } = await setup("s3cr3t");
    const send = (authorization?: string) =>
      handle(post({ text: "hola" }, "/send-message", authorization));

    expect((await send()).status).toBe(401);
    expect((await send("Bearer wrong")).status).toBe(401);
    expect((await send("Bearer s3cr3t")).status).toBe(200);
    expect(transport.texts).toHaveLength(1);
  });

  test("answers 405 for other methods and 404 for other paths", async () => {
    const { transport, handle } = await setup();

    const get = await handle(new Request("http://bot.local/send-message"));
    const other = await handle(post({ text: "hola" }, "/other"));

    expect(get.status).toBe(405);
    expect(other.status).toBe(404);
    expect(transport.texts).toEqual([]);
  });
});

describe("notify server", () => {
  let stopServer: (() => Promise<void>) | undefined;

  afterEach(async () => {
    await stopServer?.();
    stopServer = undefined;
  });

  test("serves the handler on a local port until it is stopped", async () => {
    const { transport, handle } = await setup();
    const server = createNotifyServer(handle, "127.0.0.1", 0);
    stopServer = () => server.stop();

    const port = server.start();
    const response = await fetch(`http://127.0.0.1:${port}/send-message`, {
      method: "POST",
      body: JSON.stringify({ text: "hola" }),
    });

    expect(response.status).toBe(200);
    expect(transport.texts).toHaveLength(1);

    await server.stop();
    await expect(
      fetch(`http://127.0.0.1:${port}/send-message`, { method: "POST" })
    ).rejects.toBeInstanceOf(Error);
  });

  test("stopping a server that never started is fine", async () => {
    const { handle } = await setup();

    await expect(
      createNotifyServer(handle, "127.0.0.1", 6000).stop()
    ).resolves.toBeUndefined();
  });
});
