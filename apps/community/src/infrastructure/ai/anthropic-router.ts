import Anthropic from "@anthropic-ai/sdk";
import type { Router } from "@risinghq/whatsapp";
import type { Message } from "@risinghq/whatsapp/transport";
import { z } from "zod";
import { TIMEOUTS } from "../../config/constants";

const SYSTEM = `You map one WhatsApp message to at most one tool of a bot.
Call a tool only when the message clearly asks for what that tool does.
Otherwise answer with no tool call. Nobody reads your text answer.
Take tool inputs from the message. Do not invent content.`;

// The longest tool input is a LaTeX document.
const MAX_TOKENS = 4096;

export interface AnthropicRouterOptions {
  readonly apiKey: string;
  readonly model: string;
  readonly baseURL?: string;
}

export function createAnthropicRouter(options: AnthropicRouterOptions): Router {
  const client = new Anthropic({
    apiKey: options.apiKey,
    baseURL: options.baseURL,
    timeout: TIMEOUTS.EXTERNAL_API_MS,
    maxRetries: 1,
  });

  return async (message, tools) => {
    const response = await client.messages.create({
      model: options.model,
      max_tokens: MAX_TOKENS,
      system: SYSTEM,
      tools: tools.map(({ name, description, input }) => ({
        name,
        description,
        input_schema: z.toJSONSchema(input) as Anthropic.Tool.InputSchema,
      })),
      tool_choice: { type: "auto", disable_parallel_tool_use: true },
      messages: [{ role: "user", content: describe(message) }],
    });
    for (const block of response.content) {
      if (block.type === "tool_use") {
        return { name: block.name, input: block.input };
      }
    }
    return null;
  };
}

// The model gets the text and whether there is something attached, never the
// file or the quoted message itself.
function describe(message: Message): string {
  const notes = [
    message.media && "[The message has a file attached.]",
    message.quoted && "[The message replies to an earlier message.]",
  ].filter(Boolean);
  return [message.text, ...notes].join("\n");
}
