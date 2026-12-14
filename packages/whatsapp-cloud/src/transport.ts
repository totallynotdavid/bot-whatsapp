import type {
  ChatRef,
  DownloadedMedia,
  Inbound,
  Logger,
  MediaRef,
  MessageRef,
  Outgoing,
  OutgoingKind,
  Reactions,
  SendOutcome,
  Transport,
} from "@bot-whatsapp/transport";
import { Graph, GraphError, type GraphOptions } from "./graph";
import { directChat, parseWebhook } from "./inbound";
import { toMessage } from "./outbound";
import { createWebhook } from "./webhook";

export interface CloudTransportOptions {
  readonly channel: string;
  readonly accessToken: string;
  readonly phoneNumberId: string;
  // The Meta app secret, which signs every webhook delivery.
  readonly appSecret: string;
  // The token typed into Meta's webhook settings.
  readonly verifyToken: string;
  readonly logger: Logger;
  readonly graphVersion?: string;
  readonly graphUrl?: string;
  readonly fetch?: GraphOptions["fetch"];
}

export class CloudTransport implements Transport {
  readonly channel: string;
  readonly accepts: ReadonlySet<OutgoingKind> = new Set<OutgoingKind>([
    "text",
    "image",
    "document",
    "video",
    "audio",
    "sticker",
    "buttons",
    "template",
  ]);
  readonly replyWindowHours = 24;
  readonly webhook: (request: Request) => Promise<Response>;

  private readonly graph: Graph;
  private sink?: (event: Inbound) => Promise<void>;
  private readonly inFlight = new Set<Promise<boolean>>();

  constructor(private readonly options: CloudTransportOptions) {
    // An empty secret would accept any signature made with an empty key.
    for (const key of ["appSecret", "verifyToken", "accessToken"] as const) {
      if (!options[key]) throw new Error(`${key} is empty`);
    }
    this.channel = options.channel;
    this.graph = new Graph({
      accessToken: options.accessToken,
      phoneNumberId: options.phoneNumberId,
      version: options.graphVersion ?? "v26.0",
      baseUrl: options.graphUrl ?? "https://graph.facebook.com",
      fetch: options.fetch ?? fetch,
    });
    this.webhook = createWebhook({
      appSecret: options.appSecret,
      verifyToken: options.verifyToken,
      take: (body) => this.take(body),
    });
  }

  async start(sink: (event: Inbound) => Promise<void>): Promise<void> {
    await this.graph.verify();
    this.sink = sink;
  }

  async stopReceiving(): Promise<void> {
    this.sink = undefined;
    await Promise.allSettled(this.inFlight);
  }

  async stop(): Promise<void> {
    await this.stopReceiving();
  }

  async send(
    chat: ChatRef,
    content: Outgoing,
    replyTo?: MessageRef
  ): Promise<SendOutcome> {
    if (chat.channel !== this.channel) {
      return { kind: "permanent", reason: "the chat is on another channel" };
    }
    try {
      const id = await this.graph.send({
        recipient_type: "individual",
        to: chat.id,
        context: replyTo && { message_id: replyTo.id },
        ...(await toMessage(this.graph, content)),
      });
      return { kind: "sent", ref: { chat, id } };
    } catch (error) {
      // Anything else failed before a request left, such as an unreadable file.
      return error instanceof GraphError
        ? error.failure
        : {
            kind: "permanent",
            reason: error instanceof Error ? error.message : String(error),
          };
    }
  }

  async download(
    media: MediaRef,
    signal?: AbortSignal
  ): Promise<DownloadedMedia> {
    if (!media.token) throw new Error("The media ref has no content");
    const data = await this.graph.download(media.token, signal);
    return { data, mimeType: media.mimeType };
  }

  parseChat(input: string): ChatRef | null {
    const phone = input.replace(/[\s+()-]/g, "");
    return /^\d{7,15}$/.test(phone) ? directChat(this.channel, phone) : null;
  }

  readonly reactions: Reactions = {
    react: async (ref, emoji) => {
      await this.graph.send({
        recipient_type: "individual",
        to: ref.chat.id,
        type: "reaction",
        reaction: { message_id: ref.id, emoji },
      });
    },
  };

  private async take(body: unknown): Promise<boolean> {
    const { sink } = this;
    if (!sink) return false;
    const run = this.dispatch(body, sink);
    this.inFlight.add(run);
    try {
      return await run;
    } finally {
      this.inFlight.delete(run);
    }
  }

  private async dispatch(
    body: unknown,
    sink: (event: Inbound) => Promise<void>
  ): Promise<boolean> {
    const { channel, phoneNumberId, logger } = this.options;
    const { events, notes } = parseWebhook(body, channel, phoneNumberId);
    for (const note of notes) {
      logger("warn", note, { event: "whatsapp_cloud_webhook" });
    }
    try {
      for (const event of events) await sink(event);
    } catch (error) {
      logger("error", "WhatsApp event processing failed", {
        event: "whatsapp_event_processing_failed",
        error: error instanceof Error ? error.message : String(error),
      });
      throw error;
    }
    return true;
  }
}
