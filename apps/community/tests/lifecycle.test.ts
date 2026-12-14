import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { FakeTransport } from "@bot-whatsapp/transport/fake";
import { expect, test } from "vitest";
import { start, stop, type ShutdownTargets } from "../src/bootstrap/lifecycle";
import { stopCircuitBreakerCleanup } from "../src/lib/resilience/circuit-breaker";
import type { Container } from "../src/bootstrap/container";
import type { Message } from "../src/domain/message";
import { OWNER_PHONE, REGULAR_PHONE, loadTestConfig } from "./fixtures";

loadTestConfig();

const SHUTDOWN_ORDER = ["receiver", "queue", "database", "transport"];

function recordingTargets(calls: string[], failing?: string): ShutdownTargets {
  const step = (name: string) => async () => {
    calls.push(name);
    if (name === failing) throw new Error(`${name} failed`);
  };
  return {
    transport: {
      stopReceiving: step("receiver"),
      stop: step("transport"),
    },
    jobQueue: { stop: step("queue") },
    db: {
      close: () => {
        calls.push("database");
        if (failing === "database") throw new Error("database failed");
      },
    },
  };
}

test("shutdown stops intake, drains job queue, closes database and disconnects transport", async () => {
  const calls: string[] = [];

  await stop(recordingTargets(calls));

  expect(calls).toEqual(SHUTDOWN_ORDER);
});

test.each(SHUTDOWN_ORDER)(
  "a failing %s step does not skip the steps after it",
  async (failing) => {
    const calls: string[] = [];

    await stop(recordingTargets(calls, failing));

    expect(calls).toEqual(SHUTDOWN_ORDER);
  }
);

test("a started bot processes commands only, with the sender's phone number", async () => {
  const transport = new FakeTransport();
  const processed: Message[] = [];
  const container: Container = {
    db: {} as Container["db"],
    jobQueue: {} as Container["jobQueue"],
    messageProcessor: {
      process: async (message: Message) => {
        processed.push(message);
      },
    } as Container["messageProcessor"],
    commandPrefix: "/",
    transport,
  };

  await start(container, async () => {});
  stopCircuitBreakerCleanup();
  await transport.receive({ from: REGULAR_PHONE, text: "hola" });
  await transport.receive({ from: REGULAR_PHONE, text: "/help" });
  await transport.receive({ from: OWNER_PHONE, text: "/help", own: true });

  expect(processed).toMatchObject([
    { text: "/help", senderPhone: REGULAR_PHONE },
  ]);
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
  const steps = result.stdout
    .split("\n")
    .filter((line) => line.startsWith("step:"));
  return { status: result.status, steps };
}

const SHUTDOWN_STEPS = SHUTDOWN_ORDER.map((name) => `step:${name}`);

// The first trigger decides the exit code. Later ones close nothing again.
test.each([
  [["close"], 1],
  [["signal"], 0],
  [["signal", "close"], 0],
  [["close", "signal"], 1],
  [["close", "close"], 1],
])("triggers %j shut down once and exit %i", (triggers, status) => {
  const result = runUntilExit(...triggers);

  expect(result.steps).toEqual(SHUTDOWN_STEPS);
  expect(result.status).toBe(status);
});
