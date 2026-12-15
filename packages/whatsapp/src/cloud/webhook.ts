// The HTTP side of Meta's webhook: the subscription handshake, the signature
// and the status that decides whether Meta delivers again.

import { createHmac } from "node:crypto";
import { readBody, sameText } from "../http";

// Meta's webhook payloads are at most 3 MB.
const MAX_BODY_BYTES = 3 * 1024 * 1024;

export interface WebhookOptions {
  readonly appSecret: string;
  readonly verifyToken: string;
  // Returns false when the event cannot be taken now, and rejects when handling
  // it failed. Meta delivers again in both cases.
  readonly take: (body: unknown) => Promise<boolean>;
}

function subscribe(request: Request, verifyToken: string): Response {
  const query = new URL(request.url).searchParams;
  const challenge = query.get("hub.challenge");
  return query.get("hub.mode") === "subscribe" &&
    sameText(query.get("hub.verify_token") ?? "", verifyToken) &&
    challenge !== null
    ? new Response(challenge)
    : new Response("forbidden", { status: 403 });
}

export function createWebhook({
  appSecret,
  verifyToken,
  take,
}: WebhookOptions): (request: Request) => Promise<Response> {
  const respond = (text: string, status: number) =>
    new Response(text, { status });

  return async (request) => {
    if (request.method === "GET") return subscribe(request, verifyToken);
    if (request.method !== "POST") return respond("method not allowed", 405);

    const raw = await readBody(request, MAX_BODY_BYTES);
    if (!raw) return respond("payload too large", 413);
    const expected = `sha256=${createHmac("sha256", appSecret).update(raw).digest("hex")}`;
    if (!sameText(request.headers.get("x-hub-signature-256") ?? "", expected)) {
      return respond("bad signature", 401);
    }

    let body: unknown;
    try {
      body = JSON.parse(raw.toString("utf8"));
    } catch {
      return respond("bad JSON", 400);
    }
    try {
      return (await take(body))
        ? respond("ok", 200)
        : respond("not receiving", 503);
    } catch {
      return respond("processing failed", 500);
    }
  };
}
