import {
  getContentType,
  isJidBroadcast,
  isJidGroup,
  isJidNewsletter,
  jidNormalizedUser,
  proto,
  type GroupParticipant,
  type WAMessage,
  type WAMessageKey,
} from "@whiskeysockets/baileys";
import type {
  ChatRef,
  ContentKind,
  MediaRef,
  MediaType,
  Message,
  MessageRef,
  Referral,
  UserRef,
} from "../transport";
import { phoneJid } from "./group-members";
import {
  extractBody,
  extractContextInfo,
  isViewOnce,
  toDate,
  unwrapContent,
} from "./message-content";
import { normalizePhoneNumber, toJid } from "./message-mapping";
import type { BaileysSocket } from "./socket-types";

const PHONE_HOST = "@s.whatsapp.net";

const MEDIA_CONTENT = {
  imageMessage: "image",
  videoMessage: "video",
  audioMessage: "audio",
  documentMessage: "document",
  stickerMessage: "sticker",
  ptvMessage: "video",
} as const satisfies Record<string, MediaType>;

const TEXT_CONTENT = new Set(["conversation", "extendedTextMessage"]);

const CONTENT_KINDS: ReadonlyMap<string, ContentKind> = new Map([
  ["contactMessage", "contact"],
  ["contactsArrayMessage", "contact"],
  ["locationMessage", "location"],
  ["liveLocationMessage", "location"],
  ["pollCreationMessage", "poll"],
  ["pollCreationMessageV2", "poll"],
  ["pollCreationMessageV3", "poll"],
  ["reactionMessage", "reaction"],
]);

// Content that changes another message instead of being one.
const CONTROL_CONTENT = new Set([
  "protocolMessage",
  "editedMessage",
  "encReactionMessage",
  "keepInChatMessage",
  "pinInChatMessage",
  "pollUpdateMessage",
]);

export function chatRef(channel: string, jid: string): ChatRef {
  return { channel, id: jid, kind: isJidGroup(jid) ? "group" : "direct" };
}

export function messageRef(chat: ChatRef, key: WAMessageKey): MessageRef {
  const token = JSON.stringify({
    participant: key.participant ?? undefined,
    fromMe: key.fromMe ?? false,
  });
  return { chat, id: key.id ?? "", token };
}

export function messageKey(ref: MessageRef): WAMessageKey {
  const { participant, fromMe = false } = JSON.parse(ref.token ?? "{}") as {
    participant?: string;
    fromMe?: boolean;
  };
  return { remoteJid: ref.chat.id, id: ref.id, fromMe, participant };
}

// A person is named by their phone number's jid whenever it is known, so the
// same user keeps one id across LID and phone addressing.
export function userRef(jid: string): UserRef {
  if (!jid.endsWith(PHONE_HOST)) return { id: jidNormalizedUser(jid) };
  const phone = normalizePhoneNumber(jid);
  return { id: toJid(phone), phone };
}

export function withPrivateId(
  user: UserRef,
  ...jids: (string | null | undefined)[]
): UserRef {
  const lid = jids.find((jid) => jid?.endsWith("@lid"));
  return lid ? { ...user, privateId: jidNormalizedUser(lid) } : user;
}

// The chat and person a message belongs to, read from its key alone.
export function sourceOf(
  channel: string,
  raw: WAMessage
): { chat: ChatRef; user: UserRef } {
  const chat = chatRef(channel, raw.key.remoteJid ?? "");
  const [id, alt] =
    chat.kind === "group"
      ? [raw.key.participant ?? raw.participant ?? "", raw.key.participantAlt]
      : [chat.id, raw.key.remoteJidAlt];
  const phone = alt?.endsWith(PHONE_HOST) ? alt : id;
  return { chat, user: withPrivateId(userRef(phone), id, alt) };
}

// Reads only what Baileys already knows: no request leaves for a message.
export async function resolveUser(
  socket: BaileysSocket,
  jid: string,
  alt?: string | null,
  members: readonly GroupParticipant[] = []
): Promise<UserRef> {
  if (alt?.endsWith(PHONE_HOST)) return userRef(alt);
  try {
    return userRef(await phoneJid(socket, members, jid));
  } catch {
    return userRef(jid);
  }
}

// The token carries the media's own keys, so a download needs no message store.
function mediaRef(
  message: MessageRef,
  content: proto.IMessage | null | undefined
): MediaRef | undefined {
  // View-once media is for the recipient's eyes, so it is never offered.
  if (isViewOnce(content)) return undefined;
  const inner = unwrapContent(content);
  const key = getContentType(inner);
  if (!inner || !key || !(key in MEDIA_CONTENT)) return undefined;

  const contentKey = key as keyof typeof MEDIA_CONTENT;
  const media = inner[contentKey] as {
    mimetype?: string | null;
    fileLength?: unknown;
    fileName?: string | null;
    seconds?: number | null;
  };
  if (!media.mimetype) return undefined;

  return {
    message,
    type: MEDIA_CONTENT[contentKey],
    mimeType: media.mimetype,
    sizeBytes:
      media.fileLength === null || media.fileLength === undefined
        ? undefined
        : Number(media.fileLength),
    fileName: media.fileName ?? undefined,
    seconds: media.seconds ?? undefined,
    token: Buffer.from(proto.Message.encode(inner).finish()).toString("base64"),
  };
}

function referral(
  context: proto.IContextInfo | undefined
): Referral | undefined {
  const ad = context?.externalAdReply;
  if (!ad) return undefined;
  return {
    sourceId: ad.sourceId ?? undefined,
    sourceUrl: ad.sourceUrl ?? undefined,
    headline: ad.title ?? undefined,
    body: ad.body ?? undefined,
    clickId: ad.ctwaClid ?? undefined,
  };
}

function forwarded(
  context: proto.IContextInfo | undefined
): Message["forwarded"] {
  const score = context?.forwardingScore ?? 0;
  // WhatsApp shows "forwarded many times" from this score.
  if (score >= 5) return "many";
  return context?.isForwarded || score > 0 ? "once" : undefined;
}

function contentKind(
  content: proto.IMessage | null | undefined
): ContentKind | undefined {
  if (isViewOnce(content)) return "view-once";
  const key = getContentType(unwrapContent(content));
  if (!key || TEXT_CONTENT.has(key) || key in MEDIA_CONTENT) return undefined;
  return CONTENT_KINDS.get(key) ?? "unsupported";
}

function isUndecrypted(raw: WAMessage): boolean {
  return (
    !raw.message &&
    raw.messageStubType === proto.WebMessageInfo.StubType.CIPHERTEXT
  );
}

// False for status broadcasts, channels, reactions, edits and the other
// protocol traffic that arrives through the same event as messages.
export function isConversation(raw: WAMessage): boolean {
  const jid = raw.key.remoteJid;
  if (!jid || !raw.key.id) return false;
  if (isJidBroadcast(jid) || isJidNewsletter(jid)) return false;
  if (isUndecrypted(raw)) return true;
  const type = getContentType(unwrapContent(raw.message));
  return type !== undefined && !CONTROL_CONTENT.has(type);
}

export async function toMessage(
  socket: BaileysSocket,
  channel: string,
  raw: WAMessage,
  group?: {
    readonly name: string;
    readonly members: readonly GroupParticipant[];
  }
): Promise<Message> {
  const jid = raw.key.remoteJid ?? "";
  const chat = chatRef(channel, jid);
  const ref = messageRef(chat, raw.key);
  const members = group?.members ?? [];
  const user = (id: string, alt?: string | null) =>
    resolveUser(socket, id, alt, members);

  // The account owner is the sender of their own messages, in any chat.
  const senderJid = raw.key.fromMe
    ? (socket.user?.id ?? "")
    : chat.kind === "group"
      ? (raw.key.participant ?? raw.participant ?? "")
      : jid;
  const senderAlt = raw.key.fromMe
    ? undefined
    : chat.kind === "group"
      ? raw.key.participantAlt
      : raw.key.remoteJidAlt;

  const context = extractContextInfo(raw.message);
  let quoted: Message["quoted"];
  if (context?.stanzaId) {
    const quotedRef = messageRef(chat, {
      id: context.stanzaId,
      participant: context.participant,
    });
    quoted = {
      ref: quotedRef,
      sender: context.participant ? await user(context.participant) : undefined,
      text: context.quotedMessage
        ? extractBody(context.quotedMessage)
        : undefined,
      media: mediaRef(quotedRef, context.quotedMessage),
    };
  }

  const reaction = unwrapContent(raw.message)?.reactionMessage;
  if (reaction?.key) {
    quoted = { ref: messageRef(chat, reaction.key) };
  }

  return {
    ref,
    chat,
    chatName: group?.name,
    sender: withPrivateId(
      await user(senderJid, senderAlt),
      senderJid,
      senderAlt
    ),
    senderName: raw.pushName ?? undefined,
    timestamp: toDate(raw.messageTimestamp),
    text: reaction ? (reaction.text ?? "") : extractBody(raw.message),
    media: mediaRef(ref, raw.message),
    content: contentKind(raw.message),
    mentions: await Promise.all(
      (context?.mentionedJid ?? []).map((id) => user(id))
    ),
    quoted,
    forwarded: forwarded(context),
    referral: referral(context),
    unreadable: isUndecrypted(raw) || undefined,
  };
}
