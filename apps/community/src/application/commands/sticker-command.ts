import { BaseCommand } from "./base-command";
import type {
  CommandMetadata,
  CommandContext,
  CommandResult,
} from "../../domain/command";
import { Rank } from "../../domain/user";
import type { CommandDeps } from "../command-deps";
import {
  normalizeMimeType,
  validateMedia,
} from "../../lib/validation/media-validator";
import { log } from "../../lib/logging/logger";
import { redactError, redactPhone } from "@bot-whatsapp/whatsapp";

const EXTENSION_BY_MIME: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "video/mp4": "mp4",
  "video/webm": "webm",
};

export class StickerCommand extends BaseCommand {
  readonly metadata: CommandMetadata = {
    name: "sticker",
    aliases: ["s", "stiker"],
    minRank: Rank.REGULAR,
    description: "Convierte una imagen, GIF o video en sticker",
    usage: "sticker (envía con imagen/video o responde a una)",
  };

  constructor(
    private readonly deps: Pick<CommandDeps, "jobs" | "sender" | "tempFiles">
  ) {
    super();
  }

  async execute(context: CommandContext): Promise<CommandResult> {
    if (!this.requiresMedia(context)) {
      return {
        type: "error",
        userMessage:
          "Envía o responde a una imagen/video para crear un sticker.",
      };
    }

    const targetMessageId = context.message.hasMedia
      ? context.message.id
      : context.message.quotedMessageId!;

    const mediaInfo = await this.deps.sender.getMediaInfo(targetMessageId);

    if (!mediaInfo) {
      return {
        type: "error",
        userMessage: "No se pudo obtener información del medio.",
      };
    }

    const rejection = validateMedia(mediaInfo);

    if (rejection) {
      return { type: "error", userMessage: rejection };
    }

    const chatId = context.message.chatId;
    const messageId = context.message.id;

    this.deps.jobs.enqueue(
      "sticker",
      async () => {
        const media = await this.deps.sender.downloadMedia(targetMessageId);
        if (!media) {
          throw new Error("Media unavailable for sticker conversion");
        }
        const ext =
          EXTENSION_BY_MIME[normalizeMimeType(media.mimeType)] ?? "bin";
        const filePath = await this.deps.tempFiles.saveBuffer(
          media.buffer,
          ext
        );
        try {
          await this.deps.sender.sendSticker(chatId, filePath, messageId);
        } finally {
          await this.deps.tempFiles.cleanup(filePath);
        }
      },
      async (error) => {
        log("error", "Sticker job failed", {
          messageId,
          error: redactError(error),
        });
        await this.deps.sender
          .sendText(
            chatId,
            "❌ No pude crear el sticker. Intenta con otro archivo.",
            messageId
          )
          .catch(() => {});
      }
    );

    log("info", "Sticker job scheduled", {
      messageId,
      userId: redactPhone(context.user.phoneNumber),
    });

    return {
      type: "queued",
      queueMessage: "⏳ Procesando tu sticker...",
    };
  }
}
