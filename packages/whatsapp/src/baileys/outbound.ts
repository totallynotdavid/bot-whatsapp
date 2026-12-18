import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { Boom } from "@hapi/boom";
import {
  DisconnectReason,
  type AnyMessageContent,
} from "@whiskeysockets/baileys";
import mime from "mime-types";
import type { FileInput, Outgoing, SendOutcome } from "../transport";
import { toOggOpus } from "../media";
import { NotConnectedError } from "./reconnecting-socket";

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

// The thumbnail a chat shows before the image loads. Baileys computes none when
// one is given, which spares it a native image library. A file Bun cannot read
// is still sent, without a thumbnail.
async function preview(image: Buffer) {
  try {
    const { width, height } = await new Bun.Image(image).metadata();
    const thumbnail = await new Bun.Image(image)
      .resize(32)
      .jpeg({ quality: 50 })
      .toBuffer();
    return { jpegThumbnail: thumbnail.toString("base64"), width, height };
  } catch {
    return { jpegThumbnail: "" };
  }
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
      return {
        image: data,
        mimetype,
        caption: content.caption,
        ...(await preview(data)),
      };
    case "video":
      return {
        video: data,
        mimetype,
        caption: content.caption,
        gifPlayback: content.gif || undefined,
      };
    case "audio":
      // Phones play a voice note only as Ogg/Opus. A browser records WebM or
      // MP4, so every other format is converted first.
      if (content.voice) {
        const ogg = mimetype?.startsWith("audio/ogg");
        return {
          audio: ogg ? data : await toOggOpus(data),
          mimetype: "audio/ogg; codecs=opus",
          ptt: true,
        };
      }
      return { audio: data, mimetype };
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
