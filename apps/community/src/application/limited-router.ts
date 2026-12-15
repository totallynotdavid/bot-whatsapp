import type { Router } from "@risinghq/whatsapp";
import type { RateLimiter } from "@risinghq/whatsapp/runtime";

// Every routed message costs a model call, also one that runs no command.
export function limitRouter(router: Router, limiter: RateLimiter): Router {
  return async (message, tools) =>
    limiter.allow(message.sender.id) ? router(message, tools) : null;
}
