import type { MessageRef } from "@bot-whatsapp/transport";
import type { RateLimiter } from "@bot-whatsapp/whatsapp/runtime";
import { parseCommand, type Message } from "../../domain/message";
import { MESSAGES } from "../../i18n/es";
import type { CommandExecutor } from "../services/command-executor";
import type { ResponseBuilder } from "../../presentation/response-builder";
import type { Acknowledgment } from "../../presentation/acknowledgment";
import type { ErrorHandler } from "./error-handler";
import { log } from "../../lib/logging/logger";

export interface RateLimitConfig {
  readonly limiter: RateLimiter;
  readonly ownerPhone: string;
  readonly commandPrefix: string;
}

export class MessageProcessor {
  constructor(
    private readonly commandExecutor: CommandExecutor,
    private readonly responseBuilder: ResponseBuilder,
    private readonly acknowledgment: Acknowledgment,
    private readonly errorHandler: ErrorHandler,
    private readonly rateLimit?: RateLimitConfig
  ) {}

  async process(message: Message): Promise<void> {
    const startTime = Date.now();

    if (
      this.rateLimit &&
      parseCommand(message.text, this.rateLimit.commandPrefix) !== null &&
      message.senderPhone !== this.rateLimit.ownerPhone &&
      !this.rateLimit.limiter.allow(message.senderPhone)
    ) {
      await this.responseBuilder.send(
        { type: "error", userMessage: MESSAGES.errors.rateLimited },
        message
      );
      return;
    }

    this.acknowledgeAsync(message.ref);

    try {
      const result = await this.commandExecutor.execute(message);

      if (!result) {
        this.clearAckAsync(message.ref);
        return;
      }

      await this.responseBuilder.send(result, message);
      this.clearAckAsync(message.ref);

      const durationMs = Date.now() - startTime;
      log("info", "Message processed", {
        messageId: message.ref.id,
        userId: message.senderPhone,
        success: result.type !== "error",
        durationMs,
      });
    } catch (error) {
      await this.errorHandler.handleError(error, message);
      this.markErrorAsync(message.ref);
    }
  }

  private acknowledgeAsync(ref: MessageRef): void {
    this.acknowledgment.acknowledge(ref).catch((error) => {
      log("warn", "Async acknowledgment failed", { messageId: ref.id, error });
    });
  }

  private clearAckAsync(ref: MessageRef): void {
    this.acknowledgment.clear(ref).catch((error) => {
      log("warn", "Async clear ack failed", { messageId: ref.id, error });
    });
  }

  private markErrorAsync(ref: MessageRef): void {
    this.acknowledgment.markError(ref).catch((error) => {
      log("warn", "Async mark error failed", { messageId: ref.id, error });
    });
  }
}
