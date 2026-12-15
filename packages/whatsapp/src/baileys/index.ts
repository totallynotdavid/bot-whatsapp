import { rm } from "node:fs/promises";
import {
  Browsers,
  downloadMediaMessage,
  fetchLatestBaileysVersion,
  makeWASocket,
  useMultiFileAuthState,
} from "@whiskeysockets/baileys";
import { consoleLogger, type Logger, type QrHandler } from "../logger";
import type { Transport } from "../transport";
import type { DatabaseSync } from "../sqlite";
import type { RawBaileysSocket } from "./connection";
import { bridgeLibraryLogger } from "./library-logger";
import { MessageStore } from "./message-store";
import { ReconnectingBaileysSocket } from "./reconnecting-socket";
import { createBaileysConnection, type LibrarySession } from "./session";
import type { MediaDownloader } from "./socket-types";
import { BaileysTransport, type BaileysTransportDeps } from "./transport";

const DEFAULT_AUTH_DIR = ".baileys_auth";

export interface BaileysTransportOptions {
  readonly authDir?: string;
  readonly db?: DatabaseSync;
  readonly logger?: Logger;
  readonly onQr?: QrHandler;
  // Chats or people whose messages are dropped before anything is kept.
  readonly ignore?: BaileysTransportDeps["ignore"];
}

export function createBaileysTransport(
  options: BaileysTransportOptions & { readonly channel?: string }
): Transport {
  return new BaileysTransport({
    ...wire(options),
    channel: options.channel ?? "whatsapp",
    ignore: options.ignore,
  });
}

// The socket is created inside connect(), so listeners register against the
// proxy, which has nothing to deliver until connect() attaches a socket.
function wire(options: BaileysTransportOptions) {
  const logger = options.logger ?? consoleLogger;
  const authDir = options.authDir ?? DEFAULT_AUTH_DIR;
  const proxy = new ReconnectingBaileysSocket();

  const store = new MessageStore(options.db);
  const connection = createBaileysConnection(
    proxy,
    () => openLibrary(authDir, store, logger),
    logger,
    options.onQr
  );

  // With the socket, Baileys can ask the sender to upload expired media again.
  const downloadContent: MediaDownloader = (message) =>
    downloadMediaMessage(
      message,
      "buffer",
      {},
      {
        reuploadRequest: (stale) => proxy.updateMediaMessage(stale),
        logger: bridgeLibraryLogger(logger),
      }
    );

  return { connection, socket: proxy, logger, store, downloadContent };
}

async function openLibrary(
  authDir: string,
  store: MessageStore,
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
        getMessage: async (key) => store.forResend(key),
      }) as RawBaileysSocket,
  };
}
