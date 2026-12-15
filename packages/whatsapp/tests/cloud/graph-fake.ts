// A Graph API and webhook sender in memory.

import { createHmac } from "node:crypto";
import { CloudTransport } from "../../src/cloud";

export const PHONE_ID = "111";
export const APP_SECRET = "app-secret";
export const VERIFY_TOKEN = "verify-token";
const TOKEN = "access-token";
const BUSINESS = "51900000009";

export type GraphCall = Record<string, unknown> & { type: string };

export function createFakeCloud({ accessToken = TOKEN } = {}) {
  const calls: GraphCall[] = [];
  const uploads: { type: string; name: string; content: string }[] = [];
  const files = new Map<string, { mimeType: string; content: string }>();
  const logs: string[] = [];
  let nextFailure: (() => Response) | undefined;
  let sequence = 0;

  const graph = async (request: Request): Promise<Response> => {
    if (request.headers.get("authorization") !== `Bearer ${TOKEN}`) {
      return Response.json(
        { error: { code: 190, message: "Invalid token" } },
        { status: 401 }
      );
    }
    const path = new URL(request.url).pathname;
    if (path.startsWith("/files/")) {
      return new Response(files.get(path.slice("/files/".length))?.content);
    }
    if (nextFailure && request.method === "POST") {
      const fail = nextFailure;
      nextFailure = undefined;
      return fail();
    }
    if (path === `/v26.0/${PHONE_ID}/messages`) {
      calls.push((await request.json()) as GraphCall);
      return Response.json({ messages: [{ id: `wamid.out${++sequence}` }] });
    }
    if (path === `/v26.0/${PHONE_ID}/media`) {
      const form = await request.formData();
      const file = form.get("file") as File;
      uploads.push({
        type: String(form.get("type")),
        name: file.name,
        content: await file.text(),
      });
      return Response.json({ id: `media${uploads.length}` });
    }
    if (path === `/v26.0/${PHONE_ID}`) return Response.json({ id: PHONE_ID });
    const id = path.slice("/v26.0/".length);
    return files.has(id)
      ? Response.json({ url: `https://graph.test/files/${id}` })
      : new Response("not found", { status: 404 });
  };

  const transport = new CloudTransport({
    channel: "cloud",
    accessToken,
    phoneNumberId: PHONE_ID,
    appSecret: APP_SECRET,
    verifyToken: VERIFY_TOKEN,
    logger: (_level, message) => logs.push(message),
    graphUrl: "https://graph.test",
    fetch: (url, init) => graph(new Request(url, init)),
  });

  const post = (
    value: Record<string, unknown>,
    { phoneNumberId = PHONE_ID, secret = APP_SECRET } = {}
  ) => {
    const body = JSON.stringify({
      object: "whatsapp_business_account",
      entry: [
        {
          id: "1",
          changes: [
            {
              field: "messages",
              value: {
                messaging_product: "whatsapp",
                metadata: {
                  phone_number_id: phoneNumberId,
                  display_phone_number: BUSINESS,
                },
                ...value,
              },
            },
          ],
        },
      ],
    });
    const signature = createHmac("sha256", secret).update(body).digest("hex");
    return transport.webhook(
      new Request("https://bot.test/webhook", {
        method: "POST",
        headers: { "x-hub-signature-256": `sha256=${signature}` },
        body,
      })
    );
  };

  return {
    transport,
    calls,
    uploads,
    logs,
    post,
    addFile: (mimeType: string, content: string) => {
      const id = `file${files.size + 1}`;
      files.set(id, { mimeType, content });
      return id;
    },
    // The next POST gets this instead.
    failNext: (respond: () => Response) => {
      nextFailure = respond;
    },
    nextId: () => `wamid.in${++sequence}`,
    BUSINESS,
  };
}
