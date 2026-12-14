import type { CommandHandler } from "../../domain/command";

// Commands by name and alias, for help and for the checks that run before a
// command. The bot rejects duplicate names when it is built.
export class CommandCatalog {
  private readonly handlers: CommandHandler[] = [];
  private readonly byName = new Map<string, CommandHandler>();

  add(handler: CommandHandler): void {
    this.handlers.push(handler);
    const { name, aliases } = handler.metadata;
    for (const key of [name, ...aliases]) {
      this.byName.set(key.toLowerCase(), handler);
    }
  }

  getHandler(nameOrAlias: string): CommandHandler | null {
    return this.byName.get(nameOrAlias.toLowerCase()) ?? null;
  }

  getAllHandlers(): CommandHandler[] {
    return [...this.handlers];
  }

  // Every name and alias with the command it stands for.
  names(): [string, CommandHandler][] {
    return [...this.byName];
  }
}
