import {
  isJidGroup,
  proto,
  type GroupParticipant,
  type WAMessage,
} from "@whiskeysockets/baileys";
import type {
  ChatRef,
  Contacts,
  DownloadedMedia,
  GroupAdmin,
  Inbound,
  Logger,
  MediaRef,
  MessageRef,
  Outgoing,
  Reactions,
  SendOutcome,
  Transport,
  UserRef,
} from "@bot-whatsapp/transport";
import { findMember, phoneJid } from "./group-members";
import {
  chatRef,
  isConversation,
  messageKey,
  messageRef,
  toMessage,
  userRef,
} from "./inbound";
import { buildQuotedMessage, extractContextInfo } from "./message-content";
import { normalizePhoneNumber, toJid } from "./message-mapping";
import type { MessageStore } from "./message-store";
import { ACCEPTED, sendFailure, toContent } from "./outbound";
import type { BaileysConnection } from "./session";
import type {
  BaileysSocket,
  MediaDownloader,
  MessagesUpsertEvent,
} from "./socket-types";

const CHAT_ID_HOSTS = /@(s\.whatsapp\.net|g\.us|lid)$/;
const GROUP_INFO_TTL_MS = 10 * 60_000;

export interface BaileysTransportDeps {
  readonly channel: string;
  readonly connection: BaileysConnection;
  readonly socket: BaileysSocket;
  readonly downloadContent: MediaDownloader;
  readonly logger: Logger;
  // Keeps the originals that a quoted reply embeds.
  readonly store: MessageStore;
}

export class BaileysTransport implements Transport {
  readonly channel: string;
  readonly accepts = ACCEPTED;

  private sink?: (event: Inbound) => Promise<void>;
  private listener?: (event: MessagesUpsertEvent) => Promise<void>;
  private readonly inFlight = new Set<Promise<void>>();
  private readonly groupInfo = new Map<
    string,
    { name: string; members: GroupParticipant[]; at: number }
  >();

  constructor(private readonly deps: BaileysTransportDeps) {
    this.channel = deps.channel;
  }

  async start(sink: (event: Inbound) => Promise<void>): Promise<void> {
    const { connection, socket } = this.deps;
    this.sink = sink;
    this.listener = (event) => this.receive(event);
    socket.ev.on("messages.upsert", this.listener);
    connection.onState?.((state) => {
      void this.emit({ kind: "session", state });
    });
    connection.onClose((error) => {
      void this.emit({
        kind: "session",
        state: "ended",
        reason: error.message,
      });
    });

    try {
      await connection.connect();
    } catch (error) {
      await this.stopReceiving();
      throw error;
    }
  }

  async stopReceiving(): Promise<void> {
    if (this.listener) {
      this.deps.socket.ev.off("messages.upsert", this.listener);
      this.listener = undefined;
    }
    await Promise.all(this.inFlight);
  }

  async stop(): Promise<void> {
    await this.stopReceiving();
    this.sink = undefined;
    await this.deps.connection.disconnect();
  }

  async send(
    chat: ChatRef,
    content: Outgoing,
    replyTo?: MessageRef
  ): Promise<SendOutcome> {
    if (chat.channel !== this.channel) {
      return { kind: "permanent", reason: "the chat is on another channel" };
    }
    let message;
    try {
      message = await toContent(content);
    } catch (error) {
      return {
        kind: "permanent",
        reason: error instanceof Error ? error.message : String(error),
      };
    }

    try {
      const sent = await this.deps.socket.sendMessage(chat.id, message, {
        quoted: replyTo && this.original(replyTo),
      });
      if (!sent?.key.id) {
        return { kind: "ambiguous", reason: "WhatsApp returned no message" };
      }
      this.deps.store.record(sent);
      return { kind: "sent", ref: messageRef(chat, sent.key) };
    } catch (error) {
      return sendFailure(error);
    }
  }

  async download(
    media: MediaRef,
    signal?: AbortSignal
  ): Promise<DownloadedMedia> {
    signal?.throwIfAborted();
    if (!media.token) throw new Error("The media ref has no content");
    const data = await this.deps.downloadContent({
      key: messageKey(media.message),
      message: proto.Message.decode(Buffer.from(media.token, "base64")),
    });
    signal?.throwIfAborted();
    return { data, mimeType: media.mimeType };
  }

  parseChat(input: string): ChatRef | null {
    const text = input.trim();
    if (CHAT_ID_HOSTS.test(text)) return chatRef(this.channel, text);
    const phone = text.replace(/[\s+()-]/g, "");
    return /^\d{7,15}$/.test(phone)
      ? chatRef(this.channel, toJid(phone))
      : null;
  }

  readonly reactions: Reactions = {
    react: async (ref, emoji) => {
      await this.deps.socket.sendMessage(ref.chat.id, {
        react: { text: emoji, key: this.original(ref).key },
      });
    },
  };

  readonly groups: GroupAdmin = {
    isAdmin: async (chat, user) => {
      const member = await this.member(await this.members(chat), user);
      return member?.admin === "admin" || member?.admin === "superadmin";
    },
    remove: async (chat, user) => {
      const member = await this.member(await this.members(chat), user);
      const [result] = await this.deps.socket.groupParticipantsUpdate(
        chat.id,
        [member?.id ?? user.id],
        "remove"
      );
      // A refusal for one participant resolves with its error code.
      if (result && result.status !== "200") {
        throw new Error(`WhatsApp refused the removal: ${result.status}`);
      }
    },
    self: () => {
      const id = this.deps.socket.user?.id;
      return id ? userRef(toJid(id)) : null;
    },
  };

  readonly contacts: Contacts = {
    phoneOf: async (user, chat) => {
      if (user.phone) return user.phone;
      const members = chat.kind === "group" ? await this.members(chat) : [];
      const jid = await phoneJid(this.deps.socket, members, user.id);
      return jid.endsWith("@lid") ? null : normalizePhoneNumber(jid);
    },
  };

  private async members(chat: ChatRef): Promise<readonly GroupParticipant[]> {
    if (!isJidGroup(chat.id)) {
      throw new Error("The chat is not a group");
    }
    return (await this.deps.socket.groupMetadata(chat.id)).participants;
  }

  private member(
    members: readonly GroupParticipant[],
    user: UserRef
  ): Promise<GroupParticipant | undefined> {
    return findMember(
      this.deps.socket,
      members,
      user.phone ?? normalizePhoneNumber(user.id)
    );
  }

  // Baileys quotes and reacts with the full original; a stub still names a
  // message this process never saw.
  private original(ref: MessageRef): WAMessage {
    return (
      this.deps.store.get(ref.id) ?? {
        key: messageKey(ref),
        message: { conversation: "" },
      }
    );
  }

  private async emit(event: Inbound): Promise<void> {
    try {
      await this.sink?.(event);
    } catch (error) {
      this.deps.logger("error", "WhatsApp event processing failed", {
        event: "whatsapp_event_processing_failed",
        kind: event.kind,
        messageId: "message" in event ? event.message.ref.id : undefined,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  private async receive({ messages, type }: MessagesUpsertEvent) {
    // History sync and this process's own sends arrive as other types.
    if (type !== "notify") return;

    const handled = messages.map((raw) => {
      this.deps.store.record(raw);
      const quoted = buildQuotedMessage(
        raw.key.remoteJid ?? "",
        extractContextInfo(raw.message)
      );
      if (quoted) this.deps.store.recordIfAbsent(quoted);
      if (!isConversation(raw)) return undefined;

      const run = this.deliver(raw);
      this.inFlight.add(run);
      void run.finally(() => this.inFlight.delete(run));
      return run;
    });
    await Promise.all(handled);
  }

  private async deliver(raw: WAMessage): Promise<void> {
    try {
      const message = await toMessage(
        this.deps.socket,
        this.channel,
        raw,
        await this.group(raw.key.remoteJid ?? "")
      );
      await this.emit({
        kind: raw.key.fromMe ? "own-message" : "message",
        message,
      });
    } catch (error) {
      this.deps.logger("error", "WhatsApp message processing failed", {
        event: "whatsapp_message_processing_failed",
        messageId: raw.key.id,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  // Cached so most messages cost no request. Only the name and the members'
  // phone numbers are read from it; admin checks ask again.
  private async group(jid: string) {
    if (!isJidGroup(jid)) return undefined;
    const cached = this.groupInfo.get(jid);
    if (cached && Date.now() - cached.at < GROUP_INFO_TTL_MS) return cached;
    try {
      const metadata = await this.deps.socket.groupMetadata(jid);
      const info = {
        name: metadata.subject,
        members: metadata.participants,
        at: Date.now(),
      };
      this.groupInfo.set(jid, info);
      return info;
    } catch {
      // The message is still useful without its group's name.
      return undefined;
    }
  }
}
