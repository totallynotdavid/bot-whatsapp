import type { WhatsAppTransport } from "@bot-whatsapp/whatsapp";
import { FakeTransport } from "@bot-whatsapp/whatsapp/fake";
import { FeatureRegistry } from "@bot-whatsapp/whatsapp/features";
import { ModerationGuard } from "@bot-whatsapp/whatsapp/moderation";
import { BoundedQueue, RateLimiter } from "@bot-whatsapp/whatsapp/runtime";
import { openDatabase, type DatabaseSync } from "@bot-whatsapp/whatsapp/sqlite";
import { renderQrToTerminal } from "@bot-whatsapp/whatsapp/terminal-qr";
import { createBaileysTransport } from "@bot-whatsapp/whatsapp-baileys";
import { getConfig } from "../config";
import { RATE_LIMIT } from "../config/constants";
import { log } from "../lib/logging/logger";
import { withRetry } from "../lib/resilience/with-retry";
import { UserRepository } from "../infrastructure/database/repositories/user-repository";
import { GroupRepository } from "../infrastructure/database/repositories/group-repository";
import { TempFileStore } from "../infrastructure/storage/temp-file-store";
import { OpenAiTextToSpeech } from "../infrastructure/speech/openai-text-to-speech";
import { TypstLatexRenderer } from "../infrastructure/latex/typst-latex-renderer";
import type { CommandDeps } from "../application/command-deps";
import { APP_FEATURES } from "../application/features";
import { createCommands } from "../application/commands";
import { UserService } from "../application/services/user-service";
import { PermissionChecker } from "../application/services/permission-checker";
import { CommandExecutor } from "../application/services/command-executor";
import { MessageProcessor } from "../application/handlers/message-handler";
import { ErrorHandler } from "../application/handlers/error-handler";
import { OwnerNotifier } from "../application/services/owner-notifier";
import { ResponseBuilder } from "../presentation/response-builder";
import { Acknowledgment } from "../presentation/acknowledgment";

export interface Container {
  readonly db: DatabaseSync;
  readonly jobQueue: BoundedQueue;
  readonly transport: WhatsAppTransport;
  readonly messageProcessor: MessageProcessor;
  readonly commandPrefix: string;
}

export interface BuildContainerOptions {
  readonly repl?: boolean;
  readonly dbPath?: string;
}

export const REPL_DEFAULT_GROUP_ID = "120363000000000001@g.us";

export async function buildContainer(
  options: BuildContainerOptions = {}
): Promise<Container> {
  const config = getConfig();
  const dbPath = options.dbPath ?? (options.repl ? ":memory:" : config.DB_PATH);
  const db = openDatabase(dbPath);

  const transport: WhatsAppTransport = options.repl
    ? new FakeTransport()
    : createBaileysTransport({
        authDir: config.BAILEYS_AUTH_DIR,
        db,
        logger: log,
        onQr: renderQrToTerminal,
      });

  const sender = withRetry(transport);
  const tempFiles = new TempFileStore();
  await tempFiles.initialize();

  const users = new UserRepository(db);
  const groups = new GroupRepository(db);
  const userService = new UserService(users, config.OWNER_PHONE);
  const features = new FeatureRegistry(db, APP_FEATURES);
  const moderation = new ModerationGuard(db);

  if (options.repl) {
    await groups.registerOrReactivate(
      REPL_DEFAULT_GROUP_ID,
      "REPL Demo",
      config.OWNER_PHONE
    );
  }

  const jobQueue = new BoundedQueue({
    concurrency: config.MAX_CONCURRENT_JOBS,
    maxAttempts: 2,
  });

  const ownerNotifier = new OwnerNotifier(sender, config.OWNER_PHONE);
  const executor = new CommandExecutor(
    userService,
    new PermissionChecker(config.OWNER_PHONE),
    groups,
    ownerNotifier,
    features,
    config.COMMAND_PREFIX
  );

  const deps: CommandDeps = {
    sender,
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
    executor,
    defaultTtsVoice: config.TTS_VOICE,
  };
  for (const command of createCommands(deps)) {
    executor.registerCommand(command);
  }

  const responseBuilder = new ResponseBuilder(sender, tempFiles);
  const rateLimiter = new RateLimiter(
    RATE_LIMIT.MAX_COMMANDS,
    RATE_LIMIT.WINDOW_MS
  );
  const messageProcessor = new MessageProcessor(
    executor,
    responseBuilder,
    new Acknowledgment(sender),
    new ErrorHandler(responseBuilder, ownerNotifier),
    options.repl
      ? undefined
      : {
          limiter: rateLimiter,
          ownerPhone: config.OWNER_PHONE,
          commandPrefix: config.COMMAND_PREFIX,
        }
  );

  return {
    db,
    jobQueue,
    transport,
    messageProcessor,
    commandPrefix: config.COMMAND_PREFIX,
  };
}
