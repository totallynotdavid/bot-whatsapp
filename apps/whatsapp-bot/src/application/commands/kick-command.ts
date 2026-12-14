import { redactError } from "@bot-whatsapp/whatsapp";
import { BaseCommand } from "./base-command";
import type {
  CommandMetadata,
  CommandContext,
  CommandResult,
} from "../../domain/command";
import { Rank } from "../../domain/user";
import type { CommandDeps } from "../command-deps";
import {
  MESSAGES,
  formatModerationDailyCap,
  formatModerationWarned,
} from "../../i18n/es";
import { log } from "../../lib/logging/logger";

export class KickCommand extends BaseCommand {
  readonly metadata: CommandMetadata = {
    name: "kick",
    aliases: ["ban", "expulsar"],
    minRank: Rank.REGULAR,
    description: "Advierte o expulsa a un usuario del grupo",
    usage: "kick (responde o menciona al usuario) [motivo]",
    // Who may kick is decided by WhatsApp group roles, not by bot
    // subscriptions.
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
          "Responde a un mensaje o menciona a alguien para expulsarlo.",
      };
    }

    const reason = context.args.join(" ").trim() || "moderator removal";
    const decision = this.deps.moderation.evaluateRemoval({
      chatId,
      targetId: targetUserId,
      issuerId: context.user.phoneNumber,
      selfId: this.deps.sender.getSelfId(),
      reason,
    });

    if (decision.action === "refuse") {
      if (decision.reason === "bot") {
        return {
          type: "error",
          userMessage: MESSAGES.errors.moderationBotRefused,
        };
      }
      if (decision.reason === "self") {
        return {
          type: "error",
          userMessage: MESSAGES.errors.moderationSelfRefused,
        };
      }
      return {
        type: "error",
        userMessage: formatModerationDailyCap(decision.limit ?? 2),
      };
    }

    if (decision.action === "warn") {
      return {
        type: "text",
        content: formatModerationWarned(decision.warningCount),
      };
    }

    try {
      await this.deps.sender.removeParticipant(chatId, targetUserId);
      this.deps.moderation.recordRemovalResult({
        chatId,
        targetId: targetUserId,
        issuerId: context.user.phoneNumber,
        reason,
        succeeded: true,
      });
    } catch (error) {
      this.deps.moderation.recordRemovalResult({
        chatId,
        targetId: targetUserId,
        issuerId: context.user.phoneNumber,
        reason,
        succeeded: false,
      });
      log("error", "Failed to remove participant", {
        chatId,
        error: redactError(error),
      });
      return {
        type: "error",
        userMessage:
          "No pude expulsar al usuario. Verifica que el bot sea administrador.",
      };
    }

    return {
      type: "text",
      content: MESSAGES.success.userKicked,
    };
  }
}
