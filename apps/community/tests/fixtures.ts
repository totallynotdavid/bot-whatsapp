import { FakeTransport, type FakeInput } from "@bot-whatsapp/transport/fake";
import type { ChatRef, MessageRef, UserRef } from "@bot-whatsapp/transport";
import { Bot, type Router } from "@bot-whatsapp/core";
import { FeatureRegistry } from "@bot-whatsapp/whatsapp/features";
import { ModerationGuard } from "@bot-whatsapp/whatsapp/moderation";
import { BoundedQueue, type RateLimiter } from "@bot-whatsapp/whatsapp/runtime";
import { openDatabase, type DatabaseSync } from "@bot-whatsapp/whatsapp/sqlite";
import type { CommandHandler, CommandResult } from "../src/domain/command";
import type { Message } from "../src/domain/message";
import { APP_FEATURES } from "../src/application/features";
import { UserRepository } from "../src/infrastructure/database/repositories/user-repository";
import { GroupRepository } from "../src/infrastructure/database/repositories/group-repository";
import { PermissionChecker } from "../src/application/services/permission-checker";
import { UserService } from "../src/application/services/user-service";
import { createCommunityModule } from "../src/application/community-module";
import { createCommunityHooks } from "../src/application/hooks";
import { CommandCatalog } from "../src/application/services/command-catalog";
import { log } from "../src/lib/logging/logger";
import { OwnerNotifier } from "../src/application/services/owner-notifier";
import { loadConfig } from "../src/config";

export const OWNER_PHONE = "51900000000";
export const REGULAR_PHONE = "51922222222";
export const BOT_SELF_PHONE = "51900000001";

// Initializes config so logger.ts and code paths that log can run. Load once per test file.
export function loadTestConfig(): void {
  loadConfig({
    OWNER_PHONE,
    DB_PATH: ":memory:",
  });
}

loadTestConfig();

export interface BotDeps {
  readonly db: DatabaseSync;
  readonly userRepo: UserRepository;
  readonly groupRepo: GroupRepository;
  readonly userService: UserService;
  readonly features: FeatureRegistry;
  readonly moderation: ModerationGuard;
  readonly jobs: BoundedQueue;
  readonly catalog: CommandCatalog;
  readonly executor: {
    execute(message: Message): Promise<CommandResult | null>;
  };
  readonly transport: FakeTransport;
}

export interface BotSettings {
  readonly router?: Router;
  readonly rateLimit?: {
    readonly limiter: RateLimiter;
    readonly ownerPhone: string;
  };
}

// The community bot over a fake transport and an in-memory database; tests
// inject the commands to register.
export function makeBot(
  commands: (deps: BotDeps) => readonly CommandHandler[] = () => [],
  settings: BotSettings = {}
): BotDeps {
  const db = openDatabase(":memory:");
  const userRepo = new UserRepository(db);
  const groupRepo = new GroupRepository(db);
  const features = new FeatureRegistry(db, APP_FEATURES);
  const moderation = new ModerationGuard(db);
  const jobs = new BoundedQueue({
    concurrency: 2,
    maxAttempts: 1,
    backoffMs: 0,
  });
  const permissionChecker = new PermissionChecker(OWNER_PHONE);
  const userService = new UserService(userRepo, OWNER_PHONE);
  const transport = new FakeTransport();
  const catalog = new CommandCatalog();

  // What each command returned, by the id of the message that ran it.
  const results = new Map<string, CommandResult>();
  const delivered = new Set<string>();
  let bot: Bot;

  // Delivers the message to the bot and returns what the command returned, or
  // the error reply of a bot that refused or failed to run it.
  async function execute(input: Message): Promise<CommandResult | null> {
    // The bot drops a message it has seen, so a repeat needs its own id.
    let id = input.ref.id;
    while (delivered.has(id)) id += "+";
    const message = { ...input, ref: { ...input.ref, id } };
    delivered.add(id);
    const before = transport.sent.length;

    await bot.start(() => {});
    await transport.redeliver(message);
    await bot.idle();

    const result = results.get(message.ref.id);
    if (result) return result;
    for (const { content, replyTo } of transport.sent.slice(before)) {
      if (replyTo?.id !== message.ref.id || content.kind !== "text") continue;
      if (content.text.startsWith("❌ ")) {
        return { type: "error", userMessage: content.text.slice(2) };
      }
    }
    return null;
  }

  const deps: BotDeps = {
    db,
    userRepo,
    groupRepo,
    userService,
    features,
    moderation,
    jobs,
    catalog,
    executor: { execute },
    transport,
  };
  const handlers = commands(deps).map((handler): CommandHandler => ({
    metadata: handler.metadata,
    tool: handler.tool,
    async execute(context) {
      const result = await handler.execute(context);
      results.set(context.message.ref.id, result);
      return result;
    },
  }));
  for (const handler of handlers) catalog.add(handler);

  const shared = {
    userService,
    ownerNotifier: new OwnerNotifier(transport, OWNER_PHONE),
  };
  bot = new Bot({
    router: settings.router,
    transport,
    db,
    log,
    prefix: "/",
    modules: [createCommunityModule(handlers, shared)],
    hooks: createCommunityHooks({
      ...shared,
      catalog,
      permissionChecker,
      groups: groupRepo,
      features,
      commandPrefix: "/",
      rateLimit: settings.rateLimit,
    }),
    reactions: { working: "⏳", failed: "❌" },
  });
  return deps;
}

const FIXED_MESSAGE_ID = "msg-fixed";
const FIXED_TIMESTAMP = new Date("2024-01-01T00:00:00.000Z");

// A message delivered by the transport, so that its media can be downloaded.
export async function received(
  transport: FakeTransport,
  input: FakeInput
): Promise<Message> {
  await transport.start(async () => {});
  const message = await transport.receive(input);
  if (!message) throw new Error("The transport took no message");
  return { ...message, senderPhone: input.from };
}

// A user as the fake transport names them.
export function user(phone: string): UserRef {
  return { id: phone, phone };
}

export function directChat(phone: string): ChatRef {
  return { channel: "fake", id: phone, kind: "direct" };
}

export function groupChat(id: string): ChatRef {
  return { channel: "fake", id, kind: "group" };
}

export function refIn(chat: ChatRef, id = FIXED_MESSAGE_ID): MessageRef {
  return { chat, id };
}

function makeMessage(
  senderPhone: string,
  chat: ChatRef,
  text: string,
  extra: Partial<Message>
): Message {
  return {
    ref: refIn(chat),
    chat,
    sender: user(senderPhone),
    senderPhone,
    senderName: "Tester",
    timestamp: FIXED_TIMESTAMP,
    text,
    mentions: [],
    ...extra,
  };
}

export function dm(
  senderPhone: string,
  text: string,
  extra: Partial<Message> = {}
): Message {
  return makeMessage(senderPhone, directChat(senderPhone), text, extra);
}

export function inGroup(
  senderPhone: string,
  groupId: string,
  text: string,
  extra: Partial<Message> = {}
): Message {
  return makeMessage(senderPhone, groupChat(groupId), text, extra);
}
