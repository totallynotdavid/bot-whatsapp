import { FakeTransport } from "@bot-whatsapp/transport/fake";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { LIMITS } from "../src/config/constants";
import { withRetry } from "../src/lib/resilience/with-retry";
import { loadTestConfig, refIn } from "./fixtures";

loadTestConfig();

const transport = () => new FakeTransport();
const hello = { kind: "text", text: "hola" } as const;

// Runs the backoff sleeps instantly.
async function settle<T>(promise: Promise<T>): Promise<T> {
  await vi.runAllTimersAsync();
  return promise;
}

describe("withRetry", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test("a transient failure is sent again with the same content and reply", async () => {
    const fake = transport();
    const chat = fake.directChat("51922222222");
    const replyTo = refIn(chat);
    fake.failNextSend("transient");

    const outcome = await settle(withRetry(fake).send(chat, hello, replyTo));

    expect(outcome.kind).toBe("sent");
    expect(fake.sent).toMatchObject([{ chat, content: hello, replyTo }]);
  });

  test("a send that stays transient is given up after the last attempt", async () => {
    const fake = transport();
    const send = vi
      .spyOn(fake, "send")
      .mockResolvedValue({ kind: "transient", reason: "offline" });

    const outcome = await settle(
      withRetry(fake).send(fake.directChat("51922222222"), hello)
    );

    expect(outcome).toEqual({ kind: "transient", reason: "offline" });
    expect(send).toHaveBeenCalledTimes(LIMITS.RETRY_MAX_ATTEMPTS);
  });

  test.each(["permanent", "ambiguous"] as const)(
    "a %s failure is not sent again",
    async (kind) => {
      const fake = transport();
      fake.failNextSend(kind);

      const outcome = await settle(
        withRetry(fake).send(fake.directChat("51922222222"), hello)
      );

      expect(outcome.kind).toBe(kind);
      expect(fake.sent).toEqual([]);
    }
  );
});
