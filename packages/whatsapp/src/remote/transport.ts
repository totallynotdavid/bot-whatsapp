// The transport contract over a gateway. It holds no session and no socket, so
// it runs anywhere with fetch, such as a Cloudflare Worker.

import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import {
  isSigned,
  requireSecret,
  type CallResult,
  type EventEnvelope,
  type GatewayStatus,
  type SendCall,
} from "../gateway/wire";
import { readBody } from "../http";
import { encodeJson, decodeJson } from "../transport/json";
import type {
  ChatRef,
  Contacts,
  DownloadedMedia,
  GroupAdmin,
  GroupManagement,
  Inbound,
  Logger,
  MediaRef,
  MessageEdits,
  MessageRef,
  Outgoing,
  Presence,
  Reactions,
  SendOptions,
  SendOutcome,
  Transport,
  UserRef,
} from "../transport";
import { parseChat, WEB_ACCEPTS } from "../transport/whatsapp-web";

const MAX_EVENT_BYTES = 5 * 1024 * 1024;
// The statuses that say the request itself is wrong, so a repeat fails too.
const REFUSED: ReadonlySet<number> = new Set([400, 413]);

export interface RemoteTransportOptions {
  // Where the gateway answers, such as a private tunnel's address.
  readonly url: string;
  readonly apiToken: string;
  readonly eventSecret: string;
  readonly channel?: string;
  // The gateway is a host serving many sessions, and this client's channel
  // names its session.
  readonly hosted?: boolean;
  readonly logger: Logger;
  readonly fetch?: (url: string, init: RequestInit) => Promise<Response>;
}

export function createRemoteTransport(
  options: RemoteTransportOptions
): RemoteTransport {
  return new RemoteTransport(options);
}

export class RemoteTransport implements Transport {
  readonly channel: string;
  readonly accepts = WEB_ACCEPTS;

  private sink?: (event: Inbound) => Promise<void>;
  private readonly inFlight = new Set<Promise<void>>();
  private self: UserRef | null = null;

  constructor(private readonly options: RemoteTransportOptions) {
    requireSecret("apiToken", options.apiToken);
    requireSecret("eventSecret", options.eventSecret);
    this.channel = options.channel ?? "whatsapp";
  }

  // A gateway that is down does not stop the client: sends fail and are
  // retried, and events arrive when it is back. A wrong token or channel does,
  // because no retry mends it.
  async start(sink: (event: Inbound) => Promise<void>): Promise<void> {
    let status: GatewayStatus | undefined;
    try {
      status = await this.status();
    } catch (error) {
      if (error instanceof RefusedError) throw error;
      this.options.logger("warn", "The gateway did not answer", {
        event: "gateway_unreachable",
        error: error instanceof Error ? error.message : String(error),
      });
    }
    if (status && status.channel !== this.channel) {
      throw new Error(`The gateway serves the channel ${status.channel}`);
    }
    this.sink = sink;
  }

  async stopReceiving(): Promise<void> {
    this.sink = undefined;
    await Promise.allSettled(this.inFlight);
  }

  async stop(): Promise<void> {
    await this.stopReceiving();
  }

  async status(): Promise<GatewayStatus> {
    const response = await this.request("/v1/status");
    if (response.status === 401) {
      throw new RefusedError("The gateway refused the token");
    }
    if (!response.ok)
      throw new Error(`The gateway answered ${response.status}`);
    const status = decodeJson<GatewayStatus>(await response.text());
    this.self = status.self;
    return status;
  }

  // Serve this on the gateway's events URL. It answers 200 only once the sink
  // has taken the event, so the gateway delivers again after a failure.
  readonly webhook = async (request: Request): Promise<Response> => {
    const respond = (text: string, status: number) =>
      new Response(text, { status });
    if (request.method !== "POST") return respond("method not allowed", 405);

    const raw = await readBody(request, MAX_EVENT_BYTES);
    if (!raw) return respond("payload too large", 413);
    const body = raw.toString("utf8");
    if (!isSigned(this.options.eventSecret, request.headers, body)) {
      return respond("bad signature", 401);
    }
    const { sink } = this;
    if (!sink) return respond("not receiving", 503);

    const { event, channel } = decodeJson<EventEnvelope>(body);
    if (channel !== this.channel) return respond("wrong channel", 400);
    // The account may have been linked after start() asked. Failing this event
    // makes the gateway deliver it again, so self is never left unknown.
    if (event.kind === "session" && event.state === "open") {
      try {
        await this.status();
      } catch {
        return respond("status unavailable", 500);
      }
    }
    const run = sink(event);
    this.inFlight.add(run);
    try {
      await run;
      return respond("ok", 200);
    } catch (error) {
      this.options.logger("error", "WhatsApp event processing failed", {
        event: "whatsapp_event_processing_failed",
        kind: event.kind,
        error: error instanceof Error ? error.message : String(error),
      });
      return respond("processing failed", 500);
    } finally {
      this.inFlight.delete(run);
    }
  };

  // With the caller's key a repeat cannot send twice, so a gateway that did not
  // answer is a transient failure. Without one the message may have left.
  async send(
    chat: ChatRef,
    content: Outgoing,
    replyTo?: MessageRef,
    options?: SendOptions
  ): Promise<SendOutcome> {
    if (chat.channel !== this.channel) {
      return { kind: "permanent", reason: "the chat is on another channel" };
    }
    if (!this.accepts.has(content.kind)) {
      return { kind: "permanent", reason: `cannot send ${content.kind}` };
    }
    let call: SendCall;
    try {
      call = {
        key: options?.key ?? randomUUID(),
        chat,
        content: await withBytes(content),
        replyTo,
      };
    } catch {
      return { kind: "permanent", reason: "cannot read the file" };
    }

    const unknown = (reason: string): SendOutcome => ({
      kind: options?.key ? "transient" : "ambiguous",
      reason,
    });
    try {
      const response = await this.request("/v1/send", call);
      if (response.ok) return decodeJson<SendOutcome>(await response.text());
      const reason = `the gateway answered ${response.status}`;
      // A refused token means nothing was sent, and a fixed one will work.
      if (response.status === 401) return { kind: "transient", reason };
      return REFUSED.has(response.status)
        ? { kind: "permanent", reason }
        : unknown(reason);
    } catch (error) {
      return unknown(error instanceof Error ? error.message : String(error));
    }
  }

  async download(
    media: MediaRef,
    signal?: AbortSignal
  ): Promise<DownloadedMedia> {
    const response = await this.request("/v1/download", { media }, signal);
    if (!response.ok) {
      throw new Error(`Could not download: ${await response.text()}`);
    }
    return {
      data: Buffer.from(await response.arrayBuffer()),
      mimeType: media.mimeType,
    };
  }

  parseChat(input: string): ChatRef | null {
    return parseChat(this.channel, input);
  }

  readonly reactions: Reactions = {
    react: (ref, emoji) => this.call("reactions.react", ref, emoji),
  };

  readonly presence: Presence = {
    compose: (chat, on) => this.call("presence.compose", chat, on),
    watch: (chat) => this.call("presence.watch", chat),
  };

  readonly groups: GroupAdmin = {
    isAdmin: (chat, user) => this.call("groups.isAdmin", chat, user),
    members: (chat) => this.call("groups.members", chat),
    remove: (chat, user) => this.call("groups.remove", chat, user),
    self: () => this.self,
  };

  readonly groupManagement: GroupManagement = {
    list: () => this.call("groupManagement.list"),
    create: (name, members) =>
      this.call("groupManagement.create", name, members),
    rename: (chat, name) => this.call("groupManagement.rename", chat, name),
    describe: (chat, description) =>
      this.call("groupManagement.describe", chat, description),
    setPicture: (chat, image) =>
      this.call("groupManagement.setPicture", chat, image),
    configure: (chat, settings) =>
      this.call("groupManagement.configure", chat, settings),
    inviteLink: (chat, options) =>
      this.call("groupManagement.inviteLink", chat, options),
    updateMembers: (chat, users, action) =>
      this.call("groupManagement.updateMembers", chat, users, action),
    leave: (chat) => this.call("groupManagement.leave", chat),
  };

  readonly edits: MessageEdits = {
    revoke: (ref) => this.call("edits.revoke", ref),
  };

  readonly contacts: Contacts = {
    phoneOf: (user, chat) => this.call("contacts.phoneOf", user, chat),
    pictureUrl: (user) => this.call("contacts.pictureUrl", user),
  };

  private async call<T>(method: string, ...args: unknown[]): Promise<T> {
    const response = await this.request("/v1/call", { method, args });
    if (!response.ok)
      throw new Error(`The gateway answered ${response.status}`);
    const result = decodeJson<CallResult>(await response.text());
    if (!result.ok) throw new Error(result.error);
    return result.value as T;
  }

  private request(
    path: string,
    body?: unknown,
    signal?: AbortSignal
  ): Promise<Response> {
    const send = this.options.fetch ?? ((url, init) => fetch(url, init));
    const route = this.options.hosted
      ? path.replace("/v1/", `/v1/sessions/${this.channel}/`)
      : path;
    return send(new URL(route, this.options.url).href, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        authorization: `Bearer ${this.options.apiToken}`,
        "content-type": "application/json",
      },
      body: body === undefined ? undefined : encodeJson(body),
      signal,
    });
  }
}

class RefusedError extends Error {}

// A path names a file on this machine, which the gateway cannot open.
async function withBytes(content: Outgoing): Promise<Outgoing> {
  if (!("file" in content) || typeof content.file.source !== "string") {
    return content;
  }
  const { source, name } = content.file;
  return {
    ...content,
    file: {
      ...content.file,
      source: await readFile(source),
      name: name ?? basename(source),
    },
  };
}
