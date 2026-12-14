import type { Inbound, Transport } from "@bot-whatsapp/transport";
import type { Logger } from "@bot-whatsapp/whatsapp";
import type { MessageHandler } from "../application/handlers/message-handler";
import { sendText } from "../application/send";
import { MESSAGES } from "../i18n/es";
import type { NotifyServer } from "../infrastructure/http/notify-server";

export interface StartTargets {
  readonly transport: Pick<
    Transport,
    "start" | "send" | "parseChat" | "contacts"
  >;
  readonly handler: Pick<MessageHandler, "handle" | "isCommand">;
  readonly notifyServer: Pick<NotifyServer, "start">;
  readonly ownerPhone: string;
}

export interface ShutdownTargets {
  readonly transport: Pick<Transport, "stopReceiving" | "stop">;
  readonly notifyServer: Pick<NotifyServer, "stop">;
  readonly db: { close(): void };
}

export async function start(
  targets: StartTargets,
  log: Logger,
  shutdown: Shutdown,
  options: { startNotifyServer?: boolean; notifyStart?: boolean } = {}
): Promise<void> {
  await targets.transport.start((event) =>
    receive(targets, log, shutdown, event)
  );

  if (options.startNotifyServer ?? true) {
    targets.notifyServer.start();
  }
  log("info", "Bot is ready");

  if (options.notifyStart ?? true) {
    // The owner learns of a restart, but a failed notice must not stop the bot.
    await notifyOwner(targets).catch((error: unknown) => {
      log("warn", "Could not notify the owner of the start", {
        error: error instanceof Error ? error.message : String(error),
      });
    });
  }
}

async function notifyOwner(targets: StartTargets): Promise<void> {
  const chat = targets.transport.parseChat(targets.ownerPhone);
  if (!chat) throw new Error("The owner phone is not a valid address");
  await sendText(targets.transport, chat, MESSAGES.started);
}

async function receive(
  targets: StartTargets,
  log: Logger,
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
  // Only commands are worth a phone lookup.
  if (!targets.handler.isCommand(message.text)) return;

  const { sender, chat } = message;
  const senderPhone =
    sender.phone ??
    (await targets.transport.contacts?.phoneOf(sender, chat)) ??
    sender.id;
  await targets.handler.handle({ ...message, senderPhone });
}

export async function stop(
  targets: ShutdownTargets,
  log: Logger
): Promise<void> {
  log("info", "Shutting down");

  const steps: readonly [string, () => Promise<void> | void][] = [
    ["whatsapp receiver", () => targets.transport.stopReceiving()],
    ["notify server", () => targets.notifyServer.stop()],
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

export function createShutdown(
  targets: ShutdownTargets,
  log: Logger
): Shutdown {
  let begun = false;
  return async (code) => {
    if (begun) return;
    begun = true;
    await exitAfter(stop(targets, log), code);
  };
}

export function setupGracefulShutdown(shutdown: Shutdown): void {
  const onSignal = (): void => {
    void shutdown(0);
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);
}
