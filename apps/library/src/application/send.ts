import type { ChatRef, Outgoing } from "@bot-whatsapp/transport";
import type { Messaging } from "./ports/messaging";

// Rejects unless the backend confirmed the message went out.
export async function send(
  messaging: Pick<Messaging, "send">,
  chat: ChatRef,
  content: Outgoing
): Promise<void> {
  const outcome = await messaging.send(chat, content);
  if (outcome.kind !== "sent") {
    throw new Error(`Send ${outcome.kind}: ${outcome.reason}`);
  }
}

export function sendText(
  messaging: Pick<Messaging, "send">,
  chat: ChatRef,
  text: string
): Promise<void> {
  return send(messaging, chat, { kind: "text", text });
}
