import type { MediaRef, MessageRef } from "@risinghq/whatsapp/transport";
import { tool } from "@risinghq/whatsapp";
import { z } from "zod";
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
import { redactError } from "@risinghq/whatsapp/logger";

const ANIMATED_MIME_TYPES: ReadonlySet<string> = new Set([
  "video/mp4",
  "video/webm",
  "image/gif",
]);

export class StickerCommand extends BaseCommand {
  readonly metadata: CommandMetadata = {
    name: "sticker",
    aliases: ["s", "stiker"],
    minRank: Rank.REGULAR,
    description: "Convierte una imagen, GIF o video en sticker",
    usage: "sticker (envía con imagen/video o responde a una)",
  };

  readonly tool = tool({
    effect: "send",
    description:
      "Turn the image, GIF or video attached to the message, or to the one it replies to, into a sticker.",
    input: z.object({}),
    args: () => [],
  });

  constructor(
    private readonly deps: Pick<CommandDeps, "jobs" | "messaging" | "toSticker">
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

    const { message } = context;
    const media = message.media ?? message.quoted?.media;

    if (!media) {
      return {
        type: "error",
        userMessage: "No se pudo obtener información del medio.",
      };
    }

    const rejection = validateMedia(media);

    if (rejection) {
      return { type: "error", userMessage: rejection };
    }

    const request = message.ref;

    this.deps.jobs.enqueue(
      "sticker",
      () => this.sendSticker(media, request),
      (error) => this.reportFailure(request, redactError(error))
    );

    log("info", "Sticker job scheduled", {
      messageId: request.id,
      userId: context.user.phoneNumber,
    });

    return {
      type: "queued",
      queueMessage: "⏳ Procesando tu sticker...",
    };
  }

  private async sendSticker(
    media: MediaRef,
    request: MessageRef
  ): Promise<void> {
    const source = await this.deps.messaging.download(media);
    const webp = await this.deps.toSticker(
      source.data,
      ANIMATED_MIME_TYPES.has(normalizeMimeType(source.mimeType))
    );
    const outcome = await this.deps.messaging.send(
      request.chat,
      { kind: "sticker", file: { source: webp, mimeType: "image/webp" } },
      request
    );
    // The outbox retries sends. Throwing here would make the job send again.
    if (outcome.kind !== "sent" && outcome.kind !== "queued") {
      await this.reportFailure(request, outcome.reason);
    }
  }

  private async reportFailure(
    request: MessageRef,
    reason: string
  ): Promise<void> {
    log("error", "Sticker job failed", {
      messageId: request.id,
      error: reason,
    });
    await this.deps.messaging.send(
      request.chat,
      {
        kind: "text",
        text: "❌ No pude crear el sticker. Intenta con otro archivo.",
      },
      request
    );
  }
}
