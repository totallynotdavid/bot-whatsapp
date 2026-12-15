import { createGateway } from "../../src/gateway";
import { createRemoteTransport } from "../../src/remote";
import { openDatabase, type DatabaseSync } from "../../src/sqlite";
import { FakeTransport } from "../../src/transport/fake";

const API_TOKEN = "a".repeat(32);
export const EVENT_SECRET = "e".repeat(32);

export interface PairOptions {
  readonly db?: DatabaseSync;
  // True while the network loses the client's requests.
  readonly unreachable?: () => boolean;
}

// A real gateway over a fake account and its client, joined in memory.
export function createPair(options: PairOptions = {}) {
  const account = new FakeTransport({
    accepts: ["text", "image", "video", "audio", "document", "sticker"],
  });
  const gateway = createGateway({
    transport: account,
    db: options.db ?? openDatabase(":memory:"),
    apiToken: API_TOKEN,
    eventSecret: EVENT_SECRET,
    eventsUrl: "http://client.test/events",
    logger: () => {},
    post: (url, init) => client.webhook(new Request(url, init)),
  });
  const client = createRemoteTransport({
    url: "http://gateway.test",
    apiToken: API_TOKEN,
    eventSecret: EVENT_SECRET,
    channel: account.channel,
    logger: () => {},
    fetch: async (url, init) => {
      if (options.unreachable?.()) throw new Error("connection refused");
      return gateway.fetch(new Request(url, init));
    },
  });
  void gateway.start();
  return { account, gateway, client };
}
