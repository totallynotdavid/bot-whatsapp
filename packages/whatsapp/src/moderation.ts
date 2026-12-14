import type { DatabaseSync } from "./sqlite";

export interface ModerationSettings {
  readonly chatId: string;
  readonly warnFirst: boolean;
  readonly warnWindowHours: number;
  readonly maxPerDay: number;
}

export interface ModerationLogEntry {
  readonly id: number;
  readonly chatId: string;
  readonly action: "warn" | "kick";
  readonly targetId: string;
  readonly issuerId: string;
  readonly reason: string;
  readonly outcome: string;
  readonly createdAt: string;
}

export type RemovalDecision =
  | { readonly action: "kick" }
  | { readonly action: "warn"; readonly warningCount: number }
  | {
      readonly action: "refuse";
      readonly reason: "self" | "bot" | "daily-cap";
      readonly limit?: number;
    };

export const DEFAULT_MODERATION_SETTINGS = {
  warnFirst: true,
  warnWindowHours: 24,
  maxPerDay: 2,
} as const;

/**
 * Enforces group moderation guardrails in SQLite:
 * - Bot and caller can never be removed.
 * - First kick warns within the configured window when `warnFirst` is on.
 * - Removals per group are capped per 24-hour window.
 * - Every warning, removal, and refusal is audited in `moderation_log`.
 */
export class ModerationGuard {
  constructor(private readonly db: DatabaseSync) {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS moderation_settings (
        chat_id TEXT PRIMARY KEY,
        warn_first INTEGER NOT NULL,
        warn_window_hours INTEGER NOT NULL,
        max_per_day INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS moderation_warnings (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        chat_id TEXT NOT NULL,
        target_id TEXT NOT NULL,
        issuer_id TEXT NOT NULL,
        reason TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS moderation_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        chat_id TEXT NOT NULL,
        action TEXT NOT NULL,
        target_id TEXT NOT NULL,
        issuer_id TEXT NOT NULL,
        reason TEXT NOT NULL,
        outcome TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_mod_warnings_lookup
        ON moderation_warnings (chat_id, target_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_mod_log_lookup
        ON moderation_log (chat_id, action, outcome, created_at);
    `);
  }

  getSettings(chatId: string): ModerationSettings {
    const row = this.db
      .prepare(
        "SELECT chat_id, warn_first, warn_window_hours, max_per_day FROM moderation_settings WHERE chat_id = ?"
      )
      .get(chatId) as
      | {
          chat_id: string;
          warn_first: number;
          warn_window_hours: number;
          max_per_day: number;
        }
      | undefined;

    if (!row) {
      return {
        chatId,
        ...DEFAULT_MODERATION_SETTINGS,
      };
    }

    return {
      chatId: row.chat_id,
      warnFirst: row.warn_first === 1,
      warnWindowHours: row.warn_window_hours,
      maxPerDay: row.max_per_day,
    };
  }

  updateSettings(
    chatId: string,
    patch: Partial<Omit<ModerationSettings, "chatId">>
  ): ModerationSettings {
    const current = this.getSettings(chatId);
    const next: ModerationSettings = {
      chatId,
      warnFirst: patch.warnFirst ?? current.warnFirst,
      warnWindowHours: Math.max(
        1,
        patch.warnWindowHours ?? current.warnWindowHours
      ),
      maxPerDay: Math.max(1, patch.maxPerDay ?? current.maxPerDay),
    };

    this.db
      .prepare(
        `INSERT INTO moderation_settings (chat_id, warn_first, warn_window_hours, max_per_day)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(chat_id) DO UPDATE SET
           warn_first = excluded.warn_first,
           warn_window_hours = excluded.warn_window_hours,
           max_per_day = excluded.max_per_day`
      )
      .run(
        next.chatId,
        next.warnFirst ? 1 : 0,
        next.warnWindowHours,
        next.maxPerDay
      );

    return next;
  }

  issueWarning(
    chatId: string,
    targetId: string,
    issuerId: string,
    reason: string,
    now = new Date()
  ): number {
    const iso = now.toISOString();
    this.db
      .prepare(
        "INSERT INTO moderation_warnings (chat_id, target_id, issuer_id, reason, created_at) VALUES (?, ?, ?, ?, ?)"
      )
      .run(chatId, targetId, issuerId, reason, iso);
    this.recordLog(chatId, "warn", targetId, issuerId, reason, "warned", iso);
    return this.recentWarningsCount(chatId, targetId, now);
  }

  evaluateRemoval(params: {
    chatId: string;
    targetId: string;
    issuerId: string;
    selfId: string | null;
    reason?: string;
    now?: Date;
  }): RemovalDecision {
    const now = params.now ?? new Date();
    const reason = params.reason ?? "moderator removal";
    const iso = now.toISOString();

    if (params.selfId && params.targetId === params.selfId) {
      this.recordLog(
        params.chatId,
        "kick",
        params.targetId,
        params.issuerId,
        reason,
        "refused:bot",
        iso
      );
      return { action: "refuse", reason: "bot" };
    }

    if (params.targetId === params.issuerId) {
      this.recordLog(
        params.chatId,
        "kick",
        params.targetId,
        params.issuerId,
        reason,
        "refused:self",
        iso
      );
      return { action: "refuse", reason: "self" };
    }

    const settings = this.getSettings(params.chatId);

    if (settings.warnFirst) {
      const warnings = this.recentWarningsCount(
        params.chatId,
        params.targetId,
        now,
        settings.warnWindowHours
      );
      if (warnings === 0) {
        const count = this.issueWarning(
          params.chatId,
          params.targetId,
          params.issuerId,
          reason,
          now
        );
        return { action: "warn", warningCount: count };
      }
    }

    const kicksToday = this.recentKicksCount(params.chatId, now);
    if (kicksToday >= settings.maxPerDay) {
      this.recordLog(
        params.chatId,
        "kick",
        params.targetId,
        params.issuerId,
        reason,
        "refused:daily-cap",
        iso
      );
      return {
        action: "refuse",
        reason: "daily-cap",
        limit: settings.maxPerDay,
      };
    }

    return { action: "kick" };
  }

  recordRemovalResult(params: {
    chatId: string;
    targetId: string;
    issuerId: string;
    reason?: string;
    succeeded: boolean;
    now?: Date;
  }): void {
    const now = params.now ?? new Date();
    this.recordLog(
      params.chatId,
      "kick",
      params.targetId,
      params.issuerId,
      params.reason ?? "moderator removal",
      params.succeeded ? "kicked" : "failed",
      now.toISOString()
    );
  }

  listLog(chatId: string, limit = 20): ModerationLogEntry[] {
    const rows = this.db
      .prepare(
        `SELECT id, chat_id, action, target_id, issuer_id, reason, outcome, created_at
         FROM moderation_log
         WHERE chat_id = ?
         ORDER BY id DESC
         LIMIT ?`
      )
      .all(chatId, limit) as {
      id: number;
      chat_id: string;
      action: "warn" | "kick";
      target_id: string;
      issuer_id: string;
      reason: string;
      outcome: string;
      created_at: string;
    }[];

    return rows.map((row) => ({
      id: row.id,
      chatId: row.chat_id,
      action: row.action,
      targetId: row.target_id,
      issuerId: row.issuer_id,
      reason: row.reason,
      outcome: row.outcome,
      createdAt: row.created_at,
    }));
  }

  private recentWarningsCount(
    chatId: string,
    targetId: string,
    now: Date,
    windowHours = this.getSettings(chatId).warnWindowHours
  ): number {
    const cutoff = new Date(
      now.getTime() - windowHours * 3_600_000
    ).toISOString();
    const row = this.db
      .prepare(
        "SELECT COUNT(*) AS count FROM moderation_warnings WHERE chat_id = ? AND target_id = ? AND created_at >= ?"
      )
      .get(chatId, targetId, cutoff) as { count: number };
    return row.count;
  }

  private recentKicksCount(chatId: string, now: Date): number {
    const cutoff = new Date(now.getTime() - 24 * 3_600_000).toISOString();
    const row = this.db
      .prepare(
        "SELECT COUNT(*) AS count FROM moderation_log WHERE chat_id = ? AND action = 'kick' AND outcome = 'kicked' AND created_at >= ?"
      )
      .get(chatId, cutoff) as { count: number };
    return row.count;
  }

  private recordLog(
    chatId: string,
    action: "warn" | "kick",
    targetId: string,
    issuerId: string,
    reason: string,
    outcome: string,
    createdAt: string
  ): void {
    this.db
      .prepare(
        "INSERT INTO moderation_log (chat_id, action, target_id, issuer_id, reason, outcome, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
      )
      .run(chatId, action, targetId, issuerId, reason, outcome, createdAt);
  }
}
