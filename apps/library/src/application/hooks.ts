import type { CommandInput, Hooks } from "@risinghq/whatsapp";
import type { EventLog } from "./ports/event-log";
import { senderPhone } from "./sender-phone";

// The library answers its group only, and keeps a record of what was asked.
export function createLibraryHooks(
  events: EventLog,
  prefix: string,
  now: () => Date
): Hooks {
  async function failed(input: CommandInput, error: unknown): Promise<void> {
    await events.failed({
      message: input.message,
      phone: await senderPhone(input.actor),
      error,
      at: now(),
    });
  }

  return {
    listens: (message) => message.chat.kind === "group",
    async unknown(input) {
      await failed(input, new Error(`Unrecognized command: ${input.name}`));
      return null;
    },
    async used(input) {
      await events.commandUsed({
        commandId: `${prefix}${input.name}`,
        commandName: input.name,
        message: input.message,
        phone: await senderPhone(input.actor),
        at: now(),
      });
    },
    failed,
  };
}
