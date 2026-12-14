export type LogLevel = "debug" | "info" | "warn" | "error";

// The logging shape adapters accept through their options, so a swapped-in
// adapter logs the same way the app's own code does instead of writing to
// the console directly.
export type Logger = (
  level: LogLevel,
  message: string,
  metadata?: Record<string, unknown>
) => void;

// Used when an adapter is built without a logger (e.g. a package's own
// tests, or standalone use outside the app), so behavior stays sensible
// without depending on the app's logger.
export const consoleLogger: Logger = (level, message, metadata) => {
  const entry = {
    timestamp: new Date().toISOString(),
    level,
    message,
    ...metadata,
  };
  const serialized = JSON.stringify(entry);
  if (level === "error") console.error(serialized);
  else console.log(serialized);
};

// Masks a phone number or JID so logs and owner alerts keep at most the last
// four digits.
export function redactPhone(value: string): string {
  const digits = value.replace(/\D/g, "");
  if (digits.length <= 4) return "****";
  return `***${digits.slice(-4)}`;
}

// Extracts an error name/code without quoting arbitrary error messages that
// could echo user input or credentials.
export function redactError(error: unknown): string {
  if (error instanceof Error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === "string" || typeof code === "number"
      ? `${error.name} (${String(code)})`
      : error.name;
  }
  return typeof error;
}

// Receives the payload of a pairing QR code. The payload is a credential:
// whoever scans it links their WhatsApp to the bot, so an adapter never
// logs it and only hands it to this callback.
export type QrHandler = (qr: string) => void;

// A failing handler must not break the connection it is watching. Only the
// error's class is logged: its message could quote the payload.
export function deliverQr(
  qr: string,
  onQr: QrHandler | undefined,
  logger: Logger
): void {
  try {
    onQr?.(qr);
  } catch (error) {
    logger("error", "Could not show the QR code", {
      event: "whatsapp_qr_failed",
      errorType: error instanceof Error ? error.name : typeof error,
    });
  }
}

export type MediaType = "image" | "video" | "audio" | "document";

// The shape an adapter delivers to onMessage. Chat and sender ids are opaque
// strings in whatever format the underlying library uses; app code never
// parses or builds them itself, except through toChatId.
export interface IncomingMessage {
  readonly id: string;
  readonly chatId: string;
  readonly senderId: string;
  readonly senderName: string;
  readonly body: string;
  readonly timestamp: Date;
  readonly isGroup: boolean;
  readonly groupName?: string;
  readonly hasMedia: boolean;
  readonly mediaType?: MediaType;
  readonly mentionedUserIds: string[];
  readonly quotedMessageId?: string;
  readonly quotedUserId?: string;
  readonly quotedBody?: string;
}

export interface MediaInfo {
  readonly sizeBytes: number;
  readonly mimeType: string;
}

export interface DownloadedMedia extends MediaInfo {
  readonly buffer: Buffer;
}

export interface AddressMapper {
  // Maps a bare phone number (digits only) to the chat id used to message
  // that person directly. The mapping is transport-specific: it is the only
  // place app code turns a phone number into a chat id.
  toChatId(phoneNumber: string): string;
}

export interface TextSender {
  sendText(
    chatId: string,
    text: string,
    replyToMessageId?: string
  ): Promise<void>;

  // A reaction is decoration, so a failure is logged instead of thrown.
  sendReaction(messageId: string, emoji: string): Promise<void>;
}

export interface MediaSender {
  sendMedia(
    chatId: string,
    filePath: string,
    caption?: string,
    replyToMessageId?: string,
    sendAudioAsVoice?: boolean,
    sendVideoAsGif?: boolean
  ): Promise<void>;

  sendSticker(
    chatId: string,
    filePath: string,
    replyToMessageId?: string
  ): Promise<void>;
}

export interface GroupModeration {
  removeParticipant(chatId: string, userId: string): Promise<void>;
  isGroupAdmin(chatId: string, userId: string): Promise<boolean>;
  // Returns the connected bot's own user id, or null before login.
  getSelfId(): string | null;
}

export interface MediaTransfer {
  // Null means the message has no media. Reads the size and type the message
  // already carries, without downloading the file.
  getMediaInfo(messageId: string): Promise<MediaInfo | null>;

  downloadMedia(
    messageId: string,
    signal?: AbortSignal
  ): Promise<DownloadedMedia | null>;
}

export interface SessionLifecycle {
  // Authenticates and opens the connection. Resolves once the session is
  // ready to send and receive.
  connect(): Promise<void>;

  // `isCommand` lets the app skip an adapter's own, often expensive,
  // message conversion for text that will never be handled anyway. Adapters
  // hold no command-parsing logic of their own; without it, every message
  // is converted and delivered.
  onMessage(
    handler: (message: IncomingMessage) => Promise<void>,
    isCommand?: (body: string) => boolean
  ): void;

  // `handler` runs when the session ends for good after connect() resolved
  // (revoked, replaced, or lost beyond recovery); the app must restart the
  // process. Never after disconnect(); an earlier failure rejects connect().
  // It may run a moment late, after the adapter's own cleanup.
  onClose(handler: (error: Error) => void): void;

  // Stops taking new messages and waits for handlers already running.
  stopReceiving(): Promise<void>;

  disconnect(): Promise<void>;
}

// Every method rejects on failure; none reports failure through its return
// value, except sendReaction (logged, not thrown) and the null-returning
// lookups noted above.
export type MessageSender = AddressMapper &
  TextSender &
  MediaSender &
  GroupModeration &
  MediaTransfer;

export type WhatsAppTransport = SessionLifecycle & MessageSender;
