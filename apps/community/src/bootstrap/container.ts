import { Bot } from "@bot-whatsapp/core";
import type { Transport } from "@bot-whatsapp/transport";
import { FakeTransport } from "@bot-whatsapp/transport/fake";
import { FeatureRegistry } from "@bot-whatsapp/whatsapp/features";
import { ModerationGuard } from "@bot-whatsapp/whatsapp/moderation";
import { BoundedQueue, RateLimiter } from "@bot-whatsapp/whatsapp/runtime";
import { toSticker } from "@bot-whatsapp/whatsapp/media";
import { openDatabase, type DatabaseSync } from "@bot-whatsapp/whatsapp/sqlite";
import { renderQrToTerminal } from "@bot-whatsapp/whatsapp/terminal-qr";
import { createBaileysTransport } from "@bot-whatsapp/whatsapp-baileys";
import { getConfig } from "../config";
import { RATE_LIMIT } from "../config/constants";
import { log } from "../lib/logging/logger";
import { UserRepository } from "../infrastructure/database/repositories/user-repository";
import { GroupRepository } from "../infrastructure/database/repositories/group-repository";
import { TempFileStore } from "../infrastructure/storage/temp-file-store";
import { OpenAiTextToSpeech } from "../infrastructure/speech/openai-text-to-speech";
import { TypstLatexRenderer } from "../infrastructure/latex/typst-latex-renderer";
import { createAnthropicRouter } from "../infrastructure/ai/anthropic-router";
import { limitRouter } from "../application/limited-router";
import type { CommandDeps } from "../application/command-deps";
import { APP_FEATURES } from "../application/features";
import { createCommands } from "../application/commands";
import { createCommunityModule } from "../application/community-module";
import { createCommunityHooks } from "../application/hooks";
import type { Messaging } from "../application/ports/messaging";
import { CommandCatalog } from "../application/services/command-catalog";
import { UserService } from "../application/services/user-service";
import { PermissionChecker } from "../application/services/permission-checker";
import { OwnerNotifier } from "../application/services/owner-notifier";

export interface Container {
  readonly db: DatabaseSync;
  readonly jobQueue: BoundedQueue;
  readonly transport: Transport;
  readonly bot: Bot;
}

export interface BuildContainerOptions {
  readonly repl?: boolean;
  readonly dbPath?: string;
}

export async function buildContainer(
  options: BuildContainerOptions = {}
): Promise<Container> {
  const config = getConfig();
  const dbPath = options.dbPath ?? (options.repl ? ":memory:" : config.DB_PATH);
  const db = openDatabase(dbPath);

  const fake = options.repl ? new FakeTransport() : null;
  const transport: Transport =
    fake ??
    createBaileysTransport({
      authDir: config.BAILEYS_AUTH_DIR,
      db,
      logger: log,
      onQr: renderQrToTerminal,
    });

  // Commands run only once the bot below has started.
  const messaging: Messaging = {
    send: (chat, content, replyTo) => bot.send({ chat, content, replyTo }),
    download: (media) => transport.download(media),
    parseChat: (input) => transport.parseChat(input),
    reactions: transport.reactions,
    groups: transport.groups,
    contacts: transport.contacts,
  };
  const tempFiles = new TempFileStore();
  await tempFiles.initialize();

  const users = new UserRepository(db);
  const groups = new GroupRepository(db);
  const userService = new UserService(users, config.OWNER_PHONE);
  const features = new FeatureRegistry(db, APP_FEATURES);
  const moderation = new ModerationGuard(db);

  if (fake) {
    await groups.registerOrReactivate(
      fake.groupChat("repl").id,
      "REPL Demo",
      config.OWNER_PHONE
    );
  }

  const jobQueue = new BoundedQueue({
    concurrency: config.MAX_CONCURRENT_JOBS,
    maxAttempts: 2,
  });

  const catalog = new CommandCatalog();
  const deps: CommandDeps = {
    messaging,
    toSticker,
    groups,
    users,
    userService,
    tempFiles,
    jobs: jobQueue,
    speech: new OpenAiTextToSpeech(
      {
        apiUrl: config.TTS_API_URL,
        apiKey: config.TTS_API_KEY,
        model: config.TTS_MODEL,
        defaultVoice: config.TTS_VOICE,
      },
      tempFiles
    ),
    latex: new TypstLatexRenderer(),
    features,
    moderation,
    catalog,
    defaultTtsVoice: config.TTS_VOICE,
  };
  const handlers = createCommands(deps);
  for (const handler of handlers) {
    catalog.add(handler);
  }

  const shared = {
    userService,
    ownerNotifier: new OwnerNotifier(messaging, config.OWNER_PHONE),
  };
  const router = config.ROUTER_API_KEY
    ? limitRouter(
        createAnthropicRouter({
          apiKey: config.ROUTER_API_KEY,
          model: config.ROUTER_MODEL,
          baseURL: config.ROUTER_API_URL,
        }),
        new RateLimiter(RATE_LIMIT.MAX_COMMANDS, RATE_LIMIT.WINDOW_MS)
      )
    : undefined;
  const bot = new Bot({
    router,
    transport,
    db,
    log,
    prefix: config.COMMAND_PREFIX,
    modules: [createCommunityModule(handlers, shared)],
    hooks: createCommunityHooks({
      ...shared,
      catalog,
      permissionChecker: new PermissionChecker(config.OWNER_PHONE),
      groups,
      features,
      commandPrefix: config.COMMAND_PREFIX,
      rateLimit: options.repl
        ? undefined
        : {
            limiter: new RateLimiter(
              RATE_LIMIT.MAX_COMMANDS,
              RATE_LIMIT.WINDOW_MS
            ),
            ownerPhone: config.OWNER_PHONE,
          },
    }),
    reactions: { working: "⏳", failed: "❌" },
  });

  return { db, jobQueue, transport, bot };
}
