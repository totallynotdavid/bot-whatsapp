import type { Logger, QrHandler } from "@bot-whatsapp/whatsapp";
import {
  isLoggedOut,
  manageConnection,
  type ConnectionController,
  type ConnectionState,
  type RawBaileysSocket,
} from "./connection";
import type { ReconnectingBaileysSocket } from "./reconnecting-socket";

export interface BaileysConnection {
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  onClose(handler: (error: Error) => void): void;
  onState?(handler: (state: ConnectionState) => void): void;
}

export interface LibrarySession {
  readonly buildSocket: () => RawBaileysSocket;
  readonly saveCreds: () => void;
  readonly clearCredentials: () => Promise<void>;
}

// disconnect() calls stop() before end(), so the close that end() triggers is
// not treated as a drop.
export function createBaileysConnection(
  proxy: ReconnectingBaileysSocket,
  openLibrary: () => Promise<LibrarySession>,
  logger: Logger,
  onQr?: QrHandler
): BaileysConnection {
  let controller: ConnectionController | undefined;
  let closeHandler: ((error: Error) => void) | undefined;
  let stateHandler: ((state: ConnectionState) => void) | undefined;

  return {
    connect: async () => {
      const library = await openLibrary();
      const forgetIfRevoked = async (error: Error): Promise<void> => {
        if (!isLoggedOut(error)) return;
        try {
          await library.clearCredentials();
        } catch (clearError) {
          logger("error", "Could not clear revoked WhatsApp credentials", {
            error:
              clearError instanceof Error
                ? clearError.message
                : String(clearError),
          });
        }
      };

      const managed = manageConnection(
        library.buildSocket,
        proxy,
        library.saveCreds,
        logger,
        onQr,
        (error) => {
          void forgetIfRevoked(error).then(() => closeHandler?.(error));
        },
        (state) => stateHandler?.(state)
      );
      controller = managed.controller;
      return managed.connected.catch(async (error: unknown) => {
        if (error instanceof Error) await forgetIfRevoked(error);
        throw error;
      });
    },
    onClose: (handler) => {
      closeHandler = handler;
    },
    onState: (handler) => {
      stateHandler = handler;
    },
    disconnect: async () => {
      controller?.stop();
      await proxy.end(undefined);
    },
  };
}
