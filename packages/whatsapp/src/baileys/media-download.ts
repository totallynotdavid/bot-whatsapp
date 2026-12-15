import { downloadMediaMessage } from "@whiskeysockets/baileys";
import type { Logger } from "../logger";
import { bridgeLibraryLogger } from "./library-logger";
import type { BaileysSocket, MediaDownloader } from "./socket-types";

// With the socket, Baileys can ask the sender to upload expired media again.
export function mediaDownloader(
  socket: Pick<BaileysSocket, "updateMediaMessage">,
  logger: Logger
): MediaDownloader {
  return (message) =>
    downloadMediaMessage(
      message,
      "buffer",
      {},
      {
        reuploadRequest: (stale) => socket.updateMediaMessage(stale),
        logger: bridgeLibraryLogger(logger),
      }
    );
}
