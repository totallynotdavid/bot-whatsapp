import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { start, stop, type ShutdownTargets } from "../src/bootstrap/lifecycle";
import { stopCircuitBreakerCleanup } from "../src/lib/resilience/circuit-breaker";
import type { Container } from "../src/bootstrap/container";
import { loadTestConfig } from "./fixtures";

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
      disconnect: step("transport"),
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

function recordingContainer(calls: string[]): Container {
  return {
    db: {} as Container["db"],
    jobQueue: {} as Container["jobQueue"],
    messageProcessor: {} as Container["messageProcessor"],
    commandPrefix: "/",
    transport: {
      onClose: () => {
        calls.push("onClose");
      },
      onMessage: () => {
        calls.push("onMessage");
      },
      connect: async () => {
        calls.push("connect");
      },
    } as unknown as Container["transport"],
  };
}

test("start listens for messages and for the session ending, then connects", async () => {
  const calls: string[] = [];

  await start(recordingContainer(calls), async () => {});
  stopCircuitBreakerCleanup();

  expect(calls).toEqual(["onClose", "onMessage", "connect"]);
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
