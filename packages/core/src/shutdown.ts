import type { Logger } from "@bot-whatsapp/transport";

const EXIT_DEADLINE_MS = 15_000;

export type Shutdown = (code: number) => void;

// Runs each step in order, then exits. A failed step is logged and skipped, and
// a step that hangs cannot keep the process alive.
export function createShutdown(
  steps: ReadonlyArray<readonly [string, () => unknown]>,
  log: Logger
): Shutdown {
  let started = false;
  return (code) => {
    if (started) return;
    started = true;
    setTimeout(() => process.exit(code), EXIT_DEADLINE_MS).unref();
    void runSteps(steps, log).finally(() => process.exit(code));
  };
}

export async function runSteps(
  steps: ReadonlyArray<readonly [string, () => unknown]>,
  log: Logger
): Promise<void> {
  for (const [step, action] of steps) {
    try {
      await action();
    } catch (error) {
      log("error", "Shutdown step failed", {
        step,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
}

export function setupGracefulShutdown(shutdown: Shutdown): void {
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    // `on`, so a second signal does not cut a shutdown in progress.
    process.on(signal, () => shutdown(0));
  }
}
