// A gateway holds one linked account and nothing about the business. It hands
// what arrives to an events URL and does what an authenticated client asks.

import { z } from "zod";
import { readBody, sameText } from "../http";
import type { DatabaseSync } from "../sqlite";
import { encodeJson, decodeJson } from "../transport/json";
import type { Logger, MediaRef, Transport } from "../transport";
import { Sends } from "./sends";
import { Spool, type Post } from "./spool";
import {
  METHODS,
  requireSecret,
  type CallResult,
  type GatewayStatus,
  type MethodCall,
  type SendCall,
} from "./wire";

export * from "./wire";
export * from "./host";
export * from "./auth-backup";
export type { Post } from "./spool";

// A document may be 100 MB, which is a third larger as base64.
const MAX_REQUEST_BYTES = 140 * 1024 * 1024;

const chat = z.looseObject({
  channel: z.string(),
  id: z.string(),
  kind: z.enum(["direct", "group"]),
});
const sendCall = z.looseObject({
  key: z.string().min(1),
  chat,
  content: z.looseObject({ kind: z.string() }),
  replyTo: z.looseObject({ chat, id: z.string() }).optional(),
});
const methodCall = z.object({
  method: z.string(),
  args: z.array(z.unknown()),
});
const downloadCall = z.looseObject({
  media: z.looseObject({ mimeType: z.string(), token: z.string().optional() }),
});

export interface GatewayOptions {
  readonly transport: Transport;
  readonly db: DatabaseSync;
  // Signs the client's requests and the gateway's events. Each at least 32
  // characters.
  readonly apiToken: string;
  readonly eventSecret: string;
  readonly eventsUrl: string;
  readonly logger: Logger;
  // Reads the pairing code the transport last asked to show.
  readonly qr?: () => string | null;
  // The account was unlinked or the transport gave up. Only a new process can
  // link it again.
  readonly onSessionEnded?: () => void;
  readonly post?: Post;
}

export interface Gateway {
  start(): Promise<void>;
  stop(): Promise<void>;
  // The HTTP API, to be served on a private address.
  readonly fetch: (request: Request) => Promise<Response>;
  status(): GatewayStatus;
  // Resolves once every due event has had a delivery attempt.
  flush(): Promise<void>;
}

export function createGateway(options: GatewayOptions): Gateway {
  const { transport, db, logger, apiToken } = options;
  requireSecret("apiToken", apiToken);
  requireSecret("eventSecret", options.eventSecret);

  const spool = new Spool({
    db,
    channel: transport.channel,
    url: options.eventsUrl,
    secret: options.eventSecret,
    log: logger,
    post: options.post ?? ((url, init) => fetch(url, init)),
  });
  const sends = new Sends(db, transport);
  let session: GatewayStatus["session"] = "starting";

  const status = (): GatewayStatus => ({
    channel: transport.channel,
    session,
    qr: session === "open" ? null : (options.qr?.() ?? null),
    self: transport.groups?.self() ?? null,
    ...spool.counts(),
  });

  const call = async ({ method, args }: MethodCall): Promise<CallResult> => {
    const [capability, name] = method.split(".") as [string, string];
    const known: readonly string[] | undefined = Object.hasOwn(
      METHODS,
      capability
    )
      ? METHODS[capability as keyof typeof METHODS]
      : undefined;
    const target = known?.includes(name)
      ? (transport[capability as keyof typeof METHODS] as
          | Record<string, (...input: unknown[]) => Promise<unknown>>
          | undefined)
      : undefined;
    if (!target?.[name]) {
      return { ok: false, error: `The gateway cannot ${method}` };
    }
    try {
      return { ok: true, value: await target[name](...args) };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  };

  const json = (value: unknown, code = 200) =>
    new Response(encodeJson(value), {
      status: code,
      headers: { "content-type": "application/json" },
    });

  const handle = async (request: Request): Promise<Response> => {
    const { pathname } = new URL(request.url);
    // Open so a container's health check needs no secret. It says nothing an
    // outsider could use.
    if (request.method === "GET" && pathname === "/healthz") {
      const { session: state, pending, dead } = status();
      const up = state === "open" || state === "reconnecting";
      return json({ session: state, pending, dead }, up ? 200 : 503);
    }
    const token = request.headers.get("authorization") ?? "";
    if (!sameText(token, `Bearer ${apiToken}`)) {
      return new Response("unauthorized", { status: 401 });
    }
    if (request.method === "GET" && pathname === "/v1/status") {
      return json(status());
    }
    if (request.method !== "POST") {
      return new Response("not found", { status: 404 });
    }
    if (pathname === "/v1/events/retry") {
      return json({ revived: spool.revive() });
    }

    const raw = await readBody(request, MAX_REQUEST_BYTES);
    if (!raw) return new Response("payload too large", { status: 413 });
    let body: unknown;
    try {
      body = decodeJson(raw.toString("utf8"));
    } catch {
      return new Response("bad JSON", { status: 400 });
    }

    // The schemas check the shape a mistake would break. The client is this
    // package, so the rest is taken as typed.
    if (pathname === "/v1/send" && sendCall.safeParse(body).success) {
      return json(await sends.send(body as SendCall));
    }
    if (pathname === "/v1/call" && methodCall.safeParse(body).success) {
      return json(await call(body as MethodCall));
    }
    if (pathname === "/v1/download" && downloadCall.safeParse(body).success) {
      try {
        const file = await transport.download(
          (body as { media: MediaRef }).media,
          request.signal
        );
        return new Response(new Uint8Array(file.data), {
          headers: { "content-type": file.mimeType },
        });
      } catch (error) {
        return new Response(
          error instanceof Error ? error.message : String(error),
          { status: 502 }
        );
      }
    }
    return new Response("bad request", { status: 400 });
  };

  return {
    fetch: handle,
    status,

    async start() {
      // What a previous run could not deliver goes first.
      void spool.deliver();
      await transport.start(async (event) => {
        if (event.kind === "typing") return spool.notify(event);
        spool.add(event);
        if (event.kind !== "session") return;
        session = event.state;
        if (session === "ended") options.onSessionEnded?.();
      });
      if (session === "starting") session = "open";
    },

    async stop() {
      await transport.stopReceiving();
      await sends.idle();
      await spool.close();
      await transport.stop();
    },

    flush: () => spool.deliver(),
  };
}
