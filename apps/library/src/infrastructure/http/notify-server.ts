import { timingSafeEqual } from "node:crypto";
import type { Delivery, SendRequest } from "@risinghq/whatsapp";
import type { Transport } from "@risinghq/whatsapp/transport";
import type { Logger } from "@risinghq/whatsapp/logger";

export interface NotifySender {
  readonly parseChat: Transport["parseChat"];
  send(request: SendRequest): Promise<Delivery>;
}

const NOTIFY_PATH = "/send-message";

// How long a caller waits before it is told the send is queued.
export const NOTIFY_WAIT_MS = 15_000;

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

export function within(
  delivery: Promise<Delivery>,
  ms: number
): Promise<Delivery> {
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<Delivery>((resolve) => {
    timer = setTimeout(resolve, ms, { kind: "queued" });
  });
  return Promise.race([delivery, late]).finally(() => clearTimeout(timer));
}

// POST /send-message {"text": "...", "recipientNumber": "..."} sends a text
// to a phone number or a chat id of the backend, or to the owner when no
// recipient is given. 202 means the send is queued and still to go out.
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
      const delivery = await within(
        sender.send({ chat, content: { kind: "text", text } }),
        NOTIFY_WAIT_MS
      );
      if (delivery.kind === "sent") return reply(200, { status: "sent" });
      if (delivery.kind === "queued") return reply(202, { status: "queued" });
      throw new Error(`Send ${delivery.kind}: ${delivery.reason}`);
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
