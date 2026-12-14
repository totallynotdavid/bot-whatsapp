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
  formatFeatureNotFound,
  formatFeatureUpdated,
} from "../../i18n/es";

export class FeaturesCommand extends BaseCommand {
  readonly metadata: CommandMetadata = {
    name: "features",
    aliases: ["funciones"],
    minRank: Rank.REGULAR,
    description: "Lista o cambia las funciones activas en este chat",
    usage: "features [on|off <función>]",
  };

  constructor(private readonly deps: Pick<CommandDeps, "features" | "groups">) {
    super();
  }

  async execute(context: CommandContext): Promise<CommandResult> {
    const [actionArg, keyArg] = context.args;
    const chatId = context.message.chat.id;

    if (!actionArg) {
      const statuses = this.deps.features.statusForChat(chatId);
      const lines = statuses.map(
        ({ feature, enabled }) =>
          `${enabled ? "✅" : "⛔"} *${feature.key}*: ${feature.description}`
      );
      return {
        type: "text",
        content: `${MESSAGES.info.featuresHeader}\n\n${lines.join("\n")}`,
      };
    }

    const action = actionArg.toLowerCase();
    if ((action !== "on" && action !== "off") || !keyArg) {
      return {
        type: "error",
        userMessage: MESSAGES.errors.featuresUsage,
      };
    }

    const allowed = await this.canToggle(context);
    if (!allowed) {
      return {
        type: "error",
        userMessage: MESSAGES.errors.featuresToggleNotAllowed,
      };
    }

    const feature = this.deps.features.find(keyArg);
    if (!feature) {
      return {
        type: "error",
        userMessage: formatFeatureNotFound(keyArg),
      };
    }

    const enabled = action === "on";
    this.deps.features.setEnabled(chatId, feature.key, enabled);
    return {
      type: "text",
      content: formatFeatureUpdated(feature.title, enabled),
    };
  }

  private async canToggle(context: CommandContext): Promise<boolean> {
    if (context.user.rank >= Rank.OWNER) return true;
    if (!this.requiresGroup(context)) return false;
    const group = await this.deps.groups.findByGroupId(context.message.chat.id);
    return group !== null && group.contactNumber === context.user.phoneNumber;
  }
}
