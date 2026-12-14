import type { DatabaseSync } from "./sqlite";

export interface FeatureDefinition {
  readonly key: string;
  readonly title: string;
  readonly description: string;
  readonly commands: readonly string[];
  readonly defaultEnabled?: boolean;
}

export interface FeatureStatus {
  readonly feature: FeatureDefinition;
  readonly enabled: boolean;
}

/**
 * Single registry owning which bot abilities are enabled per chat.
 * Turning a feature off disables its commands during both routing and /help
 * discovery.
 */
export class FeatureRegistry {
  private readonly byKey = new Map<string, FeatureDefinition>();
  private readonly byCommand = new Map<string, FeatureDefinition>();

  constructor(
    private readonly db: DatabaseSync,
    definitions: readonly FeatureDefinition[]
  ) {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS feature_switches (
        chat_id TEXT NOT NULL,
        feature_key TEXT NOT NULL,
        enabled INTEGER NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (chat_id, feature_key)
      );
    `);

    for (const def of definitions) {
      const key = def.key.toLowerCase();
      if (this.byKey.has(key)) {
        throw new Error(`Duplicate feature key: ${def.key}`);
      }
      this.byKey.set(key, def);
      for (const cmd of def.commands) {
        const normalizedCmd = cmd.toLowerCase();
        if (this.byCommand.has(normalizedCmd)) {
          throw new Error(
            `Command "${cmd}" is already claimed by another feature`
          );
        }
        this.byCommand.set(normalizedCmd, def);
      }
    }
  }

  all(): FeatureDefinition[] {
    return [...this.byKey.values()];
  }

  find(key: string): FeatureDefinition | undefined {
    return this.byKey.get(key.toLowerCase());
  }

  featureForCommand(commandName: string): FeatureDefinition | undefined {
    return this.byCommand.get(commandName.toLowerCase());
  }

  isEnabled(chatId: string, key: string): boolean {
    const def = this.find(key);
    if (!def) return false;
    const row = this.db
      .prepare(
        "SELECT enabled FROM feature_switches WHERE chat_id = ? AND feature_key = ?"
      )
      .get(chatId, def.key) as { enabled: number } | undefined;
    if (!row) return def.defaultEnabled ?? true;
    return row.enabled === 1;
  }

  isCommandEnabled(chatId: string, commandName: string): boolean {
    const def = this.featureForCommand(commandName);
    if (!def) return true;
    return this.isEnabled(chatId, def.key);
  }

  setEnabled(chatId: string, key: string, enabled: boolean): boolean {
    const def = this.find(key);
    if (!def) return false;
    this.db
      .prepare(
        `INSERT INTO feature_switches (chat_id, feature_key, enabled, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(chat_id, feature_key) DO UPDATE SET
           enabled = excluded.enabled,
           updated_at = excluded.updated_at`
      )
      .run(chatId, def.key, enabled ? 1 : 0, new Date().toISOString());
    return true;
  }

  statusForChat(chatId: string): FeatureStatus[] {
    const rows = this.db
      .prepare(
        "SELECT feature_key, enabled FROM feature_switches WHERE chat_id = ?"
      )
      .all(chatId) as { feature_key: string; enabled: number }[];
    const overrides = new Map<string, boolean>(
      rows.map((row) => [row.feature_key, row.enabled === 1])
    );

    return this.all().map((feature) => ({
      feature,
      enabled: overrides.get(feature.key) ?? feature.defaultEnabled ?? true,
    }));
  }
}
