import type { CommandInput, Hooks, Result } from "@bot-whatsapp/core";
import type { FeatureRegistry } from "@bot-whatsapp/whatsapp/features";
import type { RateLimiter } from "@bot-whatsapp/whatsapp/runtime";
import {
  MAX_COMMAND_SUGGESTIONS,
  MIN_COMMAND_SIMILARITY,
} from "../config/constants";
import type { CommandHandler } from "../domain/command";
import { Rank } from "../domain/user";
import { formatFeatureDisabled, MESSAGES } from "../i18n/es";
import { calculateSimilarity } from "../lib/utils/text-similarity";
import { toResult } from "../presentation/to-result";
import {
  internalError,
  senderPhone,
  type CommunityModuleDeps,
} from "./community-module";
import type { GroupStore } from "./ports/group-store";
import type { CommandCatalog } from "./services/command-catalog";
import type { PermissionChecker } from "./services/permission-checker";

export interface CommunityHookDeps extends CommunityModuleDeps {
  readonly catalog: CommandCatalog;
  readonly permissionChecker: PermissionChecker;
  readonly groups: GroupStore;
  readonly features: FeatureRegistry;
  readonly commandPrefix: string;
  // Absent in the REPL. The owner is never limited.
  readonly rateLimit?: {
    readonly limiter: RateLimiter;
    readonly ownerPhone: string;
  };
}

export function createCommunityHooks(deps: CommunityHookDeps): Hooks {
  const refuse = (input: CommandInput, userMessage: string): Result =>
    toResult({ type: "error", userMessage }, input.message.ref);

  async function isLimited(input: CommandInput): Promise<boolean> {
    if (!deps.rateLimit) return false;
    const phone = await senderPhone(input);
    return (
      phone !== deps.rateLimit.ownerPhone &&
      !deps.rateLimit.limiter.allow(phone)
    );
  }

  async function denial(
    input: CommandInput,
    handler: CommandHandler
  ): Promise<string | null> {
    const { name, minRank, requiresActiveGroup } = handler.metadata;
    const { chat } = input.message;

    const user = await deps.userService.getUser(await senderPhone(input));
    const permission = deps.permissionChecker.checkPermission(user, minRank);
    if (!permission.allowed) {
      return permission.denialReason || MESSAGES.errors.permissionDenied;
    }

    if (
      (requiresActiveGroup ?? minRank === Rank.REGULAR) &&
      chat.kind === "group"
    ) {
      const group = await deps.groups.findByGroupId(chat.id);
      if (!group?.isActive) return MESSAGES.errors.groupSubscriptionInactive;
    }

    if (!deps.features.isCommandEnabled(chat.id, name)) {
      const feature = deps.features.featureForCommand(name);
      return formatFeatureDisabled(feature?.title ?? name);
    }

    return null;
  }

  function suggestions(typed: string, chatId: string): string[] {
    return deps.catalog
      .names()
      .filter(([, handler]) =>
        deps.features.isCommandEnabled(chatId, handler.metadata.name)
      )
      .map(([name]) => ({
        name,
        similarity: calculateSimilarity(typed, name),
      }))
      .filter((item) => item.similarity >= MIN_COMMAND_SIMILARITY)
      .sort((a, b) => b.similarity - a.similarity)
      .slice(0, MAX_COMMAND_SUGGESTIONS)
      .map((item) => `${deps.commandPrefix}${item.name}`);
  }

  return {
    async guard(input, command) {
      try {
        if (await isLimited(input)) {
          return refuse(input, MESSAGES.errors.rateLimited);
        }
        const handler = deps.catalog.getHandler(command.name);
        const reason = handler ? await denial(input, handler) : null;
        return reason ? refuse(input, reason) : null;
      } catch (error) {
        return internalError(deps, input, command.name, error);
      }
    },

    async unknown(input) {
      if (await isLimited(input)) {
        return refuse(input, MESSAGES.errors.rateLimited);
      }
      const similar = suggestions(input.name, input.message.chat.id);
      const hint = similar.length
        ? `\n\n¿Quisiste decir: ${similar.join(", ")}?`
        : "";
      return refuse(input, `${MESSAGES.errors.commandNotFound}${hint}`);
    },

    // What no command or check caught, including a reply that was not sent.
    async failed(input, error) {
      const message = {
        ...input.message,
        senderPhone: await senderPhone(input),
      };
      await deps.ownerNotifier.notify(error, message, input.name);
    },
  };
}
