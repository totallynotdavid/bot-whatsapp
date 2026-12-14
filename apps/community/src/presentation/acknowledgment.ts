import type { MessageRef, Reactions } from "@bot-whatsapp/transport";
import { TIMEOUTS } from "../config/constants";
import { log } from "../lib/logging/logger";

const ACK_EMOJI = "⏳";
const CLEAR_EMOJI = "";
const ERROR_EMOJI = "❌";

// Does nothing on a transport without reactions.
export class Acknowledgment {
  constructor(private readonly reactions: Reactions | undefined) {}

  async acknowledge(ref: MessageRef): Promise<void> {
    const startTime = Date.now();
    await this.react(ref, ACK_EMOJI, "Failed to acknowledge message");

    const durationMs = Date.now() - startTime;
    if (durationMs > TIMEOUTS.COMMAND_ACK_MS) {
      log("warn", "Acknowledgment exceeded target latency", {
        messageId: ref.id,
        durationMs,
        targetMs: TIMEOUTS.COMMAND_ACK_MS,
      });
    }
  }

  async clear(ref: MessageRef): Promise<void> {
    await this.react(ref, CLEAR_EMOJI, "Failed to clear acknowledgment");
  }

  async markError(ref: MessageRef): Promise<void> {
    await this.react(ref, ERROR_EMOJI, "Failed to mark error");
  }

  private async react(
    ref: MessageRef,
    emoji: string,
    failure: string
  ): Promise<void> {
    try {
      await this.reactions?.react(ref, emoji);
    } catch (error) {
      log("warn", failure, {
        messageId: ref.id,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
}
