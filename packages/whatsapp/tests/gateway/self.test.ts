import { expect, test } from "vitest";
import { signedHeaders } from "../../src/gateway";
import { createPair, EVENT_SECRET } from "./pair";

// The bot guards itself against removal by knowing who it is.
test("a client that started without the gateway learns its own account", async () => {
  let down = true;
  const { account, client } = createPair({ unreachable: () => down });
  await client.start(async () => {});
  expect(client.groups.self()).toBeNull();

  down = false;
  const body = JSON.stringify({
    id: "1",
    channel: account.channel,
    event: { kind: "session", state: "open" },
  });
  const response = await client.webhook(
    new Request("http://client.test/events", {
      method: "POST",
      headers: signedHeaders(EVENT_SECRET, body),
      body,
    })
  );

  expect(response.status).toBe(200);
  expect(client.groups.self()).toEqual(account.groups?.self() ?? null);
  expect(client.groups.self()).not.toBeNull();
});
