import {
  getContentType,
  type proto,
  type WAMessage,
} from "@whiskeysockets/baileys";
import type { MediaInfo, MediaType } from "@bot-whatsapp/whatsapp";

type IMessage = proto.IMessage;

const MEDIA_TYPE_BY_CONTENT_KEY: Partial<Record<string, MediaType>> = {
  imageMessage: "image",
  videoMessage: "video",
  audioMessage: "audio",
  documentMessage: "document",
};

export function unwrapContent(
  content: IMessage | null | undefined
): IMessage | undefined {
  let current = content ?? undefined;
  for (let i = 0; i < 4 && current; i++) {
    const next =
      current.ephemeralMessage?.message ??
      current.viewOnceMessage?.message ??
      current.viewOnceMessageV2?.message ??
      current.documentWithCaptionMessage?.message;
    if (!next) break;
    current = next;
  }
  return current;
}

export function extractBody(content: IMessage | null | undefined): string {
  const inner = unwrapContent(content);
  if (!inner) return "";
  if (inner.conversation) return inner.conversation;
  if (inner.extendedTextMessage?.text) return inner.extendedTextMessage.text;
  if (inner.imageMessage) return inner.imageMessage.caption ?? "";
  if (inner.videoMessage) return inner.videoMessage.caption ?? "";
  if (inner.documentMessage) return inner.documentMessage.caption ?? "";
  return "";
}

export function extractContextInfo(
  content: IMessage | null | undefined
): proto.IContextInfo | undefined {
  const inner = unwrapContent(content);
  if (!inner) return undefined;
  return (
    inner.extendedTextMessage?.contextInfo ??
    inner.imageMessage?.contextInfo ??
    inner.videoMessage?.contextInfo ??
    inner.audioMessage?.contextInfo ??
    inner.documentMessage?.contextInfo ??
    inner.stickerMessage?.contextInfo ??
    undefined
  );
}

export function extractMediaType(
  content: IMessage | null | undefined
): MediaType | undefined {
  const inner = unwrapContent(content);
  const key = getContentType(inner);
  return key ? MEDIA_TYPE_BY_CONTENT_KEY[key] : undefined;
}

// Reads the size and mimetype the message already carries, without
// downloading the file.
export function extractMediaInfo(
  content: IMessage | null | undefined
): MediaInfo | null {
  const inner = unwrapContent(content);
  const key = getContentType(inner);
  const media =
    key === "imageMessage"
      ? inner?.imageMessage
      : key === "videoMessage"
        ? inner?.videoMessage
        : key === "audioMessage"
          ? inner?.audioMessage
          : key === "documentMessage"
            ? inner?.documentMessage
            : undefined;
  if (!media?.mimetype) return null;
  return { sizeBytes: toNumber(media.fileLength), mimeType: media.mimetype };
}

// WhatsApp embeds the full quoted message in every reply's contextInfo, so a
// reply to media the bot never itself observed (sent before this process
// started, or from a chat history sync) can still be looked up by id: no
// need to have seen the quoted message live to answer /sticker on it.
export function buildQuotedMessage(
  chatId: string,
  context: proto.IContextInfo | undefined
): WAMessage | undefined {
  if (!context?.stanzaId || !context.quotedMessage) return undefined;
  return {
    key: {
      remoteJid: chatId,
      id: context.stanzaId,
      fromMe: false,
      participant: context.participant ?? undefined,
    },
    message: context.quotedMessage,
  };
}

// proto fields typed as `number | Long | null` carry a `long` package
// instance for values that may exceed 2^53; this codebase never needs that
// precision, so it is narrowed straight to `number`.
type LongLike = { toNumber(): number };

export function toDate(timestamp: number | LongLike | null | undefined): Date {
  return new Date(toNumber(timestamp) * 1000);
}

function toNumber(value: number | LongLike | null | undefined): number {
  if (typeof value === "number") return value;
  if (value && typeof value === "object" && "toNumber" in value) {
    return value.toNumber();
  }
  return 0;
}
