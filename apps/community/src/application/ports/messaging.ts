import type { Transport } from "@bot-whatsapp/transport";

// The part of a transport that commands and replies use.
export type Messaging = Pick<
  Transport,
  "send" | "download" | "parseChat" | "reactions" | "groups" | "contacts"
>;
