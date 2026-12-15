// What is true of every transport that speaks to a linked WhatsApp account,
// whether the library runs in this process or behind a gateway. It imports no
// library, so a client that only talks to a gateway can use it.

import type { ChatRef, OutgoingKind } from "./index";

// Buttons and templates exist only on the Cloud API.
export const WEB_ACCEPTS: ReadonlySet<OutgoingKind> = new Set([
  "text",
  "image",
  "document",
  "video",
  "audio",
  "sticker",
]);

const CHAT_ID_HOSTS = /@(s\.whatsapp\.net|g\.us|lid)$/;

export function normalizePhoneNumber(jidOrPhone: string): string {
  const atIndex = jidOrPhone.indexOf("@");
  const withoutHost =
    atIndex === -1 ? jidOrPhone : jidOrPhone.slice(0, atIndex);
  const colonIndex = withoutHost.indexOf(":");
  const phoneNumber =
    colonIndex === -1 ? withoutHost : withoutHost.slice(0, colonIndex);
  return phoneNumber.replace(/\D/g, "");
}

export function toJid(phoneNumber: string): string {
  return `${normalizePhoneNumber(phoneNumber)}@s.whatsapp.net`;
}

export function chatRef(channel: string, jid: string): ChatRef {
  const kind = jid.endsWith("@g.us") ? "group" : "direct";
  return { channel, id: jid, kind };
}

export function parseChat(channel: string, input: string): ChatRef | null {
  const text = input.trim();
  if (CHAT_ID_HOSTS.test(text)) return chatRef(channel, text);
  const phone = text.replace(/[\s+()-]/g, "");
  return /^\d{7,15}$/.test(phone) ? chatRef(channel, toJid(phone)) : null;
}
