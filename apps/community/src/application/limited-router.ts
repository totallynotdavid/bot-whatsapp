import type { Router } from "@bot-whatsapp/core";
import type { RateLimiter } from "@bot-whatsapp/whatsapp/runtime";

// Every routed message costs a model call, also one that runs no command.
export function limitRouter(router: Router, limiter: RateLimiter): Router {
  return async (message, tools) =>
    limiter.allow(message.sender.id) ? router(message, tools) : null;
}
