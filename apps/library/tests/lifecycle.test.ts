import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Bot } from "@bot-whatsapp/core";
import { openDatabase } from "@bot-whatsapp/whatsapp/sqlite";
import { describe, expect, test, vi } from "vitest";
import { start, stop } from "../src/bootstrap/lifecycle";
import { FakeTransport, OWNER_PHONE, recordingLogger } from "./fixtures";

const noShutdown = async (): Promise<void> => {};

function makeTargets() {
  const transport = new FakeTransport();
  const order = transport.events;
  const { log, entries } = recordingLogger();
  const bot = new Bot({
    transport,
    db: openDatabase(":memory:"),
    log,
    prefix: "!",
    modules: [],
  });
  const targets = {
    transport,
    bot,
    notifyServer: {
      start: () => {
        order.push("server start");
        return 6000;
      },
      stop: async () => {
        order.push("server stop");
      },
    },
    db: {
      close: () => {
        order.push("db close");
      },
    },
    ownerPhone: OWNER_PHONE,
  };
  return { transport, bot, targets, log, entries };
}

describe("start", () => {
  test("connects, then serves and tells the owner", async () => {
    const { transport, bot, targets, log } = makeTargets();

    await start(targets, log, noShutdown);
    await bot.idle();

    expect(transport.events).toEqual(["start", "server start"]);
    expect(transport.texts).toEqual([
      { chatId: OWNER_PHONE, text: "[INICIO]" },
    ]);
  });

  test("starts even when the owner cannot be notified", async () => {
    const { transport, targets, log, entries } = makeTargets();
    transport.failNextSend("permanent", "not on WhatsApp");

    await start(targets, log, noShutdown);

    expect(transport.events).toContain("server start");
    await vi.waitFor(() =>
      expect(entries).toContainEqual({
        level: "warn",
        message: "Could not notify the owner of the start",
        metadata: { error: "Send permanent: not on WhatsApp" },
      })
    );
  });

  test("does not wait for an owner notice that keeps retrying", async () => {
    const { transport, bot, targets, log } = makeTargets();
    transport.failNextSend("transient");

    await start(targets, log, noShutdown);

    expect(transport.texts).toEqual([]);
    await bot.drain();
  });

  test("does not open the notify server when the connection fails", async () => {
    const { transport, targets, log } = makeTargets();
    transport.start = async () => {
      throw new Error("logged out");
    };

    await expect(start(targets, log, noShutdown)).rejects.toThrow("logged out");

    expect(transport.events).not.toContain("server start");
  });
});

describe("stop", () => {
  test("stops intake first, then server, then database, and closes connection last", async () => {
    const { transport, targets, log } = makeTargets();

    await stop(targets, log);

    expect(transport.events).toEqual([
      "stopReceiving",
      "server stop",
      "db close",
      "stop",
    ]);
  });

  test("runs the remaining steps when one fails", async () => {
    const { transport, targets, log, entries } = makeTargets();
    targets.notifyServer.stop = async () => {
      throw new Error("port busy");
    };

    await stop(targets, log);

    expect(transport.events).toEqual(["stopReceiving", "db close", "stop"]);
    expect(entries).toContainEqual({
      level: "error",
      message: "Shutdown step failed",
      metadata: { step: "notify server", error: "port busy" },
    });
  });
});

function runUntilExit(...triggers: string[]) {
  const result = spawnSync(
    process.execPath,
    [
      fileURLToPath(new URL("./scripts/close-session.ts", import.meta.url)),
      ...triggers,
    ],
    { encoding: "utf8", timeout: 20_000 }
  );
  const events = /^events:(.*)$/m.exec(result.stdout)?.[1]?.split(",");
  return { ...result, events };
}

describe("shutting down", () => {
  const SHUTDOWN_EVENTS = ["stopReceiving", "stop"];

  test("a session the transport ends for good is logged", () => {
    const result = runUntilExit("close");

    expect(result.stdout).not.toContain("did not exit");
    expect(result.stderr).toContain("WhatsApp session ended; exiting");
  });

  // The first trigger decides the exit code. Later ones close nothing again.
  test.each([
    [["close"], 1],
    [["signal"], 0],
    [["signal", "close"], 0],
    [["close", "signal"], 1],
    [["close", "close"], 1],
  ])("triggers %j shut down once and exit %i", (triggers, status) => {
    const result = runUntilExit(...triggers);

    expect(result.events).toEqual(SHUTDOWN_EVENTS);
    expect(result.status).toBe(status);
  });
});
