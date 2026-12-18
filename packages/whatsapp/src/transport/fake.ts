import { readFile } from "node:fs/promises";
import {
  createFakeGroupManagement,
  type FakeGroup,
  type FakeGroupChange,
  type FakeMember,
} from "./fake-groups";
import type {
  ChatRef,
  Contact,
  Contacts,
  DownloadedMedia,
  GroupAdmin,
  GroupManagement,
  Inbound,
  MediaRef,
  MediaType,
  Message,
  MessageEdits,
  MessageRef,
  Outgoing,
  OutgoingKind,
  Reactions,
  SendOutcome,
  Transport,
  UserRef,
} from "./index";

const ALL_KINDS: readonly OutgoingKind[] = [
  "text",
  "image",
  "document",
  "video",
  "audio",
  "sticker",
  "buttons",
  "template",
];

export type { FakeGroup, FakeGroupChange, FakeMember } from "./fake-groups";

export type Capability =
  | "reactions"
  | "groups"
  | "groupManagement"
  | "edits"
  | "contacts";

const SELF_PHONE = "51900000001";

export interface FakeOptions {
  readonly channel?: string;
  readonly without?: readonly Capability[];
  readonly accepts?: readonly OutgoingKind[];
  readonly replyWindowHours?: number;
}

export interface FakeInput {
  // Defaults to the sender's direct chat.
  readonly chat?: ChatRef;
  readonly chatName?: string;
  readonly from: string;
  readonly senderName?: string;
  readonly text?: string;
  readonly mentions?: readonly string[];
  readonly media?: {
    readonly type: MediaType;
    readonly mimeType: string;
    readonly data: Buffer;
  };
  readonly buttonId?: string;
  readonly quoted?: Message;
  // Written on the account owner's phone.
  readonly own?: boolean;
  readonly unreadable?: boolean;
}

export interface FakeSend {
  readonly chat: ChatRef;
  readonly content: Outgoing;
  readonly replyTo?: MessageRef;
  readonly ref: MessageRef;
  // The file's bytes, read at send time because the caller may delete it.
  readonly payload?: Buffer;
}

export type FakeAction =
  | { readonly kind: "send"; readonly send: FakeSend }
  | { readonly kind: "react"; readonly ref: MessageRef; readonly emoji: string }
  | { readonly kind: "remove"; readonly chat: ChatRef; readonly user: UserRef };

// An in-memory backend for tests and the offline REPL. A user's id is their
// phone number.
export class FakeTransport implements Transport {
  readonly channel: string;
  readonly accepts: ReadonlySet<OutgoingKind>;
  readonly replyWindowHours?: number;

  readonly reactions?: Reactions;
  readonly groups?: GroupAdmin;
  readonly groupManagement?: GroupManagement;
  readonly edits?: MessageEdits;
  readonly contacts?: Contacts;

  readonly sent: FakeSend[] = [];
  readonly reacted: { ref: MessageRef; emoji: string }[] = [];
  readonly removed: { chat: ChatRef; user: UserRef }[] = [];
  readonly revoked: MessageRef[] = [];
  readonly groupChanges: FakeGroupChange[] = [];
  // Picture URLs by user id.
  readonly pictures = new Map<string, string>();
  readonly connectionEvents: string[] = [];
  // Sends, reactions and removals in the order they happened.
  readonly log: FakeAction[] = [];

  private sink?: (event: Inbound) => Promise<void>;
  private receiving = false;
  private counter = 0;
  private nextFailure?: SendOutcome;
  private readonly inFlight = new Set<Promise<void>>();
  private readonly groupState = new Map<string, FakeGroup>();
  private readonly media = new Map<string, DownloadedMedia>();

  constructor(options: FakeOptions = {}) {
    this.channel = options.channel ?? "fake";
    this.accepts = new Set(options.accepts ?? ALL_KINDS);
    this.replyWindowHours = options.replyWindowHours;
    const has = (capability: Capability) =>
      !options.without?.includes(capability);

    if (has("reactions")) {
      this.reactions = {
        react: async (ref, emoji) => {
          this.reacted.push({ ref, emoji });
          this.log.push({ kind: "react", ref, emoji });
        },
      };
    }
    if (has("groups")) {
      this.groups = {
        isAdmin: async (chat, user) =>
          this.membersOf(chat).some(
            (member) => member.user.id === user.id && member.isAdmin
          ),
        members: async (chat) =>
          this.membersOf(chat).map(({ user, isAdmin }) => ({ user, isAdmin })),
        remove: async (chat, user) => {
          const members = this.membersOf(chat);
          if (!members.some((member) => member.user.id === user.id)) {
            throw new Error(`${user.id} is not a member of ${chat.id}`);
          }
          this.setGroup(
            chat,
            members.filter((member) => member.user.id !== user.id)
          );
          this.removed.push({ chat, user });
          this.log.push({ kind: "remove", chat, user });
        },
        self: () => this.user(SELF_PHONE),
      };
    }
    if (has("groupManagement")) {
      this.groupManagement = createFakeGroupManagement({
        groups: this.groupState,
        changes: this.groupChanges,
        chat: (name) => this.groupChat(name),
        self: this.user(SELF_PHONE),
      });
    }
    if (has("edits")) {
      this.edits = {
        revoke: async (ref) => {
          this.revoked.push(ref);
        },
      };
    }
    if (has("contacts")) {
      this.contacts = {
        phoneOf: async (user) => user.phone ?? null,
        pictureUrl: async (user) => this.pictures.get(user.id) ?? null,
      };
    }
  }

  user(phone: string): UserRef {
    return { id: phone, phone };
  }

  directChat(phone: string): ChatRef {
    return { channel: this.channel, id: phone, kind: "direct" };
  }

  groupChat(name: string): ChatRef {
    return { channel: this.channel, id: `group:${name}`, kind: "group" };
  }

  setGroup(chat: ChatRef, members: readonly FakeMember[]): void {
    const name =
      this.groupState.get(chat.id)?.name ?? chat.id.replace(/^group:/, "");
    this.groupState.set(chat.id, { chat, name, members: [...members] });
  }

  async reportTyping(
    chat: ChatRef,
    user: UserRef,
    state: "composing" | "recording" | "paused"
  ): Promise<void> {
    await this.emit({ kind: "typing", chat, user, state });
  }

  async reportContact(contact: Contact): Promise<void> {
    await this.emit({ kind: "contact", contact });
  }

  failNextSend(
    kind: "transient" | "permanent" | "ambiguous",
    reason = "fake failure"
  ): void {
    this.nextFailure = { kind, reason };
  }

  async start(sink: (event: Inbound) => Promise<void>): Promise<void> {
    this.sink = sink;
    this.receiving = true;
    this.connectionEvents.push("connected");
  }

  async stopReceiving(): Promise<void> {
    this.receiving = false;
    await Promise.allSettled(this.inFlight);
  }

  async stop(): Promise<void> {
    await this.stopReceiving();
    this.sink = undefined;
    this.connectionEvents.push("disconnected");
  }

  async endSession(reason = "Session ended"): Promise<void> {
    await this.sink?.({ kind: "session", state: "ended", reason });
  }

  // Delivers a message as a backend would and returns it, or null when the
  // transport is not taking messages.
  async receive(input: FakeInput): Promise<Message | null> {
    if (!this.sink || !this.receiving) return null;

    const chat = input.chat ?? this.directChat(input.from);
    const ref: MessageRef = { chat, id: `in-${++this.counter}` };
    let media: MediaRef | undefined;
    if (input.media) {
      const { type, mimeType, data } = input.media;
      this.media.set(ref.id, { data, mimeType });
      media = { message: ref, type, mimeType, sizeBytes: data.length };
    }
    const quoted = input.quoted;
    const message: Message = {
      ref,
      chat,
      chatName: input.chatName,
      sender: this.user(input.from),
      senderName: input.senderName,
      timestamp: new Date(),
      text: input.text ?? "",
      media,
      buttonId: input.buttonId,
      mentions: (input.mentions ?? []).map((phone) => this.user(phone)),
      quoted: quoted && {
        ref: quoted.ref,
        sender: quoted.sender,
        text: quoted.text,
        media: quoted.media,
      },
      unreadable: input.unreadable,
    };

    await this.emit({
      kind: input.own ? "own-message" : "message",
      message,
    });
    return message;
  }

  // Delivers a message a second time, as a backend does after a reconnect.
  async redeliver(message: Message): Promise<void> {
    await this.emit({ kind: "message", message });
  }

  private async emit(event: Inbound): Promise<void> {
    if (!this.sink || !this.receiving) return;
    const run = this.sink(event);
    this.inFlight.add(run);
    try {
      await run;
    } finally {
      this.inFlight.delete(run);
    }
  }

  async send(
    chat: ChatRef,
    content: Outgoing,
    replyTo?: MessageRef
  ): Promise<SendOutcome> {
    const failure = this.nextFailure;
    this.nextFailure = undefined;
    if (failure) return failure;
    if (!this.accepts.has(content.kind)) {
      return { kind: "permanent", reason: `cannot send ${content.kind}` };
    }

    let payload: Buffer | undefined;
    if ("file" in content) {
      const { source } = content.file;
      try {
        payload =
          typeof source === "string"
            ? await readFile(source)
            : Buffer.from(source);
      } catch {
        return { kind: "permanent", reason: "cannot read the file" };
      }
    }
    const ref: MessageRef = { chat, id: `out-${++this.counter}` };
    const send = { chat, content, replyTo, ref, payload };
    this.sent.push(send);
    this.log.push({ kind: "send", send });
    return { kind: "sent", ref };
  }

  async download(
    media: MediaRef,
    signal?: AbortSignal
  ): Promise<DownloadedMedia> {
    signal?.throwIfAborted();
    const entry = this.media.get(media.message.id);
    if (!entry) throw new Error(`No media for ${media.message.id}`);
    return entry;
  }

  parseChat(input: string): ChatRef | null {
    if (input.startsWith("group:")) {
      return this.groupChat(input.slice("group:".length));
    }
    const phone = input.replace(/[\s+()-]/g, "");
    return /^\d{7,15}$/.test(phone) ? this.directChat(phone) : null;
  }

  private membersOf(chat: ChatRef): FakeMember[] {
    if (chat.kind !== "group") throw new Error("Chat is not a group");
    return this.groupState.get(chat.id)?.members ?? [];
  }
}
