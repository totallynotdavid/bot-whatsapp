import type { WAMessage } from "@whiskeysockets/baileys";
import type { Logger } from "../transport";
import type { BaileysSocket } from "./socket-types";

export const RESEND_INTERVAL_MS = 5 * 60_000;
const RESEND_ATTEMPTS = 6;

// Baileys asks the phone for an unreadable message once and drops the request
// after a few seconds, so a phone that is offline then never answers. This
// keeps asking while the process runs.
export class ResendTracker {
  private readonly pending = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(
    private readonly socket: BaileysSocket,
    private readonly logger: Logger
  ) {}

  track(raw: WAMessage): void {
    const id = raw.key.id;
    if (id && !this.pending.has(id)) this.schedule(id, raw, 1);
  }

  resolve(id: string): void {
    clearTimeout(this.pending.get(id));
    this.pending.delete(id);
  }

  stop(): void {
    for (const id of this.pending.keys()) this.resolve(id);
  }

  private schedule(id: string, raw: WAMessage, attempt: number): void {
    const timer = setTimeout(() => {
      if (attempt > RESEND_ATTEMPTS) {
        this.pending.delete(id);
        this.logger("warn", "WhatsApp message stayed unreadable", {
          event: "whatsapp_message_unreadable",
          messageId: id,
          chatId: raw.key.remoteJid,
        });
        return;
      }
      void this.request(raw);
      this.schedule(id, raw, attempt + 1);
    }, RESEND_INTERVAL_MS);
    timer.unref();
    this.pending.set(id, timer);
  }

  private async request(raw: WAMessage): Promise<void> {
    try {
      // The phone's answer may omit these.
      await this.socket.requestPlaceholderResend(
        { ...raw.key },
        {
          key: raw.key,
          messageTimestamp: raw.messageTimestamp,
          pushName: raw.pushName,
          participant: raw.participant,
          verifiedBizName: raw.verifiedBizName,
        }
      );
    } catch (error) {
      this.logger("warn", "WhatsApp resend request failed", {
        event: "whatsapp_resend_failed",
        messageId: raw.key.id,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
}
