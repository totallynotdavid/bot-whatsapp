import { existsSync } from "node:fs";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FakeTransport, type FakeOptions } from "@bot-whatsapp/transport/fake";
import { openDatabase } from "@bot-whatsapp/whatsapp/sqlite";
import { afterEach, describe, expect, test, vi } from "vitest";
import { z } from "zod";
import { Bot, text, tool, type BotOptions, type Command } from "../src";

const PHONE = "51911111111";

const ping: Command = {
  name: "ping",
  aliases: ["p"],
  run: async () => ({ replies: [text("pong")] }),
};

const echo: Command = {
  name: "echo",
  run: async ({ args, actor }) => ({
    replies: [text(`${await actor.phone()}: ${args.join(" ")}`)],
  }),
};

interface Setup extends Partial<BotOptions> {
  fake?: FakeOptions;
  commands?: Command[];
}

async function start(setup: Setup = {}) {
  const transport = new FakeTransport(setup.fake);
  const db = setup.db ?? openDatabase(":memory:");
  const logs: string[] = [];
  const bot = new Bot({
    transport,
    db,
    log: (_level, message) => logs.push(message),
    prefix: "!",
    modules: [{ name: "test", commands: setup.commands ?? [ping, echo] }],
    reactions: { done: "✅", failed: "❌" },
    hooks: setup.hooks,
    policy: setup.policy,
    router: setup.router,
  });
  await bot.start(() => {});
  const say = async (body: string) => {
    const message = await transport.receive({ from: PHONE, text: body });
    await vi.advanceTimersByTimeAsync(0);
    return message!;
  };
  const texts = () =>
    transport.sent.map(({ content }) =>
      content.kind === "text" ? content.text : content.kind
    );
  return { bot, transport, db, logs, say, texts };
}

vi.useFakeTimers();
afterEach(() => vi.clearAllTimers());

const SOON = 6_000;

describe("commands", () => {
  test("answers a command and its alias, and acknowledges it", async () => {
    const { bot, transport, say, texts } = await start();

    await say("!ping");
    await say("!P");
    await say("!echo a  b");
    await say("ping");
    await bot.idle();

    expect(texts()).toEqual(["pong", "pong", `${PHONE}: a b`]);
    expect(transport.reacted.map((r) => r.emoji)).toEqual(["✅", "✅", "✅"]);
  });

  test("runs a redelivered message once, also after a restart", async () => {
    const first = await start();
    const message = await first.say("!ping");
    await first.transport.redeliver(message);
    await first.bot.drain();

    const second = await start({ db: first.db });
    await second.transport.redeliver(message);
    await second.bot.idle();

    expect(first.texts()).toEqual(["pong"]);
    expect(second.texts()).toEqual([]);
  });

  test("a command that throws is reported and marked failed", async () => {
    const failures: string[] = [];
    const { bot, transport, say } = await start({
      commands: [
        {
          name: "boom",
          run: async () => {
            throw new Error("broken");
          },
        },
      ],
      hooks: {
        failed: async (_input, error) => void failures.push(error.message),
      },
    });

    await say("!boom");
    await bot.idle();

    expect(failures).toEqual(["broken"]);
    expect(transport.reacted.map((r) => r.emoji)).toEqual(["❌"]);
  });

  test("the hooks decide what is heard, allowed and unknown", async () => {
    const { bot, say, texts } = await start({
      hooks: {
        listens: (message) => !message.text.endsWith("ignored"),
        guard: async (_input, command) =>
          command.name === "echo" ? { replies: [text("not allowed")] } : null,
        unknown: async ({ name }) => ({ replies: [text(`no ${name}`)] }),
      },
    });

    await say("!ping ignored");
    await say("!echo hi");
    await say("!nope");
    await bot.idle();

    expect(texts()).toEqual(["not allowed", "no nope"]);
  });

  test("two commands cannot share a name", async () => {
    await expect(
      start({ commands: [ping, { ...echo, aliases: ["p"] }] })
    ).rejects.toThrow("Command already registered: p");
  });
});

describe("tools", () => {
  const shout: Command = {
    ...echo,
    name: "shout",
    tool: tool({
      effect: "send",
      description: "Shout",
      input: z.object({ words: z.string() }),
      args: ({ words }) => [words.toUpperCase()],
    }),
  };
  const ban: Command = {
    ...ping,
    name: "ban",
    aliases: [],
    tool: tool({
      effect: "moderate",
      description: "Ban",
      input: z.object({}),
      args: () => [],
    }),
  };

  async function routed(name: string, input: unknown) {
    const offered: string[][] = [];
    const bot = await start({
      commands: [shout, ban],
      router: async (_message, tools) => {
        offered.push(tools.map((offer) => offer.name));
        return { name, input };
      },
    });
    return { ...bot, offered };
  }

  test("plain text in a direct chat runs the tool once, commands do not", async () => {
    const { bot, transport, offered, say, texts } = await routed("shout", {
      words: "hi",
    });

    const message = await say("say hi loudly");
    await transport.redeliver(message);
    await say("!shout typed");
    await transport.receive({
      from: PHONE,
      chat: transport.groupChat("g"),
      text: "say hi loudly",
    });
    await bot.idle();

    expect(offered).toEqual([["shout"]]);
    expect(texts()).toEqual([`${PHONE}: HI`, `${PHONE}: typed`]);
  });

  test.each([
    ["a moderation tool", "ban", {}],
    ["input that does not match", "shout", { words: 1 }],
  ])("the router cannot run %s", async (_case, name, input) => {
    const { bot, logs, say, texts } = await routed(name, input);

    await say("do it");
    await bot.idle();

    expect(texts()).toEqual([]);
    expect(logs).toEqual(["Could not process a message"]);
  });
});

describe("outbox", () => {
  const chat = (transport: FakeTransport) => transport.directChat(PHONE);

  test("retries a transient failure without letting a later send pass", async () => {
    const { bot, transport, texts } = await start();
    transport.failNextSend("transient");

    const first = bot.send({ chat: chat(transport), ...text("first") });
    await vi.advanceTimersByTimeAsync(0);
    const second = bot.send({ chat: chat(transport), ...text("second") });
    await vi.advanceTimersByTimeAsync(SOON);

    await expect(first).resolves.toMatchObject({ kind: "sent" });
    await expect(second).resolves.toMatchObject({ kind: "sent" });
    expect(texts()).toEqual(["first", "second"]);
  });

  test("retries an ambiguous send once, then sends the fallback", async () => {
    const { bot, transport, texts } = await start();
    transport.failNextSend("ambiguous");
    const outcome = bot.send({
      chat: chat(transport),
      ...text("maybe"),
      fallback: { kind: "text", text: "could not send" },
    });
    await vi.advanceTimersByTimeAsync(0);
    transport.failNextSend("ambiguous", "again");
    await vi.advanceTimersByTimeAsync(SOON);

    await expect(outcome).resolves.toEqual({
      kind: "ambiguous",
      reason: "again",
    });
    expect(texts()).toEqual(["could not send"]);
  });

  test("a queued file survives a restart and is deleted once sent", async () => {
    const file = join(await mkdtemp(join(tmpdir(), "outbox-")), "photo.jpg");
    await writeFile(file, "jpeg");
    const first = await start();
    first.transport.failNextSend("transient");
    const outcome = first.bot.send({
      chat: chat(first.transport),
      content: { kind: "image", file: { source: file } },
      cleanup: file,
    });
    await vi.advanceTimersByTimeAsync(0);
    await first.bot.drain();
    await expect(outcome).resolves.toEqual({ kind: "queued" });
    expect(existsSync(file)).toBe(true);

    const second = await start({ db: first.db });
    await vi.advanceTimersByTimeAsync(SOON);
    await second.bot.idle();

    expect(second.transport.sent[0]?.payload?.toString()).toBe("jpeg");
    await vi.waitFor(() => expect(existsSync(file)).toBe(false));
  });

  test("a send after the drain waits for the next start", async () => {
    const first = await start();
    await first.bot.drain();

    await expect(
      first.bot.send({
        chat: chat(first.transport),
        content: { kind: "text", text: "late" },
      })
    ).resolves.toEqual({ kind: "queued" });
    await first.bot.idle();
    expect(first.texts()).toEqual([]);

    const second = await start({ db: first.db });
    await second.bot.idle();
    expect(second.texts()).toEqual(["late"]);
  });

  test("bytes given in memory are still the same bytes after queueing", async () => {
    const { bot, transport } = await start();

    await bot.send({
      chat: chat(transport),
      content: { kind: "sticker", file: { source: Buffer.from([0, 255, 7]) } },
    });

    expect(transport.sent[0]?.payload).toEqual(Buffer.from([0, 255, 7]));
  });

  test("holds sends while paused", async () => {
    let paused = true;
    const { bot, transport, texts } = await start({
      policy: { paused: () => paused },
    });
    void bot.send({ chat: chat(transport), ...text("held") });
    await vi.advanceTimersByTimeAsync(SOON);
    expect(texts()).toEqual([]);

    paused = false;
    await vi.advanceTimersByTimeAsync(SOON);

    expect(texts()).toEqual(["held"]);
  });

  test("keeps the minimum gap between sends", async () => {
    const { bot, transport, texts } = await start({
      policy: { minGapMs: 1_000 },
    });
    void bot.send({ chat: chat(transport), ...text("a") });
    void bot.send({ chat: transport.directChat("51922222222"), ...text("b") });

    await vi.advanceTimersByTimeAsync(999);
    expect(texts()).toEqual(["a"]);
    await vi.advanceTimersByTimeAsync(1);
    expect(texts()).toEqual(["a", "b"]);
  });

  test("refuses free-form sends outside the reply window", async () => {
    const { bot, transport, say, texts } = await start({
      fake: { replyWindowHours: 24 },
    });
    const to = chat(transport);
    await expect(
      bot.send({ chat: to, ...text("cold") })
    ).resolves.toMatchObject({ kind: "permanent" });

    await say("hello");
    await bot.send({ chat: to, ...text("warm") });
    vi.advanceTimersByTime(25 * 60 * 60 * 1000);
    await bot.send({ chat: to, ...text("late") });
    await bot.send({
      chat: to,
      content: { kind: "template", name: "t", language: "es", values: [] },
    });

    expect(texts()).toEqual(["warm", "template"]);
  });

  test("an unreadable message opens the reply window", async () => {
    const { bot, transport, texts } = await start({
      fake: { replyWindowHours: 24 },
    });

    await transport.receive({ from: PHONE, unreadable: true });
    await bot.send({ chat: chat(transport), ...text("welcome") });

    expect(texts()).toEqual(["welcome"]);
  });
});
