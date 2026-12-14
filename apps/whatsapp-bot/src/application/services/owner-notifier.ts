import {
  redactError,
  redactPhone,
  type MessageSender,
} from "@bot-whatsapp/whatsapp";
import type { Message } from "../../domain/message";
import { log } from "../../lib/logging/logger";

export class OwnerNotifier {
  constructor(
    private readonly sender: Pick<MessageSender, "sendText" | "toChatId">,
    private readonly ownerPhone: string
  ) {}

  // Never rejects; failures are logged and dropped to avoid breaking the user reply.
  // Redacts phone numbers, chat identifiers, and error messages so user input
  // never leaks into owner notifications.
  async notify(
    error: unknown,
    message: Message,
    commandName?: string
  ): Promise<void> {
    const safeError = redactError(error);
    const safeSender = redactPhone(message.senderId);
    const chatKind = message.isGroup ? "grupo" : "privado";

    const text =
      `⚠️ *Error Crítico*\n\n` +
      `${commandName ? `Comando: ${commandName}\n` : ""}` +
      `Usuario: ${safeSender}\n` +
      `Chat: ${chatKind}\n` +
      `Error: ${safeError}`;

    try {
      await this.sender.sendText(this.sender.toChatId(this.ownerPhone), text);
    } catch (notifyError) {
      log("error", "Failed to notify owner", {
        originalError: safeError,
        notifyError: redactError(notifyError),
      });
    }
  }
}
