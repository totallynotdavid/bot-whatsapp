import { timingSafeEqual } from "node:crypto";
import type { Logger, MessageSender } from "@bot-whatsapp/whatsapp";

export type NotifySender = Pick<MessageSender, "toChatId" | "sendText">;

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

const PHONE_NUMBER = /^\d{10,15}$/;
const USER_JID = /^(\d{10,15})@(?:s\.whatsapp\.net|c\.us)$/;
const GROUP_JID = /^\d+(?:-\d+)?@g\.us$/;

function resolveChatId(
  recipient: string,
  toChatId: NotifySender["toChatId"]
): string | null {
  if (GROUP_JID.test(recipient)) {
    return recipient;
  }
  const phone = PHONE_NUMBER.test(recipient)
    ? recipient
    : USER_JID.exec(recipient)?.[1];
  return phone ? toChatId(phone) : null;
}

// POST /send-message {"text": "...", "recipientNumber": "..."} sends a text
// to a phone number, a user JID or a group JID, or to the owner when no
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

    const chatId =
      typeof recipientNumber === "string"
        ? resolveChatId(recipientNumber, (phone) => sender.toChatId(phone))
        : null;
    if (typeof text !== "string" || text.length === 0 || chatId === null) {
      return reply(400, { status: "invalid request" });
    }

    try {
      await sender.sendText(chatId, text);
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
