import { afterEach, expect, test, vi } from "vitest";
import { BaseCommand } from "../src/application/commands/base-command";
import type {
  CommandContext,
  CommandMetadata,
  CommandResult,
} from "../src/domain/command";
import { Rank } from "../src/domain/user";
import { MESSAGES } from "../src/i18n/es";
import {
  OWNER_PHONE,
  REGULAR_PHONE,
  dm,
  makeBot,
  type BotDeps,
} from "./fixtures";

const sentTo = (transport: BotDeps["transport"]) =>
  transport.sent.map((send) => send.chat.id);

class FailingCommand extends BaseCommand {
  readonly metadata: CommandMetadata = {
    name: "boom",
    aliases: [],
    minRank: Rank.REGULAR,
    description: "Always fails",
    usage: "boom",
  };

  async execute(_context: CommandContext): Promise<CommandResult> {
    throw new Error("upstream exploded: secret user payload");
  }
}

class SuccessfulCommand extends BaseCommand {
  readonly metadata: CommandMetadata = {
    name: "ok",
    aliases: [],
    minRank: Rank.REGULAR,
    description: "Always succeeds",
    usage: "ok",
  };

  async execute(_context: CommandContext): Promise<CommandResult> {
    return { type: "text", content: "done" };
  }
}

afterEach(() => {
  vi.restoreAllMocks();
});

test("a command that throws logs redacted error metadata and replies with internal error", async () => {
  const errorOutput = vi.spyOn(console, "error").mockImplementation(() => {});
  const { executor } = makeBot(() => [new FailingCommand()]);

  const result = await executor.execute(dm(REGULAR_PHONE, "/boom"));

  expect(result).toEqual({
    type: "error",
    userMessage: MESSAGES.errors.internalError,
  });
  const entries = errorOutput.mock.calls.map(([line]) =>
    JSON.parse(String(line))
  );
  expect(entries).toContainEqual(
    expect.objectContaining({
      level: "error",
      message: "Command failed",
      command: "boom",
      messageId: "msg-fixed",
      error: "Error",
    })
  );
});

test("a command that succeeds does not notify the owner", async () => {
  const { executor, transport } = makeBot(() => [new SuccessfulCommand()]);

  await expect(executor.execute(dm(REGULAR_PHONE, "/ok"))).resolves.toEqual({
    type: "text",
    content: "done",
  });

  expect(sentTo(transport)).toEqual([REGULAR_PHONE]);
});

test("a command that throws notifies the owner once with redacted sender and error", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const { executor, transport } = makeBot(() => [new FailingCommand()]);

  const result = await executor.execute(dm(REGULAR_PHONE, "/boom"));

  const toOwner = () =>
    transport.sent.filter((send) => send.chat.id === OWNER_PHONE);
  await vi.waitFor(() => expect(toOwner()).toHaveLength(1));
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(toOwner()).toHaveLength(1);
  expect(result).toEqual({
    type: "error",
    userMessage: MESSAGES.errors.internalError,
  });
  const notice = JSON.stringify(toOwner()[0]!.content);
  expect(notice).toContain("Comando: boom");
  expect(notice).toContain("Usuario: ***2222");
  expect(notice).toContain("Error: Error");
  expect(notice).not.toContain(REGULAR_PHONE);
  expect(notice).not.toContain("secret user payload");
  expect(notice).not.toContain("/boom");
});

test("when the owner notification fails, the user still gets the error reply and the failure is only logged", async () => {
  const errorOutput = vi.spyOn(console, "error").mockImplementation(() => {});
  const { executor, transport } = makeBot(() => [new FailingCommand()]);
  transport.failNextSend("permanent");

  const result = await executor.execute(dm(REGULAR_PHONE, "/boom"));

  expect(result).toEqual({
    type: "error",
    userMessage: MESSAGES.errors.internalError,
  });
  await vi.waitFor(() =>
    expect(
      errorOutput.mock.calls.map(([line]) => JSON.parse(String(line)).message)
    ).toContain("Failed to notify owner")
  );
  expect(sentTo(transport)).toEqual([REGULAR_PHONE]);
});
