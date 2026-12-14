import { BaseCommand } from "./base-command";
import type {
  CommandMetadata,
  CommandContext,
  CommandResult,
} from "../../domain/command";
import { Rank } from "../../domain/user";
import type { CommandDeps } from "../command-deps";
import { GLOBAL_BROADCAST_DELAY_MS } from "../../config/constants";
import { MESSAGES, formatGlobalBroadcastResult } from "../../i18n/es";
import { log } from "../../lib/logging/logger";

export class GlobalCommand extends BaseCommand {
  readonly metadata: CommandMetadata = {
    name: "global",
    aliases: [],
    minRank: Rank.OWNER,
    description: "Envía un mensaje a todos los usuarios premium activos",
    usage: "global <mensaje>",
    requiresActiveGroup: false,
  };

  constructor(private readonly deps: Pick<CommandDeps, "users" | "messaging">) {
    super();
  }

  async execute(context: CommandContext): Promise<CommandResult> {
    const text = context.args.join(" ");

    if (!text) {
      return {
        type: "error",
        userMessage: MESSAGES.errors.globalMessageRequired,
      };
    }

    const users = await this.deps.users.findAllActivePremiumUsers();

    let succeeded = 0;
    let failed = 0;

    for (let i = 0; i < users.length; i++) {
      const user = users[i]!;

      const failure = await this.sendTo(user.phoneNumber, text);
      if (failure === null) {
        succeeded++;
      } else {
        failed++;
        log("error", "Failed to send global broadcast message", {
          phoneNumber: user.phoneNumber,
          error: failure,
        });
      }

      const isLastRecipient = i === users.length - 1;
      if (!isLastRecipient) {
        await new Promise((resolve) =>
          setTimeout(resolve, GLOBAL_BROADCAST_DELAY_MS)
        );
      }
    }

    log("info", "Global broadcast finished", {
      requestedBy: context.user.phoneNumber,
      succeeded,
      failed,
    });

    return {
      type: "text",
      content: formatGlobalBroadcastResult(succeeded, failed),
    };
  }

  // The reason the text did not go out, or null when it did.
  private async sendTo(phone: string, text: string): Promise<string | null> {
    const chat = this.deps.messaging.parseChat(phone);
    if (!chat) return "Not a phone number";

    const outcome = await this.deps.messaging.send(chat, {
      kind: "text",
      text,
    });
    // A queued text is accepted: the outbox sends it.
    return outcome.kind === "sent" || outcome.kind === "queued"
      ? null
      : outcome.reason;
  }
}
