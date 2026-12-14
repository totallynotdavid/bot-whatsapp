import { tool } from "@bot-whatsapp/core";
import { z } from "zod";
import { BaseCommand } from "./base-command";
import type {
  CommandMetadata,
  CommandContext,
  CommandResult,
} from "../../domain/command";
import { Rank, canExecuteCommand } from "../../domain/user";
import type { CommandDeps } from "../command-deps";
import { MESSAGES } from "../../i18n/es";

export class HelpCommand extends BaseCommand {
  readonly metadata: CommandMetadata = {
    name: "help",
    aliases: ["h", "ayuda"],
    minRank: Rank.REGULAR,
    description: "Muestra la lista de comandos disponibles",
    usage: "help [comando]",
  };

  readonly tool = tool({
    effect: "read",
    description:
      "List the bot's commands, or explain one of them. Use it when asked what the bot can do.",
    input: z.object({ command: z.string().optional() }),
    args: ({ command }) => (command ? [command] : []),
  });

  constructor(
    private readonly deps: Pick<CommandDeps, "catalog" | "features">
  ) {
    super();
  }

  async execute(context: CommandContext): Promise<CommandResult> {
    const targetCommandName = context.args[0];
    const chatId = context.message.chat.id;

    if (targetCommandName) {
      return this.showCommandDetails(
        targetCommandName,
        context.user.rank,
        chatId
      );
    }

    return this.showAllCommands(context.user.rank, chatId);
  }

  private showCommandDetails(
    commandName: string,
    userRank: Rank,
    chatId: string
  ): CommandResult {
    const handler = this.deps.catalog.getHandler(commandName);

    if (
      !handler ||
      !this.deps.features.isCommandEnabled(chatId, handler.metadata.name)
    ) {
      return { type: "error", userMessage: MESSAGES.errors.commandNotFound };
    }

    if (!canExecuteCommand(userRank, handler.metadata.minRank)) {
      return { type: "error", userMessage: MESSAGES.errors.permissionDenied };
    }

    const content =
      `📖 *Ayuda: ${handler.metadata.name}*\n\n` +
      `📝 ${handler.metadata.description}\n` +
      `⌨️ Uso: /${handler.metadata.usage}\n` +
      `🔒 Rango mínimo: ${Rank[handler.metadata.minRank]}`;

    return { type: "text", content };
  }

  private showAllCommands(userRank: Rank, chatId: string): CommandResult {
    const allHandlers = this.deps.catalog.getAllHandlers();

    const visibleCommands = allHandlers
      .filter(
        (handler) =>
          canExecuteCommand(userRank, handler.metadata.minRank) &&
          this.deps.features.isCommandEnabled(chatId, handler.metadata.name)
      )
      .map((handler) => `/${handler.metadata.name}`)
      .sort();

    const content =
      `${MESSAGES.info.helpHeader}\n\n` +
      `Comandos disponibles (${Rank[userRank]}):\n\n` +
      visibleCommands.join("\n") +
      `\n\nEscribe /help <comando> para más detalles.`;

    return { type: "text", content };
  }
}
