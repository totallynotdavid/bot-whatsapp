import { timingSafeEqual } from "node:crypto";
import type { Bot, Delivery, Result } from "@bot-whatsapp/core";
import type { ChatRef, Message, Transport } from "@bot-whatsapp/transport";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

export interface McpOptions {
  readonly bot: Pick<Bot, "readTools" | "call">;
  // Who the read commands run as.
  readonly caller: Pick<Message, "chat" | "sender">;
  readonly parseChat: Transport["parseChat"];
  send(chat: ChatRef, text: string): Promise<Delivery>;
  // A scope without a token is closed. Neither token opens the other scope.
  readonly tokens: { readonly read?: string; readonly send?: string };
}

const INFO = { name: "bot-whatsapp", version: "1.0.0" };

function replyText({ content }: NonNullable<Result["replies"]>[number]) {
  if (content.kind === "text") return content.text;
  const caption = "caption" in content ? content.caption : undefined;
  return caption ? `[${content.kind}] ${caption}` : `[${content.kind}]`;
}

function result(text: string, isError = false) {
  return { content: [{ type: "text" as const, text }], isError };
}

function readServer({ bot, caller }: McpOptions): McpServer {
  const server = new McpServer(INFO);
  for (const { name, description, input } of bot.readTools) {
    server.registerTool(
      name,
      { description, inputSchema: input },
      async (args) => {
        const run = await bot.call(name, args, caller);
        const text = (run.replies ?? []).map(replyText).join("\n");
        return result(text, run.failed);
      }
    );
  }
  return server;
}

function sendServer({ parseChat, send }: McpOptions): McpServer {
  const server = new McpServer(INFO);
  server.registerTool(
    "send_message",
    {
      description: "Send a WhatsApp text message as the bot",
      inputSchema: z.object({
        to: z.string().describe("Phone number with country code, or chat id"),
        text: z.string().min(1),
      }),
    },
    async ({ to, text }) => {
      const chat = parseChat(to);
      if (!chat) return result("Not a valid recipient", true);
      const delivery = await send(chat, text);
      if (delivery.kind === "sent" || delivery.kind === "queued") {
        return result(delivery.kind);
      }
      return result(`${delivery.kind}: ${delivery.reason}`, true);
    }
  );
  return server;
}

function matches(header: string, token: string | undefined): boolean {
  if (!token) return false;
  const provided = Buffer.from(header);
  const expected = Buffer.from(`Bearer ${token}`);
  return (
    provided.length === expected.length && timingSafeEqual(provided, expected)
  );
}

// A streamable HTTP MCP endpoint. The bearer token picks the tools a request
// can see.
export function createMcpEndpoint(
  options: McpOptions
): (request: Request) => Promise<Response> {
  const read = createMcpHandler(() => readServer(options));
  const send = createMcpHandler(() => sendServer(options));

  return async (request) => {
    const header = request.headers.get("authorization") ?? "";
    if (matches(header, options.tokens.read)) return read.fetch(request);
    if (matches(header, options.tokens.send)) return send.fetch(request);
    return new Response("Unauthorized", {
      status: 401,
      headers: { "www-authenticate": "Bearer" },
    });
  };
}
