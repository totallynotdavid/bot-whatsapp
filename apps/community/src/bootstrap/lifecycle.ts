import type { Inbound } from "@bot-whatsapp/transport";
import type { Container } from "./container";
import { phoneOf } from "../application/services/phone-of";
import {
  startCircuitBreakerCleanup,
  stopCircuitBreakerCleanup,
} from "../lib/resilience/circuit-breaker";
import { log } from "../lib/logging/logger";
import { parseCommand } from "../domain/message";

export interface ShutdownTargets {
  readonly transport: {
    stopReceiving(): Promise<void>;
    stop(): Promise<void>;
  };
  readonly jobQueue: {
    stop(): Promise<void>;
  };
  readonly db: {
    close(): void;
  };
}

export async function start(
  container: Container,
  shutdown: Shutdown
): Promise<void> {
  startCircuitBreakerCleanup();

  await container.transport.start((event) =>
    receive(container, shutdown, event)
  );

  log("info", "Application started successfully");
}

async function receive(
  container: Container,
  shutdown: Shutdown,
  event: Inbound
): Promise<void> {
  if (event.kind === "session" && event.state === "ended") {
    log("error", "WhatsApp session ended; exiting", { error: event.reason });
    void shutdown(1);
    return;
  }
  if (event.kind !== "message") return;

  const { message } = event;
  // Only commands are worth a phone lookup, an acknowledgment and a user read.
  if (parseCommand(message.text, container.commandPrefix) === null) return;

  const senderPhone = await phoneOf(
    container.transport.contacts,
    message.sender,
    message.chat
  );
  await container.messageProcessor.process({ ...message, senderPhone });
}

export async function stop(targets: ShutdownTargets): Promise<void> {
  log("info", "Shutting down gracefully");

  stopCircuitBreakerCleanup();

  const steps: readonly [string, () => Promise<void> | void][] = [
    ["whatsapp receiver", () => targets.transport.stopReceiving()],
    ["job queue", () => targets.jobQueue.stop()],
    ["database", () => targets.db.close()],
    ["whatsapp transport", () => targets.transport.stop()],
  ];

  for (const [name, step] of steps) {
    try {
      await step();
    } catch (error) {
      log("error", "Shutdown step failed", {
        step: name,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  log("info", "Shutdown complete");
}

// A shutdown step that never settles must not keep a dead process alive.
const EXIT_DEADLINE_MS = 15_000;

async function exitAfter(
  stopping: Promise<void>,
  code: number
): Promise<never> {
  const deadline = new Promise<void>((resolve) => {
    setTimeout(resolve, EXIT_DEADLINE_MS);
  });
  await Promise.race([stopping, deadline]);
  process.exit(code);
}

export type Shutdown = (code: number) => Promise<void>;

export function createShutdown(targets: ShutdownTargets): Shutdown {
  let begun = false;
  return async (code) => {
    if (begun) return;
    begun = true;
    await exitAfter(stop(targets), code);
  };
}

export function setupGracefulShutdown(shutdown: Shutdown): void {
  const onSignal = (): void => {
    void shutdown(0);
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);
}
