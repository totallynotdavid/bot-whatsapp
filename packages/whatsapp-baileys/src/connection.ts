import { DisconnectReason } from "@whiskeysockets/baileys";
import { Boom } from "@hapi/boom";
import { deliverQr, type Logger, type QrHandler } from "@bot-whatsapp/whatsapp";
import type { ReconnectingBaileysSocket } from "./reconnecting-socket";
import type { BaileysSocket } from "./socket-types";

interface ConnectionUpdate {
  readonly qr?: string;
  readonly connection?: "connecting" | "open" | "close";
  readonly lastDisconnect?: { readonly error?: Error };
}

export interface RawBaileysSocket extends BaileysSocket {
  readonly ev: BaileysSocket["ev"] & {
    on(event: "creds.update", listener: () => void): void;
    on(
      event: "connection.update",
      listener: (update: ConnectionUpdate) => void
    ): void;
  };
}

const FATAL_DISCONNECT_REASONS: ReadonlySet<number> = new Set([
  DisconnectReason.loggedOut,
  DisconnectReason.connectionReplaced,
]);

// True when the server revoked the session, so the saved credentials can
// never open another one. connectionReplaced leaves them valid.
export function isLoggedOut(error: Error): boolean {
  return (
    error instanceof Boom &&
    error.output.statusCode === DisconnectReason.loggedOut
  );
}

const INITIAL_RECONNECT_DELAY_MS = 1000;
const MAX_RECONNECT_DELAY_MS = 30_000;

export type ConnectionState = "open" | "reconnecting";

export interface ConnectionController {
  stop(): void;
}

export interface ManagedConnection {
  readonly connected: Promise<void>;
  readonly controller: ConnectionController;
}

export function manageConnection(
  buildSocket: () => RawBaileysSocket,
  proxy: ReconnectingBaileysSocket,
  saveCreds: () => void,
  logger: Logger,
  onQr?: QrHandler,
  onFatalClose?: (error: Error) => void,
  onState?: (state: ConnectionState) => void
): ManagedConnection {
  let settled = false;
  let stopping = false;
  let reconnectDelayMs = INITIAL_RECONNECT_DELAY_MS;
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;

  const controller: ConnectionController = {
    stop() {
      stopping = true;
      if (reconnectTimer !== undefined) {
        clearTimeout(reconnectTimer);
        reconnectTimer = undefined;
      }
    },
  };

  const connected = new Promise<void>((resolve, reject) => {
    const attach = (): void => {
      const socket = buildSocket();
      proxy.swap(socket);
      socket.ev.on("creds.update", saveCreds);
      socket.ev.on("connection.update", (update) => {
        if (update.qr) {
          logger("info", "QR code generated. Scan with WhatsApp.", {
            event: "whatsapp_qr_generated",
          });
          deliverQr(update.qr, onQr, logger);
        }

        if (update.connection === "open") {
          reconnectDelayMs = INITIAL_RECONNECT_DELAY_MS;
          logger("info", "WhatsApp client ready", {
            event: "whatsapp_client_ready",
          });
          onState?.("open");
          if (!settled) {
            settled = true;
            resolve();
          }
        }

        if (update.connection === "close") {
          if (stopping) {
            if (!settled) {
              settled = true;
              resolve();
            }
            return;
          }

          const error = update.lastDisconnect?.error;
          const statusCode =
            error instanceof Boom ? error.output.statusCode : undefined;
          const fatal =
            statusCode !== undefined &&
            FATAL_DISCONNECT_REASONS.has(statusCode);

          logger(fatal ? "error" : "warn", "WhatsApp disconnected", {
            event: "whatsapp_disconnected",
            reason: error?.message,
            statusCode,
            reconnecting: !fatal,
          });

          if (fatal) {
            const reason = error ?? new Error("WhatsApp connection closed");
            if (settled) {
              onFatalClose?.(reason);
            } else {
              settled = true;
              reject(reason);
            }
            return;
          }

          onState?.("reconnecting");
          const delay = reconnectDelayMs;
          reconnectDelayMs = Math.min(
            reconnectDelayMs * 2,
            MAX_RECONNECT_DELAY_MS
          );
          reconnectTimer = setTimeout(() => {
            reconnectTimer = undefined;
            if (!stopping) attach();
          }, delay);
        }
      });
    };

    attach();
  });

  return { connected, controller };
}
