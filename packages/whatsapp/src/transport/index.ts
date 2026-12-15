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

export interface DownloadedMedia {
  readonly data: Buffer;
  readonly mimeType: string;
}

export interface Reactions {
  react(ref: MessageRef, emoji: string): Promise<void>;
}

export interface GroupAdmin {
  // Both reject for a chat that is not a group.
  isAdmin(chat: ChatRef, user: UserRef): Promise<boolean>;
  remove(chat: ChatRef, user: UserRef): Promise<void>;
  // Null before the session opens.
  self(): UserRef | null;
}

export interface MessageEdits {
  // Removes the message for this account only.
  delete(ref: MessageRef): Promise<void>;
  // Removes it for everyone.
  revoke(ref: MessageRef): Promise<void>;
}

export interface Contacts {
  // Null when the backend does not know the number.
  phoneOf(user: UserRef, chat: ChatRef): Promise<string | null>;
  pictureUrl?(user: UserRef): Promise<string | null>;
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
    replyTo?: MessageRef
  ): Promise<SendOutcome>;
  download(media: MediaRef, signal?: AbortSignal): Promise<DownloadedMedia>;
  // Reads an address a person typed: a phone number or the backend's chat id.
  parseChat(input: string): ChatRef | null;

  // Present only when the backend can do it.
  readonly reactions?: Reactions;
  readonly groups?: GroupAdmin;
  readonly edits?: MessageEdits;
  readonly contacts?: Contacts;
  readonly webhook?: (request: Request) => Promise<Response>;
  // Hours after a person's last message during which free-form sends work.
  readonly replyWindowHours?: number;
}
