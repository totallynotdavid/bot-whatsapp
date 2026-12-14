import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { start, stop } from "../src/bootstrap/lifecycle";
import type { Message } from "../src/domain/message";
import {
  FakeTransport,
  makeMessage,
  OWNER_PHONE,
  recordingLogger,
} from "./fixtures";

const noShutdown = async (): Promise<void> => {};

function makeTargets() {
  const transport = new FakeTransport();
  const order = transport.events;
  const targets = {
    transport,
    handler: {
      handle: async (_message: Message) => {},
      isCommand: () => true,
    },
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
  return { transport, targets, ...recordingLogger() };
}

describe("start", () => {
  test("connects, then serves and tells the owner", async () => {
    const { transport, targets, log } = makeTargets();

    await start(targets, log, noShutdown);

    expect(transport.events).toEqual(["start", "server start"]);
    expect(transport.texts).toEqual([
      { chatId: OWNER_PHONE, text: "[INICIO]" },
    ]);
  });

  test("names a sender by phone, asking the contacts when the message has none", async () => {
    const { transport, targets, log } = makeTargets();
    const phones: string[] = [];
    targets.handler.handle = async (message) => {
      phones.push(message.senderPhone);
    };
    Object.assign(transport, {
      contacts: { phoneOf: async () => "51977777777" },
    });
    await start(targets, log, noShutdown);

    await transport.deliver(
      makeMessage({ text: "!estado", sender: { id: "opaque-1" } })
    );

    expect(phones).toEqual(["51977777777"]);
  });

  test("starts even when the owner cannot be notified", async () => {
    const { transport, targets, log, entries } = makeTargets();
    transport.failNextSend("transient", "connection closed");

    await expect(start(targets, log, noShutdown)).resolves.toBeUndefined();

    expect(transport.events).toContain("server start");
    expect(entries.map((entry) => entry.level)).toEqual(["info", "warn"]);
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
