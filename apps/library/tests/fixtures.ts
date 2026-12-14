import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Bot } from "@bot-whatsapp/core";
import type {
  ChatRef,
  DownloadedMedia,
  Inbound,
  MediaRef,
  MediaType,
  Message,
} from "@bot-whatsapp/transport";
import { FakeTransport as SharedFakeTransport } from "@bot-whatsapp/transport/fake";
import type { Logger, LogLevel } from "@bot-whatsapp/whatsapp";
import { openDatabase } from "@bot-whatsapp/whatsapp/sqlite";
import type { CommandDeps } from "../src/application/command-deps";
import { createLibraryModule } from "../src/application/commands";
import { createLibraryHooks } from "../src/application/hooks";
import { COMPLETE_EMOJI } from "../src/config/constants";
import type { AttendanceStore } from "../src/application/ports/attendance-store";
import type { EventLog } from "../src/application/ports/event-log";
import type {
  DownloadedImage,
  ImageDownloader,
  PhotoStorage,
} from "../src/application/ports/photo-storage";
import type {
  AttendanceAction,
  AttendanceEvent,
  AttendanceRecord,
  OpeningPhoto,
} from "../src/domain/attendance";

export const OWNER_PHONE = "51900000000";
export const LIBRARIAN_PHONE = "51911111111";
export const GROUP_CHAT: ChatRef = {
  channel: "fake",
  id: "group:biblioteca",
  kind: "group",
};

// A bot answers a message id once, so a test that sends two gives each its own.
export function makeMessage({
  id = "msg-1",
  senderPhone = LIBRARIAN_PHONE,
  ...overrides
}: Partial<Message> & { id?: string; senderPhone?: string } = {}): Message {
  const chat = overrides.chat ?? GROUP_CHAT;
  return {
    ref: { chat, id },
    chat,
    chatName: "Biblioteca",
    sender: { id: senderPhone, phone: senderPhone },
    senderName: "Ana",
    text: "",
    timestamp: new Date("2025-03-10T14:00:00Z"),
    mentions: [],
    ...overrides,
  };
}

export function makeAttachmentMessage(
  text: string,
  type: MediaType = "image"
): Message {
  const message = makeMessage({ text });
  return {
    ...message,
    media: { message: message.ref, type, mimeType: "image/jpeg" },
  };
}

export const makePhotoMessage = (text: string): Message =>
  makeAttachmentMessage(text);

export interface LogEntry {
  readonly level: LogLevel;
  readonly message: string;
  readonly metadata?: Record<string, unknown>;
}

export function recordingLogger(): { log: Logger; entries: LogEntry[] } {
  const entries: LogEntry[] = [];
  return {
    entries,
    log: (level, message, metadata) => {
      entries.push({ level, message, metadata });
    },
  };
}

// The shared fake, plus what these tests need: media attached to a message a
// test builds itself, dropped downloads, and the order of lifecycle calls.
export class FakeTransport extends SharedFakeTransport {
  readonly events: string[] = [];
  downloadAttempts = 0;
  private stopping = false;
  private downloadFailures = 0;
  private readonly attached = new Map<string, DownloadedMedia>();
  private deliverTo?: (event: Inbound) => Promise<void>;

  get texts(): { chatId: string; text: string }[] {
    return this.sent.flatMap(({ chat, content }) =>
      content.kind === "text" ? [{ chatId: chat.id, text: content.text }] : []
    );
  }

  get images(): { chatId: string; caption?: string; content: string }[] {
    return this.sent.flatMap(({ chat, content, payload }) =>
      content.kind === "image"
        ? [
            {
              chatId: chat.id,
              caption: content.caption,
              content: String(payload),
            },
          ]
        : []
    );
  }

  get emojis(): { messageId: string; emoji: string }[] {
    return this.reacted.map(({ ref, emoji }) => ({
      messageId: ref.id,
      emoji,
    }));
  }

  override async start(sink: (event: Inbound) => Promise<void>): Promise<void> {
    this.events.push("start");
    this.deliverTo = sink;
    await super.start(sink);
  }

  override async stopReceiving(): Promise<void> {
    // stop() calls this too; only the caller's own calls are recorded.
    if (!this.stopping) this.events.push("stopReceiving");
    this.deliverTo = undefined;
    await super.stopReceiving();
  }

  override async stop(): Promise<void> {
    this.events.push("stop");
    this.stopping = true;
    await super.stop();
    this.stopping = false;
  }

  attachMedia(messageId: string, content: string): void {
    this.attached.set(messageId, {
      data: Buffer.from(content),
      mimeType: "image/jpeg",
    });
  }

  failNextDownloads(count: number): void {
    this.downloadFailures = count;
  }

  override async download(media: MediaRef): Promise<DownloadedMedia> {
    this.downloadAttempts++;
    if (this.downloadFailures > 0) {
      this.downloadFailures--;
      throw new Error("connection closed");
    }
    return this.attached.get(media.message.id) ?? super.download(media);
  }

  // Delivers a message the test built, keeping the ref it chose.
  async deliver(message: Message): Promise<void> {
    await this.deliverTo?.({ kind: "message", message });
  }
}

export class FakeAttendanceStore implements AttendanceStore {
  // What the app recorded, apart from what a test seeded.
  readonly records: AttendanceRecord[] = [];
  readonly librarians = new Map<string, string>();
  private readonly seeded: AttendanceRecord[] = [];
  failReads = false;
  failLibrarianLookups = false;
  failRecords = false;
  readAttempts = 0;
  recordAttempts = 0;
  private readFailures = 0;

  async record(entry: AttendanceRecord): Promise<void> {
    this.recordAttempts++;
    if (this.failRecords) throw new Error("database down");
    this.records.push(entry);
    this.seeded.push(entry);
  }

  // The next `count` reads fail, then reads work again.
  failNextReads(count: number): void {
    this.readFailures = count;
  }

  private read(): void {
    this.readAttempts++;
    if (this.readFailures > 0) {
      this.readFailures--;
      throw new Error("database down");
    }
  }

  // Test setup, not a call the app makes.
  seed(entry: AttendanceRecord): void {
    this.seeded.push(entry);
  }

  async latest(action: AttendanceAction): Promise<AttendanceEvent | null> {
    this.read();
    if (this.failReads) throw new Error("database down");
    const matching = this.seeded
      .filter((entry) => entry.action === action)
      .sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime());
    return matching[0] ?? null;
  }

  async openingsBetween(from: Date, to: Date): Promise<OpeningPhoto[]> {
    this.read();
    if (this.failReads) throw new Error("database down");
    return this.seeded
      .filter(
        (entry) =>
          entry.action === "open" &&
          entry.timestamp >= from &&
          entry.timestamp <= to
      )
      .sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime());
  }

  async librarianName(managerNumber: string): Promise<string | null> {
    this.read();
    if (this.failLibrarianLookups) throw new Error("database down");
    return this.librarians.get(managerNumber) ?? null;
  }
}

class FakePhotoStorage implements PhotoStorage {
  readonly uploads: { managerNumber: string; content: string }[] = [];
  fail = false;

  async upload(managerNumber: string, photo: Buffer): Promise<string> {
    if (this.fail) throw new Error("storage down");
    this.uploads.push({ managerNumber, content: photo.toString() });
    return `https://files.example/${managerNumber}/${this.uploads.length}.jpg`;
  }
}

// Serves image content by URL from memory as files, as the photo store does.
export class FakeImageDownloader implements ImageDownloader {
  readonly contents = new Map<string, string>();
  readonly files: string[] = [];
  attempts = 0;
  private failures = 0;
  private counter = 0;

  // The next `count` downloads fail, then downloads work again.
  failNext(count: number): void {
    this.failures = count;
  }

  async download(url: string): Promise<DownloadedImage> {
    this.attempts++;
    if (this.failures > 0) {
      this.failures--;
      throw new Error("connection reset");
    }
    const content = this.contents.get(url);
    if (content === undefined) throw new Error(`no image at ${url}`);

    const directory = await mkdtemp(join(tmpdir(), "library-test-"));
    const filePath = join(directory, `image-${this.counter++}.jpg`);
    await writeFile(filePath, content);
    this.files.push(filePath);

    return { filePath };
  }
}

class FakeEventLog implements EventLog {
  readonly usages: Parameters<EventLog["commandUsed"]>[0][] = [];
  readonly failures: Parameters<EventLog["failed"]>[0][] = [];
  failWrites = false;

  async commandUsed(entry: Parameters<EventLog["commandUsed"]>[0]) {
    if (this.failWrites) throw new Error("database down");
    this.usages.push(entry);
  }

  async failed(entry: Parameters<EventLog["failed"]>[0]) {
    if (this.failWrites) throw new Error("database down");
    this.failures.push(entry);
  }
}

export interface World {
  readonly transport: FakeTransport;
  readonly attendance: FakeAttendanceStore;
  readonly photos: FakePhotoStorage;
  readonly images: FakeImageDownloader;
  readonly events: FakeEventLog;
  readonly logs: LogEntry[];
  readonly deps: CommandDeps;
  clock: Date;
}

export function makeWorld(): World {
  const transport = new FakeTransport();
  const attendance = new FakeAttendanceStore();
  const photos = new FakePhotoStorage();
  const images = new FakeImageDownloader();
  const events = new FakeEventLog();
  const { log, entries } = recordingLogger();
  const world: World = {
    transport,
    attendance,
    photos,
    images,
    events,
    logs: entries,
    clock: new Date(2025, 2, 10, 9, 5),
    deps: {
      media: transport,
      attendance,
      photos,
      images,
      log,
      now: () => world.clock,
    },
  };
  return world;
}

// The library as the container wires it, over the fakes. `deliver` resolves
// once the bot has answered.
export async function startLibrary(world: World, prefix = "!") {
  const bot = new Bot({
    transport: world.transport,
    db: openDatabase(":memory:"),
    log: world.deps.log,
    prefix,
    modules: [createLibraryModule(world.deps)],
    hooks: createLibraryHooks(world.events, prefix, world.deps.now),
    reactions: { done: COMPLETE_EMOJI },
  });
  await bot.start(() => {});
  return {
    bot,
    async deliver(message: Message): Promise<void> {
      await world.transport.deliver(message);
      await bot.idle();
    },
  };
}
