import { redactError, redactPhone } from "@risinghq/whatsapp/logger";
import type { Message } from "../../domain/message";
import { log } from "../../lib/logging/logger";
import type { Messaging } from "../ports/messaging";

export class OwnerNotifier {
  constructor(
    private readonly messaging: Pick<Messaging, "send" | "parseChat">,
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
    const safeSender = redactPhone(message.senderPhone);
    const chatKind = message.chat.kind === "group" ? "grupo" : "privado";

    const text =
      `⚠️ *Error Crítico*\n\n` +
      `${commandName ? `Comando: ${commandName}\n` : ""}` +
      `Usuario: ${safeSender}\n` +
      `Chat: ${chatKind}\n` +
      `Error: ${safeError}`;

    const owner = this.messaging.parseChat(this.ownerPhone);
    const outcome = owner
      ? await this.messaging.send(owner, { kind: "text", text })
      : null;
    if (outcome?.kind !== "sent" && outcome?.kind !== "queued") {
      log("error", "Failed to notify owner", {
        originalError: safeError,
        notifyError: outcome ? outcome.reason : "Invalid owner phone",
      });
    }
  }
}
