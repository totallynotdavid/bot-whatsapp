import { BaseCommand } from "./base-command";
import type {
  CommandMetadata,
  CommandContext,
  CommandResult,
} from "../../domain/command";
import { Rank } from "../../domain/user";
import type { CommandDeps } from "../command-deps";
import { phoneOf } from "../services/phone-of";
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
    private readonly deps: Pick<CommandDeps, "messaging" | "moderation">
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

    const { chat, sender } = context.message;
    const { groups, contacts } = this.deps.messaging;
    const isOwner = context.user.rank === Rank.OWNER;
    if (!isOwner && !(await groups?.isAdmin(chat, sender))) {
      return {
        type: "error",
        userMessage: MESSAGES.errors.kickAdminOnly,
      };
    }

    const target = this.getTarget(context);
    if (!target) {
      return {
        type: "error",
        userMessage:
          "Responde a un mensaje o menciona a alguien para advertirlo.",
      };
    }

    const targetUserId = await phoneOf(contacts, target, chat);
    const self = groups?.self();
    const selfId = self?.phone ?? self?.id;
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
      chat.id,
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
