import { redactError } from "@risinghq/whatsapp/logger";
import { BaseCommand } from "./base-command";
import type {
  CommandMetadata,
  CommandContext,
  CommandResult,
} from "../../domain/command";
import { Rank } from "../../domain/user";
import type { CommandDeps } from "../command-deps";
import { phoneOf } from "../services/phone-of";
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
          "Responde a un mensaje o menciona a alguien para expulsarlo.",
      };
    }

    const targetId = await phoneOf(contacts, target, chat);
    const self = groups?.self();
    const reason = context.args.join(" ").trim() || "moderator removal";
    const removal = {
      chatId: chat.id,
      targetId,
      issuerId: context.user.phoneNumber,
      reason,
    };
    const decision = this.deps.moderation.evaluateRemoval({
      ...removal,
      selfId: self?.phone ?? self?.id ?? null,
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
      if (!groups) throw new Error("This transport cannot remove members");
      await groups.remove(chat, target);
      this.deps.moderation.recordRemovalResult({
        ...removal,
        succeeded: true,
      });
    } catch (error) {
      this.deps.moderation.recordRemovalResult({
        ...removal,
        succeeded: false,
      });
      log("error", "Failed to remove participant", {
        chatId: chat.id,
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
