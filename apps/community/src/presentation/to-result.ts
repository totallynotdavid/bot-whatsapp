import { text, type Reply, type Result } from "@risinghq/whatsapp";
import type { MessageRef } from "@risinghq/whatsapp/transport";
import type { CommandResult } from "../domain/command";

// Every reply quotes the command it answers.
export function toResult(result: CommandResult, replyTo: MessageRef): Result {
  const quoted = (body: string): Reply => ({ ...text(body), replyTo });

  switch (result.type) {
    case "text":
      return { replies: [quoted(result.content)] };
    case "media": {
      const media: Reply = {
        content: result.content,
        replyTo,
        cleanup: result.cleanupPath,
      };
      return {
        replies: result.followUpText
          ? [media, quoted(result.followUpText)]
          : [media],
      };
    }
    case "queued":
      return { replies: [quoted(result.queueMessage)] };
    case "error":
      return { replies: [quoted(`❌ ${result.userMessage}`)] };
    case "none":
      return {};
  }
}
