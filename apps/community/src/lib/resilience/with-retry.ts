import type { Transport } from "@bot-whatsapp/transport";
import type { Messaging } from "../../application/ports/messaging";
import { LIMITS } from "../../config/constants";
import { log } from "../logging/logger";

// Only a "transient" send is repeated: the backend says it did not go out. An
// "ambiguous" one may have, so repeating it could post twice.
export function withRetry(transport: Transport): Messaging {
  return {
    send: async (chat, content, replyTo) => {
      let outcome = await transport.send(chat, content, replyTo);
      for (
        let attempt = 1;
        outcome.kind === "transient" && attempt < LIMITS.RETRY_MAX_ATTEMPTS;
        attempt++
      ) {
        const delayMs = Math.min(
          LIMITS.RETRY_INITIAL_DELAY_MS * 2 ** (attempt - 1),
          LIMITS.RETRY_MAX_DELAY_MS
        );
        log("warn", "Send failed, will retry", {
          contentKind: content.kind,
          attempt,
          delayMs,
          error: outcome.reason,
        });
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        outcome = await transport.send(chat, content, replyTo);
      }
      return outcome;
    },
    download: transport.download.bind(transport),
    parseChat: transport.parseChat.bind(transport),
    reactions: transport.reactions,
    groups: transport.groups,
    contacts: transport.contacts,
  };
}
