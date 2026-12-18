// The boundary between a bot and a messaging backend. Everything above it sees
// refs and content; ids, addresses and protocol objects stay inside the adapter.
// Refs are plain data so a queue can store them and send after a restart.

export type LogLevel = "debug" | "info" | "warn" | "error";

// The logging shape adapters accept through their options, so a swapped-in
// adapter logs the way the app does instead of writing to the console.
export type Logger = (
  level: LogLevel,
  message: string,
  metadata?: Record<string, unknown>
) => void;

export interface ChatRef {
  readonly channel: string;
  // Opaque: only the adapter that made it reads it.
  readonly id: string;
  readonly kind: "direct" | "group";
}

export interface UserRef {
  // Stable for one person on one channel. It is not always a phone number.
  readonly id: string;
  readonly phone?: string;
  // The channel's id for a person that does not reveal their number, such as a
  // Baileys LID. It can be known alongside the phone.
  readonly privateId?: string;
}

export interface MessageRef {
  readonly chat: ChatRef;
  readonly id: string;
  // Whatever else the adapter needs to act on the message again.
  readonly token?: string;
}

export type MediaType = "image" | "video" | "audio" | "document" | "sticker";

export interface MediaRef {
  readonly message: MessageRef;
  readonly type: MediaType;
  readonly mimeType: string;
  readonly sizeBytes?: number;
  readonly fileName?: string;
  readonly seconds?: number;
  readonly token?: string;
}

export interface Referral {
  readonly sourceId?: string;
  readonly sourceUrl?: string;
  readonly headline?: string;
  readonly body?: string;
  // Ties the message to one click on the ad.
  readonly clickId?: string;
}

// What a message holds when it is more than text and a downloadable file.
export type ContentKind =
  | "contact"
  | "location"
  | "poll"
  | "reaction"
  | "view-once"
  | "unsupported";

export interface QuotedMessage {
  readonly ref: MessageRef;
  readonly sender?: UserRef;
  readonly text?: string;
  readonly media?: MediaRef;
}

export interface Message {
  readonly ref: MessageRef;
  readonly chat: ChatRef;
  readonly chatName?: string;
  readonly sender: UserRef;
  readonly senderName?: string;
  readonly timestamp: Date;
  // The body or the caption; "" when the message has neither. For a reaction,
  // the emoji, or "" when it was removed; `quoted` names the target.
  readonly text: string;
  readonly media?: MediaRef;
  readonly content?: ContentKind;
  // Set when the person pressed a button.
  readonly buttonId?: string;
  readonly mentions: readonly UserRef[];
  readonly quoted?: QuotedMessage;
  readonly forwarded?: "once" | "many";
  readonly referral?: Referral;
  // The backend delivered a message it could not decrypt or understand. A
  // readable copy may follow under the same id.
  readonly unreadable?: boolean;
  // Old messages the backend replayed when the account was linked. They are
  // for records, not for answering.
  readonly history?: boolean;
}

// What the backend knows about a person, from the account's address book and
// from the name they chose for themselves.
export interface Contact {
  readonly user: UserRef;
  readonly savedName?: string;
  readonly pushName?: string;
}

export type DeliveryStatus = "sent" | "delivered" | "read" | "failed";

export type Inbound =
  | { readonly kind: "message"; readonly message: Message }
  // Written by the account owner on their phone, not through this transport.
  | { readonly kind: "own-message"; readonly message: Message }
  | {
      readonly kind: "status";
      readonly ref: MessageRef;
      readonly status: DeliveryStatus;
    }
  // Carries only the fields the backend reported; keep what an earlier one said.
  | { readonly kind: "contact"; readonly contact: Contact }
  // Someone is typing, or recording a voice note, in a chat. Not durable: a
  // gateway delivers it once and drops it, since a late one would be wrong.
  | {
      readonly kind: "typing";
      readonly chat: ChatRef;
      readonly user: UserRef;
      readonly state: "composing" | "recording" | "paused";
    }
  // "ended" means the session is gone for good and the process must restart.
  | {
      readonly kind: "session";
      readonly state: "open" | "reconnecting" | "ended";
      readonly reason?: string;
    };

export interface FileInput {
  // A path, or the bytes themselves.
  readonly source: string | Uint8Array;
  readonly mimeType?: string;
  readonly name?: string;
}

export interface Button {
  readonly id: string;
  readonly title: string;
}

export type Outgoing =
  | {
      readonly kind: "text";
      readonly text: string;
      readonly mentions?: readonly UserRef[];
    }
  | {
      readonly kind: "image" | "document";
      readonly file: FileInput;
      readonly caption?: string;
    }
  | {
      readonly kind: "video";
      readonly file: FileInput;
      readonly caption?: string;
      readonly gif?: boolean;
    }
  | {
      readonly kind: "audio";
      readonly file: FileInput;
      readonly voice?: boolean;
    }
  // The file is already a WhatsApp sticker (WebP); adapters do not convert.
  | { readonly kind: "sticker"; readonly file: FileInput }
  | {
      readonly kind: "buttons";
      readonly text: string;
      readonly buttons: readonly Button[];
    }
  | {
      readonly kind: "template";
      readonly name: string;
      readonly language: string;
      readonly values: readonly string[];
    };

export type OutgoingKind = Outgoing["kind"];

export type SendOutcome =
  | { readonly kind: "sent"; readonly ref: MessageRef }
  // "transient": nothing was sent, try again. "permanent": do not.
  // "ambiguous": the backend may have sent it.
  | {
      readonly kind: "transient" | "permanent" | "ambiguous";
      readonly reason: string;
    };

export interface SendOptions {
  // The same for every attempt at one message. A backend that can remember it
  // sends the message at most once; the others ignore it.
  readonly key?: string;
}

export interface DownloadedMedia {
  readonly data: Buffer;
  readonly mimeType: string;
}

export interface Reactions {
  react(ref: MessageRef, emoji: string): Promise<void>;
}

export interface GroupMember {
  readonly user: UserRef;
  readonly isAdmin: boolean;
}

export interface GroupAdmin {
  // All three reject for a chat that is not a group.
  isAdmin(chat: ChatRef, user: UserRef): Promise<boolean>;
  members(chat: ChatRef): Promise<readonly GroupMember[]>;
  remove(chat: ChatRef, user: UserRef): Promise<void>;
  // Null before the session opens.
  self(): UserRef | null;
}

export interface GroupSummary {
  readonly chat: ChatRef;
  readonly name: string;
  readonly size: number;
  readonly admins: readonly UserRef[];
  readonly selfIsAdmin: boolean;
}

// Only the settings present are changed.
export interface GroupSettings {
  readonly onlyAdminsSend?: boolean;
  readonly onlyAdminsEdit?: boolean;
  readonly onlyAdminsAdd?: boolean;
  readonly joinApproval?: boolean;
}

export type MemberAction = "add" | "remove" | "promote" | "demote";

export type MemberOutcome =
  | { readonly user: UserRef; readonly ok: true }
  | { readonly user: UserRef; readonly ok: false; readonly reason: string };

// Every call rejects when the backend refuses it. All but list() and create()
// also reject for a chat that is not a group.
export interface GroupManagement {
  // The groups the account is in.
  list(): Promise<readonly GroupSummary[]>;
  create(name: string, members: readonly UserRef[]): Promise<ChatRef>;
  rename(chat: ChatRef, name: string): Promise<void>;
  // "" clears the description.
  describe(chat: ChatRef, description: string): Promise<void>;
  // Null removes the picture.
  setPicture(chat: ChatRef, image: Uint8Array | null): Promise<void>;
  configure(chat: ChatRef, settings: GroupSettings): Promise<void>;
  // "reset" voids the earlier link. Null when the backend gives none.
  inviteLink(
    chat: ChatRef,
    options?: { readonly reset?: boolean }
  ): Promise<string | null>;
  // One outcome for each user: the backend can refuse some and not others.
  updateMembers(
    chat: ChatRef,
    users: readonly UserRef[],
    action: MemberAction
  ): Promise<readonly MemberOutcome[]>;
  leave(chat: ChatRef): Promise<void>;
}

export interface MessageEdits {
  // Removes the message for everyone. Another person's message needs the
  // account to be an admin of the group.
  revoke(ref: MessageRef): Promise<void>;
}

export interface Contacts {
  // Null when the backend does not know the number.
  phoneOf(user: UserRef, chat: ChatRef): Promise<string | null>;
  // Null when the person shows no picture to this account.
  pictureUrl?(user: UserRef): Promise<string | null>;
}

export interface Presence {
  // Shows this account as typing in the chat, or stops showing it.
  compose(chat: ChatRef, on: boolean): Promise<void>;
  // Asks to hear when the person in a direct chat types. A subscription may
  // lapse with the session, so ask again when a chat opens.
  watch(chat: ChatRef): Promise<void>;
}

export interface Transport {
  readonly channel: string;
  // The content this backend can send. send() reports the rest as permanent.
  readonly accepts: ReadonlySet<OutgoingKind>;

  // Resolves once the session can send and receive, and rejects if it cannot.
  // The sink resolves when the event is safe to acknowledge.
  start(sink: (event: Inbound) => Promise<void>): Promise<void>;
  // Stops taking events and waits for the sink calls in flight. Sending keeps
  // working until stop().
  stopReceiving(): Promise<void>;
  stop(): Promise<void>;

  // Never rejects: every failure is an outcome.
  send(
    chat: ChatRef,
    content: Outgoing,
    replyTo?: MessageRef,
    options?: SendOptions
  ): Promise<SendOutcome>;
  download(media: MediaRef, signal?: AbortSignal): Promise<DownloadedMedia>;
  // Reads an address a person typed: a phone number or the backend's chat id.
  parseChat(input: string): ChatRef | null;

  // Present only when the backend can do it.
  readonly reactions?: Reactions;
  readonly presence?: Presence;
  readonly groups?: GroupAdmin;
  readonly groupManagement?: GroupManagement;
  readonly edits?: MessageEdits;
  readonly contacts?: Contacts;
  readonly webhook?: (request: Request) => Promise<Response>;
  // Hours after a person's last message during which free-form sends work.
  readonly replyWindowHours?: number;
}
