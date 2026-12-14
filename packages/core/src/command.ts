import type { Message, Outgoing, UserRef } from "@bot-whatsapp/transport";
import type { SendRequest } from "./outbox";
import type { Tool } from "./tool";

export interface Actor {
  readonly user: UserRef;
  // Looked up once, on the first call. Null when the backend does not know it.
  phone(): Promise<string | null>;
}

export interface CommandInput {
  readonly message: Message;
  // As typed, lowercased; an alias stays an alias.
  readonly name: string;
  readonly args: string[];
  readonly actor: Actor;
}

export type Reply = Pick<
  SendRequest,
  "content" | "replyTo" | "fallback" | "cleanup"
>;

export interface Result {
  // Sent to the chat the command came from, in this order.
  readonly replies?: readonly Reply[];
  readonly failed?: boolean;
}

// A command never holds a sender: it returns what to say.
export interface Command {
  readonly name: string;
  readonly aliases?: readonly string[];
  readonly tool?: Tool;
  run(input: CommandInput): Promise<Result>;
}

export interface Module {
  readonly name: string;
  readonly commands: readonly Command[];
}

export function text(body: string): { content: Outgoing } {
  return { content: { kind: "text", text: body } };
}

export function parseCommand(
  body: string,
  prefix: string
): { name: string; args: string[] } | null {
  const trimmed = body.trim();
  if (!trimmed.startsWith(prefix)) return null;

  const [name, ...args] = trimmed.slice(prefix.length).split(/\s+/);
  return name ? { name: name.toLowerCase(), args } : null;
}
