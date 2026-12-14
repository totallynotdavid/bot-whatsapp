import { existsSync, readFileSync } from "node:fs";
import type {
  DownloadedMedia,
  MediaInfo,
  MessageSender,
} from "@bot-whatsapp/whatsapp";
import { FeatureRegistry } from "@bot-whatsapp/whatsapp/features";
import { ModerationGuard } from "@bot-whatsapp/whatsapp/moderation";
import { BoundedQueue } from "@bot-whatsapp/whatsapp/runtime";
import { openDatabase, type DatabaseSync } from "@bot-whatsapp/whatsapp/sqlite";
import type { CommandHandler } from "../src/domain/command";
import type { Message } from "../src/domain/message";
import { APP_FEATURES } from "../src/application/features";
import { UserRepository } from "../src/infrastructure/database/repositories/user-repository";
import { GroupRepository } from "../src/infrastructure/database/repositories/group-repository";
import { PermissionChecker } from "../src/application/services/permission-checker";
import { UserService } from "../src/application/services/user-service";
import { CommandExecutor } from "../src/application/services/command-executor";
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

export class FakeWhatsAppSender implements MessageSender {
  toChatId(phoneNumber: string): string {
    return `${phoneNumber}@s.whatsapp.net`;
  }

  selfId: string | null = BOT_SELF_PHONE;
  readonly sentTo: string[] = [];
  // Texts and media in the order they were sent.
  readonly sendLog: string[] = [];
  readonly groupMembers = new Map<string, Set<string>>();
  readonly groupAdmins = new Map<string, Set<string>>();
  readonly mediaInfos = new Map<string, MediaInfo>();
  readonly mediaBuffers = new Map<string, Buffer>();
  readonly sentStickers: string[] = [];
  private readonly failFor = new Set<string>();

  getSelfId(): string | null {
    return this.selfId;
  }

  // Removal rejects for anyone who is not currently a member, as it does for
  // the real sender when the bot cannot remove that participant.
  async removeParticipant(chatId: string, userId: string): Promise<void> {
    if (!this.groupMembers.get(chatId)?.delete(userId)) {
      throw new Error(`cannot remove ${userId} from ${chatId}`);
    }
  }

  async isGroupAdmin(chatId: string, userId: string): Promise<boolean> {
    return this.groupAdmins.get(chatId)?.has(userId) ?? false;
  }

  async getMediaInfo(messageId: string): Promise<MediaInfo | null> {
    return this.mediaInfos.get(messageId) ?? null;
  }

  async downloadMedia(messageId: string): Promise<DownloadedMedia | null> {
    const info = this.mediaInfos.get(messageId);
    const buffer = this.mediaBuffers.get(messageId);
    if (!info || !buffer) return null;
    return { buffer, sizeBytes: buffer.length, mimeType: info.mimeType };
  }

  async sendSticker(chatId: string, filePath: string): Promise<void> {
    this.sentStickers.push(`${chatId}:${filePath}`);
    this.sendLog.push(`sticker: ${chatId}`);
  }

  async sendReaction(): Promise<void> {}

  failNext(chatId: string): void {
    this.failFor.add(chatId);
  }

  async sendText(chatId: string, text: string): Promise<void> {
    if (this.failFor.has(chatId)) {
      throw new Error(`simulated send failure for ${chatId}`);
    }
    this.sentTo.push(chatId);
    this.sendLog.push(`text: ${text}`);
  }

  readonly sentMedia: SentMedia[] = [];
  failMediaSends = false;

  // Records what was on disk at send time, as the real sender reads the
  // file before its send returns.
  async sendMedia(
    chatId: string,
    filePath: string,
    caption?: string,
    replyToMessageId?: string,
    sendAudioAsVoice?: boolean,
    sendVideoAsGif?: boolean
  ): Promise<void> {
    this.sendLog.push("media");
    this.sentMedia.push({
      chatId,
      filePath,
      caption,
      replyToMessageId,
      sendAudioAsVoice: sendAudioAsVoice ?? false,
      sendVideoAsGif: sendVideoAsGif ?? false,
      content: existsSync(filePath) ? readFileSync(filePath, "utf8") : null,
    });
    if (this.failMediaSends) throw new Error("simulated media send failure");
  }
}

export interface SentMedia {
  readonly chatId: string;
  readonly filePath: string;
  readonly caption: string | undefined;
  readonly replyToMessageId: string | undefined;
  readonly sendAudioAsVoice: boolean;
  readonly sendVideoAsGif: boolean;
  readonly content: string | null;
}

export interface BotDeps {
  readonly db: DatabaseSync;
  readonly userRepo: UserRepository;
  readonly groupRepo: GroupRepository;
  readonly userService: UserService;
  readonly features: FeatureRegistry;
  readonly moderation: ModerationGuard;
  readonly jobs: BoundedQueue;
  readonly executor: CommandExecutor;
  readonly sender: FakeWhatsAppSender;
}

// Wires services over an in-memory SQLite database; tests inject commands to register.
export function makeBot(
  commands: (deps: BotDeps) => readonly CommandHandler[] = () => []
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
  const sender = new FakeWhatsAppSender();
  const executor = new CommandExecutor(
    userService,
    permissionChecker,
    groupRepo,
    new OwnerNotifier(sender, OWNER_PHONE),
    features,
    "/"
  );

  const deps: BotDeps = {
    db,
    userRepo,
    groupRepo,
    userService,
    features,
    moderation,
    jobs,
    executor,
    sender,
  };
  for (const command of commands(deps)) executor.registerCommand(command);
  return deps;
}

const FIXED_MESSAGE_ID = "msg-fixed";
const FIXED_TIMESTAMP = new Date("2024-01-01T00:00:00.000Z");

function makeMessage(
  overrides: Partial<Message> &
    Pick<Message, "senderId" | "chatId" | "isGroup" | "body">
): Message {
  return {
    id: FIXED_MESSAGE_ID,
    senderName: "Tester",
    timestamp: FIXED_TIMESTAMP,
    hasMedia: false,
    mentionedUserIds: [],
    ...overrides,
  };
}

export function dm(
  senderId: string,
  body: string,
  extra: Partial<Message> = {}
): Message {
  return makeMessage({
    senderId,
    chatId: `${senderId}@s.whatsapp.net`,
    isGroup: false,
    body,
    ...extra,
  });
}

export function inGroup(
  senderId: string,
  groupId: string,
  body: string,
  extra: Partial<Message> = {}
): Message {
  return makeMessage({
    senderId,
    chatId: groupId,
    isGroup: true,
    body,
    ...extra,
  });
}
