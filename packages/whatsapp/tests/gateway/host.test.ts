import { describe, expect, test, vi } from "vitest";
import {
  createGateway,
  createGatewayHost,
  signedHeaders,
} from "../../src/gateway";
import { createRemoteTransport } from "../../src/remote";
import { openDatabase } from "../../src/sqlite";
import type { Inbound } from "../../src/transport";
import { FakeTransport } from "../../src/transport/fake";

const API_TOKEN = "a".repeat(32);
const EVENT_SECRET = "e".repeat(32);
const auth = { authorization: `Bearer ${API_TOKEN}` };

// A host over fake accounts, and a client for each channel.
function createFleet(stored = new Set<string>()) {
  const accounts = new Map<string, FakeTransport>();
  const forgotten: string[] = [];
  const clients = new Map<string, ReturnType<typeof createRemoteTransport>>();

  const host = createGatewayHost({
    apiToken: API_TOKEN,
    logger: () => {},
    known: () => [...stored],
    forget: async (channel) => {
      forgotten.push(channel);
      stored.delete(channel);
    },
    open: async (channel) => {
      stored.add(channel);
      const account = new FakeTransport({ channel, accepts: ["text"] });
      accounts.set(channel, account);
      return createGateway({
        transport: account,
        db: openDatabase(":memory:"),
        apiToken: API_TOKEN,
        eventSecret: EVENT_SECRET,
        eventsUrl: "http://client.test/events",
        logger: () => {},
        post: (url, init) => {
          const envelope = JSON.parse(String(init.body)) as { channel: string };
          const client = clients.get(envelope.channel);
          return client
            ? client.webhook(new Request(url, init))
            : Promise.resolve(new Response("no client", { status: 404 }));
        },
      });
    },
  });

  const call = (path: string, init: RequestInit = {}) =>
    host.fetch(
      new Request(`http://host.test${path}`, {
        ...init,
        headers: { ...auth, ...init.headers },
      })
    );
  const create = (channel: string) =>
    call("/v1/sessions", {
      method: "POST",
      body: JSON.stringify({ channel }),
    });
  const clientFor = (channel: string) => {
    const client = createRemoteTransport({
      url: "http://host.test",
      apiToken: API_TOKEN,
      eventSecret: EVENT_SECRET,
      channel,
      hosted: true,
      logger: () => {},
      fetch: (url, init) => host.fetch(new Request(url, init)),
    });
    clients.set(channel, client);
    return client;
  };
  return { host, call, create, clientFor, accounts, forgotten, stored };
}

describe("a host of sessions", () => {
  test("refuses a call without the token", async () => {
    const { host } = createFleet();

    const response = await host.fetch(
      new Request("http://host.test/v1/sessions")
    );

    expect(response.status).toBe(401);
  });

  test("creates a session once and lists it", async () => {
    const { create, call, accounts } = createFleet();

    const first = await create("shop-1");
    const again = await create("shop-1");
    const list = (await (await call("/v1/sessions")).json()) as {
      channel: string;
    }[];

    expect([first.status, again.status]).toEqual([201, 200]);
    expect(accounts.size).toBe(1);
    expect(list.map((status) => status.channel)).toEqual(["shop-1"]);
  });

  test("refuses a channel that is not a safe folder name", async () => {
    const { create } = createFleet();

    const response = await create("../etc");

    expect(response.status).toBe(400);
  });

  test("sends through the session its client names", async () => {
    const { create, clientFor, accounts } = createFleet();
    await create("shop-1");
    await create("shop-2");
    const client = clientFor("shop-2");

    const outcome = await client.send(
      accounts.get("shop-2")!.directChat("51911111111"),
      { kind: "text", text: "hola" },
      undefined,
      { key: "one" }
    );

    expect(outcome.kind).toBe("sent");
    expect(accounts.get("shop-2")!.sent).toHaveLength(1);
    expect(accounts.get("shop-1")!.sent).toHaveLength(0);
  });

  test("an event reaches only the client of its session", async () => {
    const { create, clientFor, accounts } = createFleet();
    await create("shop-1");
    await create("shop-2");
    const heard: Record<string, string[]> = { "shop-1": [], "shop-2": [] };
    for (const channel of ["shop-1", "shop-2"]) {
      await clientFor(channel).start(async (event: Inbound) => {
        if (event.kind === "message") heard[channel]!.push(event.message.text);
      });
    }

    accounts
      .get("shop-1")!
      .receive({ from: "51922222222", text: "para la uno" });
    await vi.waitFor(() => expect(heard["shop-1"]).toEqual(["para la uno"]));

    expect(heard["shop-2"]).toEqual([]);
  });

  test("a client refuses an event stamped for another channel", async () => {
    const { clientFor } = createFleet();
    const client = clientFor("shop-1");
    await client.start(async () => {});
    const body = JSON.stringify({
      id: "x",
      channel: "shop-2",
      event: { kind: "session", state: "open" },
    });

    const response = await client.webhook(
      new Request("http://client.test/events", {
        method: "POST",
        headers: signedHeaders(EVENT_SECRET, body),
        body,
      })
    );

    expect(response.status).toBe(400);
  });

  test("deleting a session stops it and forgets its data", async () => {
    const { create, call, forgotten } = createFleet();
    await create("shop-1");

    const response = await call("/v1/sessions/shop-1", { method: "DELETE" });
    const after = await call("/v1/sessions/shop-1/status");

    expect(response.status).toBe(204);
    expect(forgotten).toEqual(["shop-1"]);
    expect(after.status).toBe(404);
  });

  test("starts the sessions already on disk", async () => {
    const before = createFleet();
    await before.create("shop-1");
    const after = createFleet(before.stored);

    await after.host.start();
    const list = (await (await after.call("/v1/sessions")).json()) as unknown[];

    expect(list).toHaveLength(1);
  });

  test("answers a create while the number is not linked yet", async () => {
    class UnlinkedTransport extends FakeTransport {
      override start(): Promise<void> {
        return new Promise(() => {});
      }
    }
    const host = createGatewayHost({
      apiToken: API_TOKEN,
      logger: () => {},
      known: () => [],
      forget: async () => {},
      open: async (channel) =>
        createGateway({
          transport: new UnlinkedTransport({ channel, accepts: ["text"] }),
          db: openDatabase(":memory:"),
          apiToken: API_TOKEN,
          eventSecret: EVENT_SECRET,
          eventsUrl: "http://client.test/events",
          logger: () => {},
        }),
    });

    const response = await host.fetch(
      new Request("http://host.test/v1/sessions", {
        method: "POST",
        headers: auth,
        body: JSON.stringify({ channel: "shop-1" }),
      })
    );

    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ session: "starting" });
  });
});
