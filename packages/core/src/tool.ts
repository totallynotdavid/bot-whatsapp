import type { Message } from "@bot-whatsapp/transport";
import type { z } from "zod";

// What running a command does to the world outside the bot.
export type Effect = "read" | "send" | "moderate";

// How a caller that has no command text, such as a model, runs a command.
export interface Tool {
  readonly effect: Effect;
  readonly description: string;
  readonly input: z.ZodObject;
  // Throws when the value does not match `input`.
  args(value: unknown): string[];
}

export function tool<S extends z.ZodObject>(spec: {
  readonly effect: Effect;
  readonly description: string;
  readonly input: S;
  args(value: z.output<S>): string[];
}): Tool {
  return { ...spec, args: (value) => spec.args(spec.input.parse(value)) };
}

export interface ToolOffer {
  readonly name: string;
  readonly description: string;
  readonly input: z.ZodObject;
}

export interface ToolCall {
  readonly name: string;
  readonly input: unknown;
}

// Picks the command that a plain-language message asks for, or none.
export type Router = (
  message: Message,
  tools: readonly ToolOffer[]
) => Promise<ToolCall | null>;
