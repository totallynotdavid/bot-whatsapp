// The four Graph API calls the transport makes.

export interface GraphOptions {
  readonly accessToken: string;
  readonly phoneNumberId: string;
  readonly version: string;
  readonly baseUrl: string;
  readonly fetch: (url: string, init: RequestInit) => Promise<Response>;
}

export interface GraphFailure {
  // "ambiguous": Graph may have acted on the request.
  readonly kind: "transient" | "permanent" | "ambiguous";
  readonly reason: string;
}

export class GraphError extends Error {
  constructor(readonly failure: GraphFailure) {
    super(failure.reason);
  }
}

const REQUEST_TIMEOUT_MS = 10_000;
const MEDIA_TIMEOUT_MS = 60_000;
const TRANSIENT_STATUS = new Set([408, 409, 425, 429]);
// Throughput and per-recipient rate limits, which Graph reports as HTTP 400.
const TRANSIENT_CODES = new Set([130429, 131056]);

export class Graph {
  private readonly root: string;

  constructor(private readonly options: GraphOptions) {
    this.root = `${options.baseUrl.replace(/\/$/, "")}/${options.version}`;
  }

  // Rejects unless the token can use the phone number.
  async verify(): Promise<void> {
    await this.json(this.phonePath());
  }

  // Returns the id of the sent message.
  async send(message: Record<string, unknown>): Promise<string> {
    const body = await this.json(`${this.phonePath()}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", ...message }),
    });
    const id = (body as { messages?: { id?: unknown }[] }).messages?.[0]?.id;
    if (typeof id !== "string" || !id) {
      throw new GraphError({
        kind: "ambiguous",
        reason: "Graph returned no message id",
      });
    }
    return id;
  }

  // Returns the media id to send the file with.
  async upload(
    data: Buffer,
    mimeType: string,
    fileName: string
  ): Promise<string> {
    const form = new FormData();
    form.set("messaging_product", "whatsapp");
    form.set("type", mimeType);
    form.set(
      "file",
      new Blob([new Uint8Array(data)], { type: mimeType }),
      fileName
    );
    try {
      const body = await this.json(
        `${this.phonePath()}/media`,
        { method: "POST", body: form },
        MEDIA_TIMEOUT_MS
      );
      const { id } = body as { id?: unknown };
      if (typeof id === "string" && id) return id;
      throw new GraphError({
        kind: "transient",
        reason: "Graph returned no media id",
      });
    } catch (error) {
      // No message exists yet, so trying again cannot send one twice.
      if (error instanceof GraphError && error.failure.kind === "ambiguous") {
        throw new GraphError({ ...error.failure, kind: "transient" });
      }
      throw error;
    }
  }

  async download(mediaId: string, signal?: AbortSignal): Promise<Buffer> {
    const info = await this.json(
      `/${encodeURIComponent(mediaId)}`,
      {},
      REQUEST_TIMEOUT_MS,
      signal
    );
    const { url } = info as { url?: unknown };
    if (typeof url !== "string") throw new Error("Graph returned no media URL");

    // The URL expires within minutes and needs the same token.
    const response = await this.request(url, {}, MEDIA_TIMEOUT_MS, signal);
    if (!response.ok) {
      throw new Error(`Media download failed: HTTP ${response.status}`);
    }
    return Buffer.from(await response.arrayBuffer());
  }

  private phonePath(): string {
    return `/${encodeURIComponent(this.options.phoneNumberId)}`;
  }

  private request(
    url: string,
    init: RequestInit,
    timeoutMs: number,
    signal?: AbortSignal
  ): Promise<Response> {
    const timeout = AbortSignal.timeout(timeoutMs);
    return this.options.fetch(url, {
      ...init,
      headers: {
        ...(init.headers as Record<string, string> | undefined),
        authorization: `Bearer ${this.options.accessToken}`,
      },
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
  }

  private async json(
    path: string,
    init: RequestInit = {},
    timeoutMs = REQUEST_TIMEOUT_MS,
    signal?: AbortSignal
  ): Promise<object> {
    let response: Response;
    try {
      response = await this.request(this.root + path, init, timeoutMs, signal);
    } catch (error) {
      throw new GraphError({
        kind: "ambiguous",
        reason: error instanceof Error ? error.message : String(error),
      });
    }
    const body: unknown = await response.json().catch(() => undefined);
    if (!response.ok) throw new GraphError(httpFailure(response.status, body));
    return typeof body === "object" && body !== null ? body : {};
  }
}

function httpFailure(status: number, body: unknown): GraphFailure {
  const error = (
    body as { error?: { code?: number; message?: string } } | undefined
  )?.error;
  const transient =
    status >= 500 ||
    TRANSIENT_STATUS.has(status) ||
    TRANSIENT_CODES.has(error?.code ?? 0);
  return {
    kind: transient ? "transient" : "permanent",
    reason: `Graph HTTP ${status}${error?.code ? ` (${error.code})` : ""}: ${error?.message ?? "no details"}`,
  };
}
