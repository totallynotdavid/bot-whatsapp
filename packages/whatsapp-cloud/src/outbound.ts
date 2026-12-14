import { readFile } from "node:fs/promises";
import { basename, extname } from "node:path";
import type { FileInput, Outgoing } from "@bot-whatsapp/transport";
import type { Graph } from "./graph";

type FileOutgoing = Extract<Outgoing, { file: FileInput }>;

// Graph rejects an upload whose type does not match the file.
const TYPE_BY_EXTENSION: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".mp4": "video/mp4",
  ".3gp": "video/3gpp",
  ".ogg": "audio/ogg",
  ".opus": "audio/ogg",
  ".mp3": "audio/mpeg",
  ".aac": "audio/aac",
  ".amr": "audio/amr",
  ".m4a": "audio/mp4",
  ".pdf": "application/pdf",
  ".txt": "text/plain",
  ".doc": "application/msword",
  ".docx":
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xls": "application/vnd.ms-excel",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".ppt": "application/vnd.ms-powerpoint",
  ".pptx":
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};

const TYPE_BY_KIND: Record<FileOutgoing["kind"], string> = {
  image: "image/jpeg",
  video: "video/mp4",
  audio: "audio/ogg",
  sticker: "image/webp",
  document: "application/octet-stream",
};

async function upload(graph: Graph, content: FileOutgoing) {
  const { source, mimeType, name } = content.file;
  const fileName =
    name ?? (typeof source === "string" ? basename(source) : content.kind);
  const type =
    mimeType ??
    TYPE_BY_EXTENSION[extname(fileName).toLowerCase()] ??
    TYPE_BY_KIND[content.kind];
  const data =
    typeof source === "string" ? await readFile(source) : Buffer.from(source);
  return { id: await graph.upload(data, type, fileName), fileName };
}

// The message body for one send, uploading its file first. Mentions are
// dropped: every Cloud chat is one person.
export async function toMessage(
  graph: Graph,
  content: Outgoing
): Promise<Record<string, unknown>> {
  switch (content.kind) {
    case "text":
      return { type: "text", text: { body: content.text } };
    case "image": {
      const { id } = await upload(graph, content);
      return { type: "image", image: { id, caption: content.caption } };
    }
    case "video": {
      const { id } = await upload(graph, content);
      return { type: "video", video: { id, caption: content.caption } };
    }
    case "document": {
      const { id, fileName } = await upload(graph, content);
      return {
        type: "document",
        document: { id, caption: content.caption, filename: fileName },
      };
    }
    case "audio": {
      const { id } = await upload(graph, content);
      return { type: "audio", audio: { id, voice: content.voice } };
    }
    case "sticker": {
      const { id } = await upload(graph, content);
      return { type: "sticker", sticker: { id } };
    }
    case "buttons":
      return {
        type: "interactive",
        interactive: {
          type: "button",
          body: { text: content.text },
          action: {
            buttons: content.buttons.map(({ id, title }) => ({
              type: "reply",
              reply: { id, title },
            })),
          },
        },
      };
    case "template":
      return {
        type: "template",
        template: {
          name: content.name,
          language: { code: content.language },
          components: content.values.length
            ? [
                {
                  type: "body",
                  parameters: content.values.map((text) => ({
                    type: "text",
                    text,
                  })),
                },
              ]
            : undefined,
        },
      };
  }
}
