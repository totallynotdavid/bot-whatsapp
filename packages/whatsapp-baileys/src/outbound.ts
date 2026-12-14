import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { Boom } from "@hapi/boom";
import {
  DisconnectReason,
  type AnyMessageContent,
} from "@whiskeysockets/baileys";
import mime from "mime-types";
import type {
  FileInput,
  Outgoing,
  OutgoingKind,
  SendOutcome,
} from "@bot-whatsapp/transport";
import { NotConnectedError } from "./reconnecting-socket";

// Buttons and templates exist only on the Cloud API.
export const ACCEPTED: ReadonlySet<OutgoingKind> = new Set([
  "text",
  "image",
  "document",
  "video",
  "audio",
  "sticker",
]);

const REFUSED_STATUSES: ReadonlySet<number> = new Set([401, 403, 404]);

async function readInput(file: FileInput) {
  const path = typeof file.source === "string" ? file.source : undefined;
  const name = file.name ?? (path ? basename(path) : "file");
  return {
    data:
      typeof file.source === "string"
        ? await readFile(file.source)
        : Buffer.from(file.source),
    mimetype: file.mimeType ?? (mime.lookup(name) || undefined),
    name,
  };
}

export async function toContent(content: Outgoing): Promise<AnyMessageContent> {
  if (content.kind === "buttons" || content.kind === "template") {
    throw new Error(`cannot send ${content.kind}`);
  }
  if (content.kind === "text") {
    return {
      text: content.text,
      mentions: content.mentions?.map((user) => user.id),
    };
  }

  const { data, mimetype, name } = await readInput(content.file);
  switch (content.kind) {
    case "image":
      return { image: data, mimetype, caption: content.caption };
    case "video":
      return {
        video: data,
        mimetype,
        caption: content.caption,
        gifPlayback: content.gif || undefined,
      };
    case "audio":
      return { audio: data, mimetype, ptt: content.voice || undefined };
    case "sticker":
      return { sticker: data };
    case "document":
      return {
        document: data,
        mimetype: mimetype ?? "application/octet-stream",
        fileName: name,
        caption: content.caption,
      };
  }
}

// What a failed socket send says about whether the message left.
export function sendFailure(error: unknown): SendOutcome {
  const reason = error instanceof Error ? error.message : String(error);
  if (error instanceof NotConnectedError) return { kind: "transient", reason };

  const status = error instanceof Boom ? error.output.statusCode : undefined;
  // Baileys refuses to write to a closed socket, so nothing was sent.
  if (status === DisconnectReason.connectionClosed) {
    return { kind: "transient", reason };
  }
  if (status !== undefined && REFUSED_STATUSES.has(status)) {
    return { kind: "permanent", reason };
  }
  return { kind: "ambiguous", reason };
}
