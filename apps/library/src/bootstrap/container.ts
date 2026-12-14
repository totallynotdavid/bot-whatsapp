import { Bot } from "@bot-whatsapp/core";
import { createMcpEndpoint } from "@bot-whatsapp/mcp";
import type { Transport } from "@bot-whatsapp/transport";
import { FakeTransport } from "@bot-whatsapp/transport/fake";
import type { Logger, QrHandler } from "@bot-whatsapp/whatsapp";
import { openDatabase, type DatabaseSync } from "@bot-whatsapp/whatsapp/sqlite";
import { renderQrToTerminal } from "@bot-whatsapp/whatsapp/terminal-qr";
import { createLibraryModule } from "../application/commands";
import { createLibraryHooks } from "../application/hooks";
import type { Config } from "../config";
import { COMPLETE_EMOJI } from "../config/constants";
import {
  createNotifyHandler,
  createNotifyServer,
  NOTIFY_WAIT_MS,
  within,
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
  readonly transport: Transport;
  readonly bot: Bot;
  readonly notifyServer: NotifyServer;
  readonly ownerPhone: string;
}

export interface TransportOptions {
  readonly authDir: string;
  readonly db: DatabaseSync;
  readonly logger: Logger;
  readonly onQr: QrHandler;
}

export type BaileysFactory = (options: TransportOptions) => Promise<Transport>;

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

  const now = () => new Date();

  const attendanceStore = new SqliteAttendanceStore(db);
  if (repl) {
    attendanceStore.registerLibrarian(config.OWNER_PHONE, "Bibliotecario");
  }

  const library = createLibraryModule({
    media: retryingMediaDownloads(transport),
    attendance: retryingReads(attendanceStore),
    photos: new LocalPhotoStorage(config.PHOTOS_DIR),
    images: retryingImageDownloads(new LocalPhotoReader(config.PHOTOS_DIR)),
    log,
    now,
  });

  const bot = new Bot({
    transport,
    db,
    log,
    prefix: config.COMMAND_PREFIX,
    modules: [library],
    hooks: createLibraryHooks(
      new SqliteEventLog(db),
      config.COMMAND_PREFIX,
      now
    ),
    reactions: { done: COMPLETE_EMOJI },
  });

  const notify = createNotifyHandler(
    {
      parseChat: (input) => transport.parseChat(input),
      send: (request) => bot.send(request),
    },
    config.OWNER_PHONE,
    log,
    config.NOTIFY_TOKEN
  );

  return {
    db,
    transport,
    bot,
    notifyServer: createNotifyServer(
      withMcp(notify, config, transport, bot),
      config.HTTP_HOST,
      config.HTTP_PORT
    ),
    ownerPhone: config.OWNER_PHONE,
  };
}

type Handler = (request: Request) => Promise<Response>;

// Adds /mcp when a token opens it. Read tools run as the owner.
function withMcp(
  next: Handler,
  config: Config,
  transport: Transport,
  bot: Bot
): Handler {
  const tokens = {
    read: config.MCP_READ_TOKEN,
    send: config.MCP_SEND_TOKEN,
  };
  if (!tokens.read && !tokens.send) return next;

  const owner = transport.parseChat(config.OWNER_PHONE);
  if (!owner) throw new Error("OWNER_PHONE is not a chat of the transport");
  const mcp = createMcpEndpoint({
    bot,
    caller: {
      chat: owner,
      sender: { id: config.OWNER_PHONE, phone: config.OWNER_PHONE },
    },
    parseChat: (input) => transport.parseChat(input),
    send: (chat, message) =>
      within(
        bot.send({ chat, content: { kind: "text", text: message } }),
        NOTIFY_WAIT_MS
      ),
    tokens,
  });

  return (request) =>
    new URL(request.url).pathname === "/mcp" ? mcp(request) : next(request);
}
