import { timingSafeEqual } from "node:crypto";
import type { Logger } from "@bot-whatsapp/whatsapp";
import type { Messaging } from "../../application/ports/messaging";
import { sendText } from "../../application/send";

export type NotifySender = Pick<Messaging, "send" | "parseChat">;

const NOTIFY_PATH = "/send-message";

function reply(status: number, body: Record<string, string>): Response {
  return Response.json(body, { status });
}

function tokenMatches(header: string | null, expected: string): boolean {
  if (!header || !header.startsWith("Bearer ")) return false;
  const provided = Buffer.from(header.slice(7));
  const target = Buffer.from(expected);
  if (provided.length !== target.length) return false;
  return timingSafeEqual(provided, target);
}

// Callers of this endpoint may still write the "<phone>@c.us" form.
const LEGACY_SUFFIX = /@c\.us$/;

// POST /send-message {"text": "...", "recipientNumber": "..."} sends a text
// to a phone number or a chat id of the backend, or to the owner when no
// recipient is given.
export function createNotifyHandler(
  sender: NotifySender,
  ownerPhone: string,
  log: Logger,
  notifyToken?: string
): (request: Request) => Promise<Response> {
  return async (request) => {
    if (new URL(request.url).pathname !== NOTIFY_PATH) {
      return reply(404, { status: "not found" });
    }
    if (request.method !== "POST") {
      return reply(405, { status: "method not allowed" });
    }
    if (
      notifyToken &&
      !tokenMatches(request.headers.get("authorization"), notifyToken)
    ) {
      return reply(401, { status: "unauthorized" });
    }

    const body: unknown = await request.json().catch(() => null);
    const { text, recipientNumber = ownerPhone } =
      typeof body === "object" && body !== null
        ? (body as Record<string, unknown>)
        : {};

    const chat =
      typeof recipientNumber === "string"
        ? sender.parseChat(recipientNumber.replace(LEGACY_SUFFIX, ""))
        : null;
    if (typeof text !== "string" || text.length === 0 || chat === null) {
      return reply(400, { status: "invalid request" });
    }

    try {
      await sendText(sender, chat, text);
      return reply(200, { status: "sent" });
    } catch (error) {
      log("error", "Could not send the requested message", {
        error: error instanceof Error ? error.message : String(error),
      });
      return reply(500, { status: "error" });
    }
  };
}

export interface NotifyServer {
  // Returns the port it listens on, which differs from the requested one when
  // that is 0.
  start(): number;
  stop(): Promise<void>;
}

export function createNotifyServer(
  handler: (request: Request) => Promise<Response>,
  host: string,
  port: number
): NotifyServer {
  let server: Bun.Server<undefined> | undefined;

  return {
    start() {
      server = Bun.serve({ hostname: host, port, fetch: handler });
      return server.port ?? port;
    },
    async stop() {
      // Forced: a graceful stop leaves keep-alive connections answering, and
      // the transport they send through is about to disconnect.
      await server?.stop(true);
      server = undefined;
    },
  };
}
