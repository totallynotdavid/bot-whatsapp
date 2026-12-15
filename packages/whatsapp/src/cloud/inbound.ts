// Turns one webhook body into transport events. Meta adds message types and
// fields, so anything unexpected is skipped with a reason and never fails the
// whole delivery.

import type {
  ChatRef,
  ContentKind,
  Inbound,
  MediaType,
  Message,
  MessageRef,
} from "../transport";
import { z } from "zod";

const text = z.string().min(1);
const timestamp = z.coerce.number().int().positive();

const envelope = z.object({
  object: z.literal("whatsapp_business_account"),
  entry: z.array(
    z.object({ changes: z.array(z.object({ value: z.unknown() })) })
  ),
});

const value = z.object({
  metadata: z.object({
    phone_number_id: text,
    display_phone_number: z.string().optional(),
  }),
  contacts: z
    .array(
      z.object({
        wa_id: z.string().optional(),
        profile: z.object({ name: z.string().optional() }).optional(),
      })
    )
    .optional(),
  messages: z.array(z.unknown()).optional(),
  message_echoes: z.array(z.unknown()).optional(),
  statuses: z.array(z.unknown()).optional(),
});

const media = z.object({
  id: text,
  mime_type: z.string().optional(),
  caption: z.string().optional(),
  filename: z.string().optional(),
});

const reply = z.object({ id: text, title: z.string() });

const message = z.object({
  id: text,
  from: z.string().optional(),
  to: z.string().optional(),
  timestamp,
  type: text,
  text: z.object({ body: z.string() }).optional(),
  interactive: z
    .object({ button_reply: reply.optional(), list_reply: reply.optional() })
    .optional(),
  button: z
    .object({ text: z.string(), payload: z.string().optional() })
    .optional(),
  image: media.optional(),
  video: media.optional(),
  audio: media.optional(),
  document: media.optional(),
  sticker: media.optional(),
  reaction: z
    .object({ message_id: text, emoji: z.string().optional() })
    .optional(),
  context: z
    .object({
      id: z.string().optional(),
      forwarded: z.boolean().optional(),
      frequently_forwarded: z.boolean().optional(),
    })
    .optional(),
  referral: z
    .object({
      source_id: z.string().optional(),
      source_url: z.string().optional(),
      headline: z.string().optional(),
      body: z.string().optional(),
      ctwa_clid: z.string().optional(),
    })
    .optional(),
});

const status = z.object({
  id: text,
  status: z.enum(["sent", "delivered", "read", "failed"]),
  recipient_id: text,
  errors: z
    .array(z.object({ code: z.number(), title: z.string().optional() }))
    .optional(),
});

const MEDIA_TYPES: readonly MediaType[] = [
  "image",
  "video",
  "audio",
  "document",
  "sticker",
];
// Changes to an earlier message, or notices, which no one reads as a message.
const SILENT_TYPES = new Set(["revoke", "edit", "system"]);
const OTHER_TYPES: ReadonlyMap<string, ContentKind> = new Map([
  ["location", "location"],
  ["contacts", "contact"],
  ["order", "unsupported"],
]);

export interface Parsed {
  readonly events: Inbound[];
  // What was left out or failed, for the log.
  readonly notes: string[];
}

export function directChat(channel: string, id: string): ChatRef {
  return { channel, id, kind: "direct" };
}

const digits = (number: string | undefined) => number?.replace(/\D/g, "") ?? "";

export function parseWebhook(
  body: unknown,
  channel: string,
  phoneNumberId: string
): Parsed {
  const events: Inbound[] = [];
  const notes: string[] = [];
  const parsed = envelope.safeParse(body);
  if (!parsed.success) return { events, notes: ["unrecognized webhook body"] };

  for (const change of parsed.data.entry.flatMap((entry) => entry.changes)) {
    const found = value.safeParse(change.value);
    // A business account's other numbers, and fields about the account itself.
    if (!found.success) continue;
    const { metadata, contacts = [] } = found.data;
    if (metadata.phone_number_id !== phoneNumberId) continue;

    for (const raw of found.data.messages ?? []) {
      const item = message.safeParse(raw);
      const from = digits(item.data?.from);
      if (!item.success || !from) {
        notes.push("skipped a message without a readable sender");
        continue;
      }
      const contact = contacts.find((entry) => digits(entry.wa_id) === from);
      const converted = toMessage(
        item.data,
        directChat(channel, from),
        from,
        contact?.profile?.name
      );
      if (converted) events.push({ kind: "message", message: converted });
    }

    // Sent from the business's own phone app.
    for (const raw of found.data.message_echoes ?? []) {
      const item = message.safeParse(raw);
      const to = digits(item.data?.to);
      if (!item.success || !to) {
        notes.push("skipped an echo without a readable recipient");
        continue;
      }
      const own =
        digits(item.data.from) || digits(metadata.display_phone_number);
      const converted = toMessage(item.data, directChat(channel, to), own);
      if (converted) events.push({ kind: "own-message", message: converted });
    }

    for (const raw of found.data.statuses ?? []) {
      const item = status.safeParse(raw);
      if (!item.success) continue;
      const { id, recipient_id, errors } = item.data;
      for (const error of errors ?? []) {
        notes.push(
          `delivery of ${id} failed: ${error.code} ${error.title ?? ""}`
        );
      }
      events.push({
        kind: "status",
        ref: { chat: directChat(channel, digits(recipient_id)), id },
        status: item.data.status,
      });
    }
  }
  return { events, notes };
}

function toMessage(
  raw: z.infer<typeof message>,
  chat: ChatRef,
  sender: string,
  senderName?: string
): Message | null {
  if (SILENT_TYPES.has(raw.type)) return null;

  const ref: MessageRef = { chat, id: raw.id };
  if (raw.type === "reaction") {
    return raw.reaction
      ? {
          ref,
          chat,
          sender: { id: sender, phone: sender },
          senderName,
          timestamp: new Date(raw.timestamp * 1000),
          text: raw.reaction.emoji ?? "",
          content: "reaction",
          mentions: [],
          quoted: { ref: { chat, id: raw.reaction.message_id } },
        }
      : null;
  }
  const type = MEDIA_TYPES.find((kind) => kind === raw.type);
  const file = type && raw[type];
  const pressed = raw.interactive?.button_reply ?? raw.interactive?.list_reply;
  const readable =
    file !== undefined ||
    pressed !== undefined ||
    raw.text !== undefined ||
    raw.button !== undefined ||
    OTHER_TYPES.has(raw.type);

  return {
    ref,
    chat,
    sender: { id: sender, phone: sender },
    senderName,
    timestamp: new Date(raw.timestamp * 1000),
    text:
      raw.text?.body ??
      pressed?.title ??
      raw.button?.text ??
      file?.caption ??
      "",
    media: file && {
      message: ref,
      type,
      mimeType: file.mime_type ?? "application/octet-stream",
      fileName: file.filename,
      token: file.id,
    },
    content: OTHER_TYPES.get(raw.type),
    buttonId: pressed?.id ?? raw.button?.payload,
    mentions: [],
    quoted: raw.context?.id ? { ref: { chat, id: raw.context.id } } : undefined,
    forwarded: raw.context?.frequently_forwarded
      ? "many"
      : raw.context?.forwarded
        ? "once"
        : undefined,
    referral: raw.referral && {
      sourceId: raw.referral.source_id,
      sourceUrl: raw.referral.source_url,
      headline: raw.referral.headline,
      body: raw.referral.body,
      clickId: raw.referral.ctwa_clid,
    },
    unreadable: readable ? undefined : true,
  };
}
