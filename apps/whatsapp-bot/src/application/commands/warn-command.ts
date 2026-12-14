import { BaseCommand } from "./base-command";
import type {
  CommandMetadata,
  CommandContext,
  CommandResult,
} from "../../domain/command";
import { Rank } from "../../domain/user";
import type { CommandDeps } from "../command-deps";
import { MESSAGES, formatModerationWarned } from "../../i18n/es";

export class WarnCommand extends BaseCommand {
  readonly metadata: CommandMetadata = {
    name: "warn",
    aliases: ["advertir"],
    minRank: Rank.REGULAR,
    description: "Registra una advertencia para un usuario del grupo",
    usage: "warn (responde o menciona al usuario) [motivo]",
    requiresActiveGroup: false,
  };

  constructor(
    private readonly deps: Pick<CommandDeps, "sender" | "moderation">
  ) {
    super();
  }

  async execute(context: CommandContext): Promise<CommandResult> {
    if (!this.requiresGroup(context)) {
      return {
        type: "error",
        userMessage: MESSAGES.errors.groupOnly,
      };
    }

    const { chatId } = context.message;
    const isOwner = context.user.rank === Rank.OWNER;
    if (
      !isOwner &&
      !(await this.deps.sender.isGroupAdmin(chatId, context.user.phoneNumber))
    ) {
      return {
        type: "error",
        userMessage: MESSAGES.errors.kickAdminOnly,
      };
    }

    const targetUserId = this.getTargetUserId(context);
    if (!targetUserId) {
      return {
        type: "error",
        userMessage:
          "Responde a un mensaje o menciona a alguien para advertirlo.",
      };
    }

    const selfId = this.deps.sender.getSelfId();
    if (selfId && targetUserId === selfId) {
      return {
        type: "error",
        userMessage: MESSAGES.errors.moderationBotRefused,
      };
    }

    if (targetUserId === context.user.phoneNumber) {
      return {
        type: "error",
        userMessage: MESSAGES.errors.moderationSelfRefused,
      };
    }

    const reason = context.args.join(" ").trim() || "moderator warning";
    const count = this.deps.moderation.issueWarning(
      chatId,
      targetUserId,
      context.user.phoneNumber,
      reason
    );

    return {
      type: "text",
      content: formatModerationWarned(count),
    };
  }
}
