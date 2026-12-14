import type { Outgoing } from "@bot-whatsapp/transport";
import type { Messaging } from "../application/ports/messaging";
import type { TempStore } from "../application/ports/temp-store";
import type { CommandResult } from "../domain/command";
import type { Message } from "../domain/message";
import { log } from "../lib/logging/logger";

export class ResponseBuilder {
  constructor(
    private readonly messaging: Pick<Messaging, "send">,
    private readonly tempFiles: Pick<TempStore, "cleanup">
  ) {}

  async send(result: CommandResult, originalMessage: Message): Promise<void> {
    switch (result.type) {
      case "text":
        await this.replyText(originalMessage, result.content);
        break;

      case "media":
        try {
          const sent = await this.reply(originalMessage, result.content);
          if (sent && result.followUpText) {
            await this.replyText(originalMessage, result.followUpText);
          }
        } finally {
          if (result.cleanupPath) {
            await this.tempFiles.cleanup(result.cleanupPath);
          }
        }
        break;

      case "queued":
        await this.replyText(originalMessage, result.queueMessage);
        break;

      case "error":
        await this.replyText(originalMessage, `❌ ${result.userMessage}`);
        break;

      case "none":
        break;
    }
  }

  private replyText(message: Message, text: string): Promise<boolean> {
    return this.reply(message, { kind: "text", text });
  }

  private async reply(message: Message, content: Outgoing): Promise<boolean> {
    const outcome = await this.messaging.send(
      message.chat,
      content,
      message.ref
    );
    if (outcome.kind === "sent") return true;

    log("error", "Failed to send response", {
      messageId: message.ref.id,
      contentKind: content.kind,
      outcome: outcome.kind,
      error: outcome.reason,
    });
    return false;
  }
}
