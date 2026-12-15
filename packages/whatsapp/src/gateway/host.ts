// A host serves many gateways from one process and one address. It knows
// sessions by channel and nothing about who owns them.

import { sameText } from "../http";
import { encodeJson } from "../transport/json";
import type { Logger } from "../transport";
import type { Gateway } from "./index";
import { requireSecret, type GatewayStatus } from "./wire";

const CHANNEL = /^[a-z0-9][a-z0-9-]{0,39}$/;
const SESSION_PATH = /^\/v1\/sessions\/([^/]+)(\/.*)?$/;

export interface HostOptions {
  readonly apiToken: string;
  readonly logger: Logger;
  // Builds one session's gateway over its own data. It does not start it.
  readonly open: (channel: string) => Promise<Gateway>;
  // The channels whose data is already on disk.
  readonly known: () => readonly string[];
  // Deletes a stopped session's data.
  readonly forget: (channel: string) => Promise<void>;
}

export interface GatewayHost {
  start(): Promise<void>;
  stop(): Promise<void>;
  readonly fetch: (request: Request) => Promise<Response>;
  // Resolves once every session has tried to deliver what is due.
  flush(): Promise<void>;
}

export function createGatewayHost(options: HostOptions): GatewayHost {
  const { apiToken, logger } = options;
  requireSecret("apiToken", apiToken);
  const sessions = new Map<string, Promise<Gateway>>();

  const json = (value: unknown, code = 200) =>
    new Response(encodeJson(value), {
      status: code,
      headers: { "content-type": "application/json" },
    });

  // Concurrent calls for one channel share one session. A session that is not
  // linked yet starts only once its owner scans the code, which can take
  // minutes, so the caller gets the gateway at once and reads its state from
  // status(). A start that fails drops the session; its data stays on disk.
  const open = (channel: string): Promise<Gateway> => {
    let session = sessions.get(channel);
    if (!session) {
      session = options.open(channel).then((gateway) => {
        gateway.start().catch((error) => {
          if (sessions.get(channel) === session) sessions.delete(channel);
          logger("error", "A session did not start", {
            event: "gateway_session_failed",
            channel,
            error: errorText(error),
          });
        });
        return gateway;
      });
      sessions.set(channel, session);
      session.catch(() => sessions.delete(channel));
    }
    return session;
  };

  const statuses = async (): Promise<GatewayStatus[]> => {
    const settled = await Promise.allSettled([...sessions.values()]);
    return settled.flatMap((entry) =>
      entry.status === "fulfilled" ? [entry.value.status()] : []
    );
  };

  const create = async (request: Request): Promise<Response> => {
    const body = (await request.json().catch(() => null)) as {
      channel?: unknown;
    } | null;
    const channel = body?.channel;
    if (typeof channel !== "string" || !CHANNEL.test(channel)) {
      return json({ error: "channel is 1 to 40 of a-z, 0-9 and -" }, 400);
    }
    const existed = sessions.has(channel);
    try {
      const gateway = await open(channel);
      return json(gateway.status(), existed ? 200 : 201);
    } catch (error) {
      return json({ error: errorText(error) }, 500);
    }
  };

  const remove = async (channel: string): Promise<Response> => {
    const session = sessions.get(channel);
    if (!session && !options.known().includes(channel)) {
      return new Response("not found", { status: 404 });
    }
    sessions.delete(channel);
    try {
      await (await session)?.stop();
      await options.forget(channel);
    } catch (error) {
      return json({ error: errorText(error) }, 500);
    }
    return new Response(null, { status: 204 });
  };

  const forward = async (
    request: Request,
    channel: string,
    rest: string
  ): Promise<Response> => {
    const session = sessions.get(channel);
    if (!session) return new Response("not found", { status: 404 });
    let gateway: Gateway;
    try {
      gateway = await session;
    } catch {
      return new Response("not found", { status: 404 });
    }
    const target = new URL(request.url);
    target.pathname = `/v1${rest}`;
    return gateway.fetch(new Request(target.href, request));
  };

  const handle = async (request: Request): Promise<Response> => {
    const { pathname } = new URL(request.url);
    if (request.method === "GET" && pathname === "/healthz") {
      return json({ sessions: sessions.size });
    }
    if (
      !sameText(
        request.headers.get("authorization") ?? "",
        `Bearer ${apiToken}`
      )
    ) {
      return new Response("unauthorized", { status: 401 });
    }
    if (pathname === "/v1/sessions") {
      if (request.method === "GET") return json(await statuses());
      if (request.method === "POST") return create(request);
      return new Response("not found", { status: 404 });
    }
    const match = SESSION_PATH.exec(pathname);
    if (!match) return new Response("not found", { status: 404 });
    const [, channel = "", rest] = match;
    if (!rest) {
      return request.method === "DELETE"
        ? remove(channel)
        : new Response("not found", { status: 404 });
    }
    return forward(request, channel, rest);
  };

  return {
    fetch: handle,

    // One session that will not open does not keep the others down.
    async start() {
      await Promise.all(
        options.known().map((channel) =>
          open(channel).catch((error) =>
            logger("error", "A session did not start", {
              event: "gateway_session_failed",
              channel,
              error: errorText(error),
            })
          )
        )
      );
    },

    stop: () => eachOpen((gateway) => gateway.stop()),
    flush: () => eachOpen((gateway) => gateway.flush()),
  };

  async function eachOpen(run: (gateway: Gateway) => Promise<void>) {
    const settled = await Promise.allSettled([...sessions.values()]);
    await Promise.all(
      settled.map((entry) =>
        entry.status === "fulfilled" ? run(entry.value) : undefined
      )
    );
  }
}

const errorText = (error: unknown) =>
  error instanceof Error ? error.message : String(error);
