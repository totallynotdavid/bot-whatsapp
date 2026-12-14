import type {
  Logger,
  QrHandler,
  WhatsAppTransport,
} from "@bot-whatsapp/whatsapp";
import { FakeTransport } from "@bot-whatsapp/whatsapp/fake";
import { openDatabase, type DatabaseSync } from "@bot-whatsapp/whatsapp/sqlite";
import { renderQrToTerminal } from "@bot-whatsapp/whatsapp/terminal-qr";
import { createCommands } from "../application/commands";
import { MessageHandler } from "../application/handlers/message-handler";
import type { ReplySender } from "../application/ports/reply-sender";
import type { Config } from "../config";
import {
  createNotifyHandler,
  createNotifyServer,
  type NotifyServer,
} from "../infrastructure/http/notify-server";
import { SqliteAttendanceStore } from "../infrastructure/sqlite/sqlite-attendance-store";
import { SqliteEventLog } from "../infrastructure/sqlite/sqlite-event-log";
import {
  LocalPhotoReader,
  LocalPhotoStorage,
} from "../infrastructure/storage/local-photo-storage";
import {
  retryingImageDownloads,
  retryingMediaDownloads,
  retryingReads,
} from "../lib/resilience/with-retry";

export interface Container {
  readonly db: DatabaseSync;
  readonly transport: WhatsAppTransport;
  readonly sender: ReplySender;
  readonly handler: MessageHandler;
  readonly notifyServer: NotifyServer;
  readonly ownerPhone: string;
}

export interface TransportOptions {
  readonly authDir: string;
  readonly db: DatabaseSync;
  readonly logger: Logger;
  readonly onQr: QrHandler;
}

export type BaileysFactory = (
  options: TransportOptions
) => Promise<WhatsAppTransport>;

const defaultBaileysFactory: BaileysFactory = async (options) => {
  const { createBaileysTransport } =
    await import("@bot-whatsapp/whatsapp-baileys");
  return createBaileysTransport(options);
};

export interface ContainerOverrides {
  readonly baileysFactory?: BaileysFactory;
  readonly renderQr?: QrHandler;
  readonly repl?: boolean;
}

export async function buildContainer(
  config: Config,
  log: Logger,
  {
    baileysFactory = defaultBaileysFactory,
    renderQr = renderQrToTerminal,
    repl = false,
  }: ContainerOverrides = {}
): Promise<Container> {
  const db = openDatabase(repl ? ":memory:" : config.DB_PATH);
  const transport = repl
    ? new FakeTransport()
    : await baileysFactory({
        authDir: config.BAILEYS_AUTH_DIR,
        db,
        logger: log,
        onQr: renderQr,
      });

  const sender = retryingMediaDownloads(transport);
  const now = () => new Date();

  const attendanceStore = new SqliteAttendanceStore(db);
  if (repl) {
    attendanceStore.registerLibrarian(config.OWNER_PHONE, "Bibliotecario");
  }

  const commands = createCommands({
    sender,
    attendance: retryingReads(attendanceStore),
    photos: new LocalPhotoStorage(config.PHOTOS_DIR),
    images: retryingImageDownloads(new LocalPhotoReader(config.PHOTOS_DIR)),
    log,
    now,
  });

  return {
    db,
    transport,
    sender,
    handler: new MessageHandler(
      commands,
      sender,
      new SqliteEventLog(db),
      config.COMMAND_PREFIX,
      log,
      now
    ),
    notifyServer: createNotifyServer(
      createNotifyHandler(sender, config.OWNER_PHONE, log, config.NOTIFY_TOKEN),
      config.HTTP_HOST,
      config.HTTP_PORT
    ),
    ownerPhone: config.OWNER_PHONE,
  };
}
