import { describe, expect, test } from "vitest";
import { RateLimiter } from "@bot-whatsapp/whatsapp/runtime";
import { HelpCommand } from "../src/application/commands/help-command";
import { ErrorHandler } from "../src/application/handlers/error-handler";
import { MessageProcessor } from "../src/application/handlers/message-handler";
import { OwnerNotifier } from "../src/application/services/owner-notifier";
import { TempFileStore } from "../src/infrastructure/storage/temp-file-store";
import { MESSAGES } from "../src/i18n/es";
import { Acknowledgment } from "../src/presentation/acknowledgment";
import { ResponseBuilder } from "../src/presentation/response-builder";
import { OWNER_PHONE, REGULAR_PHONE, dm, makeBot } from "./fixtures";

describe("MessageProcessor rate limiting", () => {
  test("limits regular users over the burst cap while exempting the owner", async () => {
    const { executor, transport } = makeBot((deps) => [
      new HelpCommand({ executor: deps.executor, features: deps.features }),
    ]);
    const responseBuilder = new ResponseBuilder(transport, new TempFileStore());
    const processor = new MessageProcessor(
      executor,
      responseBuilder,
      new Acknowledgment(transport.reactions),
      new ErrorHandler(
        responseBuilder,
        new OwnerNotifier(transport, OWNER_PHONE)
      ),
      {
        limiter: new RateLimiter(1, 60_000),
        ownerPhone: OWNER_PHONE,
        commandPrefix: "/",
      }
    );

    const reply = (index: number) =>
      JSON.stringify(transport.sent[index]!.content);

    await processor.process(dm(REGULAR_PHONE, "/help"));
    await processor.process(dm(REGULAR_PHONE, "/help"));
    expect(reply(1)).toContain(MESSAGES.errors.rateLimited);

    await processor.process(dm(OWNER_PHONE, "/help"));
    await processor.process(dm(OWNER_PHONE, "/help"));
    expect(reply(2)).not.toContain(MESSAGES.errors.rateLimited);
    expect(reply(3)).not.toContain(MESSAGES.errors.rateLimited);
  });
});
