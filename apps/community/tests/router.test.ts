import { createServer } from "node:http";
import { json } from "node:stream/consumers";
import type { AddressInfo } from "node:net";
import { RateLimiter } from "@bot-whatsapp/whatsapp/runtime";
import { afterEach, describe, expect, test } from "vitest";
import { createCommands } from "../src/application/commands";
import { limitRouter } from "../src/application/limited-router";
import { createAnthropicRouter } from "../src/infrastructure/ai/anthropic-router";
import { REGULAR_PHONE, dm, makeBot, type BotDeps } from "./fixtures";

const servers: (() => void)[] = [];
afterEach(() => {
  for (const close of servers.splice(0)) close();
});

interface ModelRequest {
  tools: { name: string; input_schema: { type: string } }[];
  messages: { content: string }[];
}

// A Messages API that always asks for the same tool.
async function modelServer(name: string, input: object) {
  const requests: ModelRequest[] = [];
  const server = createServer(async (request, response) => {
    requests.push((await json(request)) as ModelRequest);
    response.setHeader("content-type", "application/json");
    response.end(
      JSON.stringify({
        id: "msg_1",
        type: "message",
        role: "assistant",
        model: "test",
        stop_reason: "tool_use",
        content: [{ type: "tool_use", id: "toolu_1", name, input }],
        usage: { input_tokens: 1, output_tokens: 1 },
      })
    );
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  servers.push(() => server.close());
  const { port } = server.address() as AddressInfo;
  const router = createAnthropicRouter({
    apiKey: "key",
    model: "test",
    baseURL: `http://localhost:${port}`,
  });
  return { router, requests };
}

// Only help runs here; its dependencies are the catalog and the features.
const help = (deps: BotDeps) =>
  createCommands(deps as never).filter(
    (handler) => handler.metadata.name === "help"
  );

describe("plain language", () => {
  test("a direct message runs the command the model picks", async () => {
    const { router, requests } = await modelServer("help", {});
    const { executor, transport } = makeBot(help, { router });

    await executor.execute(dm(REGULAR_PHONE, "¿qué sabes hacer?"));

    expect(requests[0]?.messages[0]?.content).toBe("¿qué sabes hacer?");
    expect(requests[0]?.tools).toMatchObject([
      { name: "help", input_schema: { type: "object" } },
    ]);
    expect(transport.sent[0]?.content).toMatchObject({
      text: expect.stringContaining("/help"),
    });
  });

  test("a person past the limit costs no model call", async () => {
    const { router, requests } = await modelServer("help", {});
    const { executor, transport } = makeBot(help, {
      router: limitRouter(router, new RateLimiter(1, 60_000)),
    });

    await executor.execute(dm(REGULAR_PHONE, "ayuda por favor"));
    await executor.execute(dm(REGULAR_PHONE, "otra vez"));

    expect(requests).toHaveLength(1);
    expect(transport.sent).toHaveLength(1);
  });
});
