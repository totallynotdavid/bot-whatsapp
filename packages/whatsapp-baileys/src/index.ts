import { rm } from "node:fs/promises";
import {
  Browsers,
  downloadMediaMessage,
  fetchLatestBaileysVersion,
  makeWASocket,
  useMultiFileAuthState,
} from "@whiskeysockets/baileys";
import {
  consoleLogger,
  type Logger,
  type QrHandler,
  type WhatsAppTransport,
} from "@bot-whatsapp/whatsapp";
import type { DatabaseSync } from "@bot-whatsapp/whatsapp/sqlite";
import type { RawBaileysSocket } from "./connection";
import { bridgeLibraryLogger } from "./library-logger";
import { MessageStore } from "./message-store";
import { ReconnectingBaileysSocket } from "./reconnecting-socket";
import { createBaileysConnection, type LibrarySession } from "./session";
import type { MediaDownloader } from "./socket-types";
import { BaileysTransport } from "./transport";

const DEFAULT_AUTH_DIR = ".baileys_auth";

export interface BaileysTransportOptions {
  readonly authDir?: string;
  readonly db?: DatabaseSync;
  readonly logger?: Logger;
  readonly onQr?: QrHandler;
}

// The socket is created inside connect(), so onMessage registers against the
// proxy, which has nothing to deliver until connect() attaches a socket.
export function createBaileysTransport(
  options: BaileysTransportOptions
): WhatsAppTransport {
  const logger = options.logger ?? consoleLogger;
  const authDir = options.authDir ?? DEFAULT_AUTH_DIR;
  const proxy = new ReconnectingBaileysSocket();

  const connection = createBaileysConnection(
    proxy,
    () => openLibrary(authDir, logger),
    logger,
    options.onQr
  );

  const downloadContent: MediaDownloader = (message) =>
    downloadMediaMessage(message, "buffer", {});

  return new BaileysTransport(
    connection,
    proxy,
    downloadContent,
    logger,
    new MessageStore(options.db)
  );
}

async function openLibrary(
  authDir: string,
  logger: Logger
): Promise<LibrarySession> {
  const { state, saveCreds } = await useMultiFileAuthState(authDir);
  const { version } = await fetchLatestBaileysVersion();

  return {
    saveCreds,
    clearCredentials: () => rm(authDir, { recursive: true, force: true }),
    buildSocket: () =>
      makeWASocket({
        version,
        auth: state,
        browser: Browsers.ubuntu("Chrome"),
        logger: bridgeLibraryLogger(logger),
      }) as RawBaileysSocket,
  };
}
