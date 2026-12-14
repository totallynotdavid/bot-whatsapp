import { afterEach, describe, expect, test } from "vitest";
import { buildContainer, type Container } from "../src/bootstrap/container";
import { stop } from "../src/bootstrap/lifecycle";
import { loadConfig } from "../src/config";
import { FakeTransport, OWNER_PHONE, recordingLogger } from "./fixtures";

const READ = "read-token";
const SEND = "send-token";

const running: Container[] = [];

afterEach(async () => {
  for (const container of running.splice(0)) {
    await stop(container, recordingLogger().log);
  }
});

function freePort(): number {
  const probe = Bun.serve({ port: 0, fetch: () => new Response() });
  const port = probe.port!;
  void probe.stop(true);
  return port;
}

async function serve(env: Record<string, string>) {
  const transport = new FakeTransport();
  const config = loadConfig({
    OWNER_PHONE,
    DB_PATH: ":memory:",
    PHOTOS_DIR: "/tmp/library-mcp-photos",
    HTTP_PORT: String(freePort()),
    ...env,
  });
  const container = await buildContainer(config, recordingLogger().log, {
    baileysFactory: async () => transport,
  });
  running.push(container);
  await container.bot.start(() => {});
  const url = `http://127.0.0.1:${container.notifyServer.start()}/mcp`;

  async function rpc(token: string, method: string, params: object = {}) {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    const body = await response.text();
    // A reply comes as plain JSON or as one server-sent event.
    const data = body.match(/^data: (.*)$/m)?.[1] ?? body;
    return {
      status: response.status,
      message: response.ok ? JSON.parse(data) : null,
    };
  }

  async function toolNames(token: string): Promise<string[]> {
    const { message } = await rpc(token, "tools/list");
    return message.result.tools.map((tool: { name: string }) => tool.name);
  }

  async function call(token: string, name: string, args: object = {}) {
    const params = { name, arguments: args };
    const { message } = await rpc(token, "tools/call", params);
    return message;
  }

  return { transport, rpc, toolNames, call };
}

const BOTH = { MCP_READ_TOKEN: READ, MCP_SEND_TOKEN: SEND };

describe("library MCP endpoint", () => {
  test("the read token lists and runs the read commands", async () => {
    const { toolNames, call, transport } = await serve(BOTH);

    expect(await toolNames(READ)).toEqual(["estado", "revisar"]);
    const { result } = await call(READ, "estado");

    expect(result.isError).toBe(false);
    expect(result.content[0].text).toContain("cerrada");
    expect(transport.texts).toEqual([]);
  });

  test("the send token sends a message", async () => {
    const { toolNames, call, transport } = await serve(BOTH);

    expect(await toolNames(SEND)).toEqual(["send_message"]);
    const { result } = await call(SEND, "send_message", {
      to: "51922222222",
      text: "hola",
    });

    expect(result.content[0].text).toBe("sent");
    expect(transport.texts.map((sent) => sent.text)).toEqual(["hola"]);
  });

  test("the read token cannot send", async () => {
    const { call, transport } = await serve(BOTH);

    const reply = await call(READ, "send_message", {
      to: "51922222222",
      text: "hola",
    });

    expect(reply.result?.isError ?? Boolean(reply.error)).toBe(true);
    expect(transport.texts).toEqual([]);
  });

  test("refuses a missing or unknown token", async () => {
    const { rpc } = await serve(BOTH);

    expect((await rpc("", "tools/list")).status).toBe(401);
    expect((await rpc("guess", "tools/list")).status).toBe(401);
  });

  test("does not serve /mcp without a token", async () => {
    const { rpc } = await serve({});

    expect((await rpc(READ, "tools/list")).status).toBe(404);
  });
});
