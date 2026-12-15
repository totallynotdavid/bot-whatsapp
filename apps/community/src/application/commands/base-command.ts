import type { UserRef } from "@risinghq/whatsapp/transport";
import type {
  CommandHandler,
  CommandMetadata,
  CommandContext,
  CommandResult,
} from "../../domain/command";

export abstract class BaseCommand implements CommandHandler {
  abstract readonly metadata: CommandMetadata;

  abstract execute(context: CommandContext): Promise<CommandResult>;

  protected requiresMedia(context: CommandContext): boolean {
    return (
      context.message.media !== undefined ||
      context.message.quoted !== undefined
    );
  }

  protected requiresGroup(context: CommandContext): boolean {
    return context.message.chat.kind === "group";
  }

  protected getTarget(context: CommandContext): UserRef | null {
    return (
      context.message.quoted?.sender ?? context.message.mentions[0] ?? null
    );
  }
}
