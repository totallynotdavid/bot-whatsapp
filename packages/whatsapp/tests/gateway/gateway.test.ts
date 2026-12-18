import { describe, expect, test } from "vitest";
import { signedHeaders } from "../../src/gateway";
import { openDatabase } from "../../src/sqlite";
import type { Inbound } from "../../src/transport";
import { createPair, EVENT_SECRET } from "./pair";

const text = { kind: "text", text: "hola" } as const;

describe("sends through a gateway", () => {
  test("one key sends once and repeats the outcome", async () => {
    const { account, client } = createPair();
    const chat = account.directChat("51911111111");

    const first = await client.send(chat, text, undefined, { key: "one" });
    const again = await client.send(chat, text, undefined, { key: "one" });

    expect(again).toEqual(first);
    expect(account.sent).toHaveLength(1);
  });

  test("a transient failure may be tried again under its key", async () => {
    const { account, client } = createPair();
    const chat = account.directChat("51911111111");
    account.failNextSend("transient");

    await client.send(chat, text, undefined, { key: "one" });
    const outcome = await client.send(chat, text, undefined, { key: "one" });

    expect(outcome.kind).toBe("sent");
    expect(account.sent).toHaveLength(1);
  });

  test("an unanswered send is retryable only with a key", async () => {
    const { account, client } = createPair({ unreachable: () => true });
    const chat = account.directChat("51911111111");

    const keyed = await client.send(chat, text, undefined, { key: "one" });
    const unkeyed = await client.send(chat, text);

    expect(keyed.kind).toBe("transient");
    expect(unkeyed.kind).toBe("ambiguous");
  });

  test("a send cut off by a restart is not repeated", async () => {
    const db = openDatabase(":memory:");
    createPair({ db });
    db.prepare(
      "INSERT INTO gateway_sends (key, created_at) VALUES ('one', ?)"
    ).run(Date.now());
    const { account, client } = createPair({ db });

    const outcome = await client.send(
      account.directChat("51911111111"),
      text,
      undefined,
      { key: "one" }
    );

    expect(outcome.kind).toBe("ambiguous");
    expect(account.sent).toHaveLength(0);
  });

  test("a file arrives with the bytes the client had", async () => {
    const { account, client } = createPair();

    await client.send(account.directChat("51911111111"), {
      kind: "document",
      file: {
        source: Buffer.from([0, 1, 255]),
        mimeType: "application/pdf",
        name: "a.pdf",
      },
    });

    expect(account.sent[0]?.payload).toEqual(Buffer.from([0, 1, 255]));
  });
});

describe("events from a gateway", () => {
  test("a failed event is delivered again, in its chat's order", async () => {
    const { account, client } = createPair();
    const received: string[] = [];
    let fail = true;
    await client.start(async (event: Inbound) => {
      if (event.kind !== "message") return;
      if (fail) {
        fail = false;
        throw new Error("database is busy");
      }
      received.push(event.message.text);
    });

    await account.receive({ from: "51911111111", text: "one" });
    await account.receive({ from: "51911111111", text: "two" });

    await expect
      .poll(() => received, { timeout: 5_000 })
      .toEqual(["one", "two"]);
  });

  test("typing reaches the client and is not kept for retry", async () => {
    const db = openDatabase(":memory:");
    const { account, client } = createPair({ db });
    const received: Inbound[] = [];
    await client.start(async (event) => void received.push(event));
    const chat = account.directChat("51911111111");

    await account.reportTyping(
      chat,
      { id: "51911111111", phone: "51911111111" },
      "composing"
    );

    await expect.poll(() => received.map((e) => e.kind)).toEqual(["typing"]);
    const kept = db.prepare("SELECT COUNT(*) AS n FROM gateway_spool").get();
    expect(Number(kept?.["n"])).toBe(0);
  });

  test("the webhook rejects what the gateway did not sign", async () => {
    const { client } = createPair();
    const received: Inbound[] = [];
    await client.start(async (event) => void received.push(event));
    const body = JSON.stringify({
      id: "1",
      event: { kind: "session", state: "ended" },
    });
    const post = (headers: Record<string, string>, sent = body) =>
      client.webhook(
        new Request("http://client.test/events", {
          method: "POST",
          headers,
          body: sent,
        })
      );

    const unsigned = await post({});
    const tampered = await post(
      signedHeaders(EVENT_SECRET, body),
      body.replace("ended", "open")
    );

    expect([unsigned.status, tampered.status]).toEqual([401, 401]);
    expect(received).toEqual([]);
  });
});

describe("the gateway API", () => {
  const request = (path: string, init?: RequestInit) =>
    new Request(`http://gateway.test${path}`, init);

  test("answers only the holder of the token", async () => {
    const { gateway } = createPair();

    const status = await gateway.fetch(request("/v1/status"));
    const health = await gateway.fetch(request("/healthz"));

    expect(status.status).toBe(401);
    expect(health.status).toBe(200);
  });

  test("calls only the listed methods", async () => {
    const { gateway } = createPair();

    const response = await gateway.fetch(
      request("/v1/call", {
        method: "POST",
        headers: { authorization: `Bearer ${"a".repeat(32)}` },
        body: JSON.stringify({ method: "groups.self", args: [] }),
      })
    );

    expect(await response.json()).toMatchObject({ ok: false });
  });
});
