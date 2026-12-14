import type { FeatureRegistry } from "@bot-whatsapp/whatsapp/features";
import { redactError } from "@bot-whatsapp/whatsapp";
import type {
  CommandHandler,
  CommandContext,
  CommandResult,
} from "../../domain/command";
import type { Message } from "../../domain/message";
import { parseCommand } from "../../domain/message";
import { Rank } from "../../domain/user";
import type { UserService } from "./user-service";
import type { PermissionChecker } from "./permission-checker";
import type { OwnerNotifier } from "./owner-notifier";
import type { GroupStore } from "../ports/group-store";
import { calculateSimilarity } from "../../lib/utils/text-similarity";
import {
  MIN_COMMAND_SIMILARITY,
  MAX_COMMAND_SUGGESTIONS,
} from "../../config/constants";
import { MESSAGES, formatFeatureDisabled } from "../../i18n/es";
import { log } from "../../lib/logging/logger";

export class CommandExecutor {
  private readonly commandsByName = new Map<string, CommandHandler>();
  private readonly commandsByAlias = new Map<string, string>();

  constructor(
    private readonly userService: UserService,
    private readonly permissionChecker: PermissionChecker,
    private readonly groups: GroupStore,
    private readonly ownerNotifier: OwnerNotifier,
    private readonly features: FeatureRegistry,
    private readonly commandPrefix: string
  ) {}

  registerCommand(handler: CommandHandler): void {
    const normalizedName = this.normalize(handler.metadata.name);

    if (this.commandsByName.has(normalizedName)) {
      throw new Error(`Command already registered: ${handler.metadata.name}`);
    }

    this.commandsByName.set(normalizedName, handler);

    for (const alias of handler.metadata.aliases) {
      const normalizedAlias = this.normalize(alias);

      if (this.commandsByAlias.has(normalizedAlias)) {
        throw new Error(`Alias already registered: ${alias}`);
      }

      this.commandsByAlias.set(normalizedAlias, normalizedName);
    }
  }

  async execute(message: Message): Promise<CommandResult | null> {
    const parsed = parseCommand(message.text, this.commandPrefix);

    if (!parsed) {
      return null;
    }

    const handler = this.routeCommand(parsed.name);

    if (!handler) {
      return this.handleUnknownCommand(parsed.name, message.chat.id);
    }

    const user = await this.userService.getUser(message.senderPhone);

    const permissionResult = this.permissionChecker.checkPermission(
      user,
      handler.metadata.minRank
    );

    if (!permissionResult.allowed) {
      return {
        type: "error",
        userMessage:
          permissionResult.denialReason || MESSAGES.errors.permissionDenied,
      };
    }

    const requiresActiveGroup =
      handler.metadata.requiresActiveGroup ??
      handler.metadata.minRank === Rank.REGULAR;

    if (requiresActiveGroup && message.chat.kind === "group") {
      const group = await this.groups.findByGroupId(message.chat.id);

      if (!group || !group.isActive) {
        return {
          type: "error",
          userMessage: MESSAGES.errors.groupSubscriptionInactive,
        };
      }
    }

    if (
      !this.features.isCommandEnabled(message.chat.id, handler.metadata.name)
    ) {
      const feature = this.features.featureForCommand(handler.metadata.name);
      return {
        type: "error",
        userMessage: formatFeatureDisabled(
          feature?.title ?? handler.metadata.name
        ),
      };
    }

    const context: CommandContext = {
      message,
      user,
      args: parsed.args,
    };

    try {
      return await handler.execute(context);
    } catch (error) {
      log("error", "Command failed", {
        command: handler.metadata.name,
        messageId: message.ref.id,
        error: redactError(error),
      });
      void this.ownerNotifier.notify(error, message, handler.metadata.name);
      return { type: "error", userMessage: MESSAGES.errors.internalError };
    }
  }

  getAllHandlers(): CommandHandler[] {
    return Array.from(this.commandsByName.values());
  }

  getHandler(commandName: string): CommandHandler | null {
    return this.routeCommand(commandName);
  }

  private routeCommand(commandName: string): CommandHandler | null {
    const normalized = this.normalize(commandName);

    const directMatch = this.commandsByName.get(normalized);
    if (directMatch) {
      return directMatch;
    }

    const canonicalName = this.commandsByAlias.get(normalized);
    if (canonicalName) {
      return this.commandsByName.get(canonicalName) || null;
    }

    return null;
  }

  private handleUnknownCommand(
    commandName: string,
    chatId: string
  ): CommandResult {
    const suggestions = this.suggestSimilar(commandName, chatId);

    let errorMessage = MESSAGES.errors.commandNotFound;

    if (suggestions.length > 0) {
      const formattedSuggestions = suggestions
        .map((s) => `${this.commandPrefix}${s}`)
        .join(", ");
      errorMessage += `\n\n¿Quisiste decir: ${formattedSuggestions}?`;
    }

    return { type: "error", userMessage: errorMessage };
  }

  private suggestSimilar(commandName: string, chatId: string): string[] {
    const enabledNames: string[] = [];
    for (const [name] of this.commandsByName) {
      if (this.features.isCommandEnabled(chatId, name)) {
        enabledNames.push(name);
      }
    }
    for (const [alias, canonical] of this.commandsByAlias) {
      if (this.features.isCommandEnabled(chatId, canonical)) {
        enabledNames.push(alias);
      }
    }

    const normalized = this.normalize(commandName);

    return enabledNames
      .map((name) => ({
        name,
        similarity: calculateSimilarity(normalized, name),
      }))
      .filter((item) => item.similarity >= MIN_COMMAND_SIMILARITY)
      .sort((a, b) => b.similarity - a.similarity)
      .slice(0, MAX_COMMAND_SUGGESTIONS)
      .map((item) => item.name);
  }

  private normalize(name: string): string {
    return name.toLowerCase().trim();
  }
}
