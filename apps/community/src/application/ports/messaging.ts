import type { Delivery } from "@bot-whatsapp/core";
import type {
  ChatRef,
  MessageRef,
  Outgoing,
  Transport,
} from "@bot-whatsapp/transport";

// The part of a transport that commands use. Sends go through the bot's outbox,
// which may still be retrying one when this resolves.
export interface Messaging extends Pick<
  Transport,
  "download" | "parseChat" | "reactions" | "groups" | "contacts"
> {
  send(
    chat: ChatRef,
    content: Outgoing,
    replyTo?: MessageRef
  ): Promise<Delivery>;
}
