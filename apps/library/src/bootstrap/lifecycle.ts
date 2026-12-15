import {
  createShutdown as createProcessShutdown,
  runSteps,
  type Bot,
  type Shutdown,
} from "@risinghq/whatsapp";
import type { Transport } from "@risinghq/whatsapp/transport";
import type { Logger } from "@risinghq/whatsapp/logger";
import { MESSAGES } from "../i18n/es";
import type { NotifyServer } from "../infrastructure/http/notify-server";

export interface StartTargets {
  readonly transport: Pick<Transport, "parseChat">;
  readonly bot: Pick<Bot, "start" | "send">;
  readonly notifyServer: Pick<NotifyServer, "start">;
  readonly ownerPhone: string;
}

export interface ShutdownTargets {
  readonly transport: Pick<Transport, "stop">;
  readonly bot: Pick<Bot, "drain">;
  readonly notifyServer: Pick<NotifyServer, "stop">;
  readonly db: { close(): void };
}

export async function start(
  targets: StartTargets,
  log: Logger,
  shutdown: Shutdown,
  options: { startNotifyServer?: boolean; notifyStart?: boolean } = {}
): Promise<void> {
  await targets.bot.start((reason) => {
    log("error", "WhatsApp session ended; exiting", { error: reason });
    shutdown(1);
  });

  if (options.startNotifyServer ?? true) {
    targets.notifyServer.start();
  }
  log("info", "Bot is ready");

  if (options.notifyStart ?? true) {
    // Not awaited: a send that keeps retrying must not delay the start.
    void notifyOwner(targets, log);
  }
}

// The owner learns of a restart, but a failed notice must not stop the bot.
async function notifyOwner(targets: StartTargets, log: Logger): Promise<void> {
  try {
    const chat = targets.transport.parseChat(targets.ownerPhone);
    if (!chat) throw new Error("The owner phone is not a valid address");
    const delivery = await targets.bot.send({
      chat,
      content: { kind: "text", text: MESSAGES.started },
    });
    if (delivery.kind !== "sent" && delivery.kind !== "queued") {
      throw new Error(`Send ${delivery.kind}: ${delivery.reason}`);
    }
  } catch (error) {
    log("warn", "Could not notify the owner of the start", {
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

// The transport stays connected until the bot has drained its sends.
function shutdownSteps(
  targets: ShutdownTargets
): ReadonlyArray<readonly [string, () => unknown]> {
  return [
    ["bot", () => targets.bot.drain()],
    ["notify server", () => targets.notifyServer.stop()],
    ["database", () => targets.db.close()],
    ["whatsapp transport", () => targets.transport.stop()],
  ];
}

export async function stop(
  targets: ShutdownTargets,
  log: Logger
): Promise<void> {
  log("info", "Shutting down");
  await runSteps(shutdownSteps(targets), log);
  log("info", "Shutdown complete");
}

export function createShutdown(
  targets: ShutdownTargets,
  log: Logger
): Shutdown {
  return createProcessShutdown(shutdownSteps(targets), log);
}
