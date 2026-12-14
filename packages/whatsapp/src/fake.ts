import { readFile } from "node:fs/promises";
import type {
  DownloadedMedia,
  IncomingMessage,
  MediaInfo,
  WhatsAppTransport,
} from "./index";
import { toSticker } from "./media";

export interface FakeGroupMember {
  readonly userId: string;
  readonly isAdmin: boolean;
}

export interface FakeMediaEntry {
  readonly mimeType: string;
  readonly buffer: Buffer;
}

export interface FakeMessageInput {
  readonly id?: string;
  readonly chatId: string;
  readonly senderId: string;
  readonly senderName?: string;
  readonly body: string;
  readonly isGroup: boolean;
  readonly groupName?: string;
  readonly hasMedia?: boolean;
  readonly mediaType?: IncomingMessage["mediaType"];
  readonly mentionedUserIds?: string[];
  readonly quotedMessageId?: string;
  readonly quotedUserId?: string;
  readonly quotedBody?: string;
}

export interface FakeSentEvent {
  readonly kind: "text" | "media" | "sticker" | "reaction" | "remove";
  readonly chatId: string;
  readonly detail: string;
  readonly replyToMessageId?: string;
  readonly payload?: Buffer;
}

/**
 * In-memory WhatsAppTransport for offline tests and the interactive REPL.
 */
export class FakeTransport implements WhatsAppTransport {
  readonly events: FakeSentEvent[] = [];
  readonly sentSummaries: string[] = [];
  readonly connectionEvents: string[] = [];

  private selfId: string | null = "51900000001";
  private connected = false;
  private stopped = false;
  private messageCounter = 0;
  private messageHandler?: (message: IncomingMessage) => Promise<void>;
  private isCommand?: (body: string) => boolean;
  private closeHandler?: (error: Error) => void;
  private readonly inFlight = new Set<Promise<void>>();
  private readonly groups = new Map<string, FakeGroupMember[]>();
  private readonly media = new Map<string, FakeMediaEntry>();
  private readonly failingReactions = new Set<string>();

  setSelfId(selfId: string | null): void {
    this.selfId = selfId;
  }

  getSelfId(): string | null {
    return this.selfId;
  }

  setGroup(chatId: string, members: FakeGroupMember[]): void {
    this.groups.set(chatId, members);
  }

  setMedia(messageId: string, entry: FakeMediaEntry): void {
    this.media.set(messageId, entry);
  }

  failReaction(messageId: string): void {
    this.failingReactions.add(messageId);
  }

  async connect(): Promise<void> {
    this.connected = true;
    this.stopped = false;
    this.connectionEvents.push("connected");
  }

  async disconnect(): Promise<void> {
    this.connected = false;
    this.connectionEvents.push("disconnected");
  }

  onMessage(
    handler: (message: IncomingMessage) => Promise<void>,
    isCommand?: (body: string) => boolean
  ): void {
    this.messageHandler = handler;
    this.isCommand = isCommand;
  }

  onClose(handler: (error: Error) => void): void {
    this.closeHandler = handler;
  }

  async stopReceiving(): Promise<void> {
    this.stopped = true;
    await Promise.all(this.inFlight);
  }

  endSession(error = new Error("Session ended")): void {
    if (!this.connected) return;
    this.connected = false;
    this.closeHandler?.(error);
  }

  async deliverMessage(input: FakeMessageInput): Promise<void> {
    if (this.stopped || !this.messageHandler) return;
    if (this.isCommand && !this.isCommand(input.body)) return;

    const message: IncomingMessage = {
      id: input.id ?? `fake-msg-${++this.messageCounter}`,
      chatId: input.chatId,
      senderId: input.senderId,
      senderName: input.senderName ?? "Usuario",
      body: input.body,
      timestamp: new Date(),
      isGroup: input.isGroup,
      groupName: input.groupName,
      hasMedia: input.hasMedia ?? false,
      mediaType: input.mediaType,
      mentionedUserIds: input.mentionedUserIds ?? [],
      quotedMessageId: input.quotedMessageId,
      quotedUserId: input.quotedUserId,
      quotedBody: input.quotedBody,
    };

    const run = this.messageHandler(message);
    this.inFlight.add(run);
    try {
      await run;
    } finally {
      this.inFlight.delete(run);
    }
  }

  toChatId(phoneNumber: string): string {
    return `${phoneNumber.replace(/\D/g, "")}@s.whatsapp.net`;
  }

  async sendText(
    chatId: string,
    text: string,
    replyToMessageId?: string
  ): Promise<void> {
    this.events.push({ kind: "text", chatId, detail: text, replyToMessageId });
    this.sentSummaries.push(`text:${chatId}:${text}`);
  }

  async sendMedia(
    chatId: string,
    filePath: string,
    caption = "",
    replyToMessageId?: string
  ): Promise<void> {
    const payload = await readFile(filePath).catch(() => undefined);
    this.events.push({
      kind: "media",
      chatId,
      detail: caption || filePath,
      replyToMessageId,
      payload,
    });
    this.sentSummaries.push(`media:${chatId}:${caption}`);
  }

  async sendSticker(
    chatId: string,
    filePath: string,
    replyToMessageId?: string
  ): Promise<void> {
    const raw = await readFile(filePath).catch(() => undefined);
    const isWebp =
      raw !== undefined &&
      raw.length >= 12 &&
      raw.toString("ascii", 0, 4) === "RIFF" &&
      raw.toString("ascii", 8, 12) === "WEBP";
    const isAnimated = /\.(mp4|webm|gif)$/i.test(filePath);
    const payload = raw && !isWebp ? await toSticker(raw, isAnimated) : raw;
    this.events.push({
      kind: "sticker",
      chatId,
      detail: filePath,
      replyToMessageId,
      payload,
    });
    this.sentSummaries.push(`sticker:${chatId}`);
  }

  async sendReaction(messageId: string, emoji: string): Promise<void> {
    if (this.failingReactions.has(messageId)) return;
    this.events.push({ kind: "reaction", chatId: messageId, detail: emoji });
    this.sentSummaries.push(`react:${messageId}:${emoji}`);
  }

  async removeParticipant(chatId: string, userId: string): Promise<void> {
    if (!chatId.endsWith("@g.us")) {
      throw new Error(`Chat is not a group: ${chatId}`);
    }
    const members = this.groups.get(chatId) ?? [];
    this.groups.set(
      chatId,
      members.filter((m) => m.userId !== userId)
    );
    this.events.push({ kind: "remove", chatId, detail: userId });
    this.sentSummaries.push(`remove:${chatId}:${userId}`);
  }

  async isGroupAdmin(chatId: string, userId: string): Promise<boolean> {
    if (!chatId.endsWith("@g.us")) {
      throw new Error(`Chat is not a group: ${chatId}`);
    }
    const members = this.groups.get(chatId) ?? [];
    return members.some((m) => m.userId === userId && m.isAdmin);
  }

  async getMediaInfo(messageId: string): Promise<MediaInfo | null> {
    const entry = this.media.get(messageId);
    if (!entry) return null;
    return { sizeBytes: entry.buffer.length, mimeType: entry.mimeType };
  }

  async downloadMedia(
    messageId: string,
    signal?: AbortSignal
  ): Promise<DownloadedMedia | null> {
    signal?.throwIfAborted();
    const entry = this.media.get(messageId);
    if (!entry) return null;
    return {
      buffer: entry.buffer,
      sizeBytes: entry.buffer.length,
      mimeType: entry.mimeType,
    };
  }
}
