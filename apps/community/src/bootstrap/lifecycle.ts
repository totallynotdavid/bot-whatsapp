import {
  createShutdown as createProcessShutdown,
  runSteps,
  type Bot,
  type Shutdown,
} from "@risinghq/whatsapp";
import { log } from "../lib/logging/logger";

export interface StartTargets {
  readonly bot: Pick<Bot, "start">;
}

export interface ShutdownTargets {
  readonly transport: {
    stopReceiving(): Promise<void>;
    stop(): Promise<void>;
  };
  readonly jobQueue: {
    drain(): Promise<void>;
    stop(): Promise<void>;
  };
  readonly bot: Pick<Bot, "drain">;
  readonly db: {
    close(): void;
  };
}

export async function start(
  targets: StartTargets,
  shutdown: Shutdown
): Promise<void> {
  await targets.bot.start((reason) => {
    log("error", "WhatsApp session ended; exiting", { error: reason });
    shutdown(1);
  });

  log("info", "Application started successfully");
}

// Jobs send through the bot, so they finish before it drains. A command still
// running then may add one more job, whose reply stays queued for the next run.
function shutdownSteps(
  targets: ShutdownTargets
): ReadonlyArray<readonly [string, () => unknown]> {
  return [
    ["whatsapp receiver", () => targets.transport.stopReceiving()],
    ["job queue", () => targets.jobQueue.drain()],
    ["bot", () => targets.bot.drain()],
    ["late jobs", () => targets.jobQueue.stop()],
    ["database", () => targets.db.close()],
    ["whatsapp transport", () => targets.transport.stop()],
  ];
}

export async function stop(targets: ShutdownTargets): Promise<void> {
  log("info", "Shutting down gracefully");
  await runSteps(shutdownSteps(targets), log);
  log("info", "Shutdown complete");
}

export function createShutdown(targets: ShutdownTargets): Shutdown {
  return createProcessShutdown(shutdownSteps(targets), log);
}
