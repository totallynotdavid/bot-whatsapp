import { describe, expect, test } from "vitest";
import { RateLimiter } from "@bot-whatsapp/whatsapp/runtime";
import { HelpCommand } from "../src/application/commands/help-command";
import { MESSAGES } from "../src/i18n/es";
import { OWNER_PHONE, REGULAR_PHONE, dm, makeBot } from "./fixtures";

describe("command rate limiting", () => {
  test("limits regular users over the burst cap while exempting the owner", async () => {
    const { executor, transport } = makeBot(
      (deps) => [
        new HelpCommand({ catalog: deps.catalog, features: deps.features }),
      ],
      {
        rateLimit: {
          limiter: new RateLimiter(1, 60_000),
          ownerPhone: OWNER_PHONE,
        },
      }
    );

    const reply = (index: number) =>
      JSON.stringify(transport.sent[index]!.content);

    await executor.execute(dm(REGULAR_PHONE, "/help"));
    await executor.execute(dm(REGULAR_PHONE, "/help"));
    expect(reply(1)).toContain(MESSAGES.errors.rateLimited);

    await executor.execute(dm(OWNER_PHONE, "/help"));
    await executor.execute(dm(OWNER_PHONE, "/help"));
    expect(reply(2)).not.toContain(MESSAGES.errors.rateLimited);
    expect(reply(3)).not.toContain(MESSAGES.errors.rateLimited);
  });
});
