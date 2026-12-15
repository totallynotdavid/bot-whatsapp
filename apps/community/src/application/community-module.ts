import type { Command, CommandInput, Module, Result } from "@risinghq/whatsapp";
import { redactError } from "@risinghq/whatsapp/logger";
import type { CommandHandler } from "../domain/command";
import type { Message } from "../domain/message";
import { MESSAGES } from "../i18n/es";
import { log } from "../lib/logging/logger";
import { toResult } from "../presentation/to-result";
import type { OwnerNotifier } from "./services/owner-notifier";
import type { UserService } from "./services/user-service";

export interface CommunityModuleDeps {
  readonly userService: Pick<UserService, "getUser">;
  readonly ownerNotifier: Pick<OwnerNotifier, "notify">;
}

// Users are stored by phone number. A user whose number the backend does not
// know is stored under their opaque id.
export async function senderPhone(input: CommandInput): Promise<string> {
  return (await input.actor.phone()) ?? input.actor.user.id;
}

export function createCommunityModule(
  handlers: readonly CommandHandler[],
  deps: CommunityModuleDeps
): Module {
  return {
    name: "community",
    commands: handlers.map((handler) => toCommand(handler, deps)),
  };
}

function toCommand(
  handler: CommandHandler,
  deps: CommunityModuleDeps
): Command {
  const { name, aliases } = handler.metadata;

  return {
    name,
    aliases,
    tool: handler.tool,
    async run(input): Promise<Result> {
      try {
        const message = await toMessage(input);
        const user = await deps.userService.getUser(message.senderPhone);
        const result = await handler.execute({
          message,
          user,
          args: input.args,
        });
        return toResult(result, message.ref);
      } catch (error) {
        return internalError(deps, input, name, error);
      }
    },
  };
}

async function toMessage(input: CommandInput): Promise<Message> {
  return { ...input.message, senderPhone: await senderPhone(input) };
}

// Tells the user something failed and tells the owner what.
export async function internalError(
  deps: CommunityModuleDeps,
  input: CommandInput,
  command: string,
  error: unknown
): Promise<Result> {
  const { ref } = input.message;
  log("error", "Command failed", {
    command,
    messageId: ref.id,
    error: redactError(error),
  });
  const message = await toMessage(input);
  void deps.ownerNotifier.notify(error, message, command);
  return {
    ...toResult(
      { type: "error", userMessage: MESSAGES.errors.internalError },
      ref
    ),
    failed: true,
  };
}
