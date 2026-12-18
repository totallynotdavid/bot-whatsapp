import {
  generateMessageIDV2,
  isJidGroup,
  proto,
  type AnyMessageContent,
  type GroupParticipant,
  type MiscMessageGenerationOptions,
  type WAMessage,
} from "@whiskeysockets/baileys";
import type { Boom } from "@hapi/boom";
import type {
  ChatRef,
  Contacts,
  DownloadedMedia,
  GroupAdmin,
  GroupManagement,
  Inbound,
  Logger,
  MediaRef,
  MessageEdits,
  MessageRef,
  Outgoing,
  Presence,
  Reactions,
  SendOutcome,
  Transport,
  UserRef,
} from "../transport";
import {
  chatRef,
  normalizePhoneNumber,
  parseChat,
  toJid,
  WEB_ACCEPTS,
} from "../transport/whatsapp-web";
import { toContact } from "./contacts";
import { createGroupManagement } from "./group-management";
import { findMember, phoneJid } from "./group-members";
import {
  isConversation,
  messageKey,
  messageRef,
  resolveUser,
  sourceOf,
  toMessage,
  userRef,
  withPrivateId,
} from "./inbound";
import { buildQuotedMessage, extractContextInfo } from "./message-content";
import type { MessageStore } from "./message-store";
import { sendFailure, toContent } from "./outbound";
import { OwnSends } from "./own-sends";
import { ResendTracker } from "./resend";
import type { BaileysConnection } from "./session";
import type {
  BaileysSocket,
  MediaDownloader,
  SocketEvents,
  SocketListener,
} from "./socket-types";

const GROUP_INFO_TTL_MS = 10 * 60_000;
// The codes for "no picture set" and "hidden by the person's privacy settings".
// Baileys reports "available" and "unavailable" too; only these show in a chat.
const TYPING_STATES: Partial<
  Record<string, "composing" | "recording" | "paused">
> = { composing: "composing", recording: "recording", paused: "paused" };
const NO_VISIBLE_PICTURE = new Set<unknown>([404, 401]);

export interface BaileysTransportDeps {
  readonly channel: string;
  readonly connection: BaileysConnection;
  readonly socket: BaileysSocket;
  readonly downloadContent: MediaDownloader;
  readonly logger: Logger;
  // Keeps the originals that a quoted reply embeds.
  readonly store: MessageStore;
  // A message this returns true for is dropped before anything is kept.
  readonly ignore?: (source: { chat: ChatRef; user: UserRef }) => boolean;
}

export class BaileysTransport implements Transport {
  readonly channel: string;
  readonly accepts = WEB_ACCEPTS;

  private sink?: (event: Inbound) => Promise<void>;
  private listeners?: {
    upsert: SocketListener<"messages.upsert">;
    history: SocketListener<"messaging-history.set">;
    contacts: SocketListener<"contacts.upsert">;
    updates: SocketListener<"contacts.update">;
    presence: SocketListener<"presence.update">;
  };
  private history = Promise.resolve();
  readonly groupManagement: GroupManagement;
  private readonly ownSends = new OwnSends();
  private readonly resends: ResendTracker;
  private readonly inFlight = new Set<Promise<void>>();
  private readonly groupInfo = new Map<
    string,
    { name: string; members: GroupParticipant[]; at: number }
  >();

  constructor(private readonly deps: BaileysTransportDeps) {
    this.channel = deps.channel;
    this.resends = new ResendTracker(deps.socket, deps.logger);
    this.groupManagement = createGroupManagement(
      deps.channel,
      deps.socket,
      (jid) => this.groupInfo.delete(jid)
    );
  }

  async start(sink: (event: Inbound) => Promise<void>): Promise<void> {
    const { connection, socket } = this.deps;
    this.sink = sink;
    this.listeners = {
      upsert: (event) => this.track(this.receive(event)),
      history: (event) => this.receiveHistory(event),
      contacts: (entries) => this.track(this.reportContacts(entries)),
      updates: (entries) => this.track(this.reportContacts(entries)),
      presence: (update) => this.track(this.reportPresence(update)),
    };
    socket.ev.on("messages.upsert", this.listeners.upsert);
    socket.ev.on("messaging-history.set", this.listeners.history);
    socket.ev.on("contacts.upsert", this.listeners.contacts);
    socket.ev.on("contacts.update", this.listeners.updates);
    socket.ev.on("presence.update", this.listeners.presence);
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
    if (this.listeners) {
      const { ev } = this.deps.socket;
      ev.off("messages.upsert", this.listeners.upsert);
      ev.off("messaging-history.set", this.listeners.history);
      ev.off("contacts.upsert", this.listeners.contacts);
      ev.off("contacts.update", this.listeners.updates);
      ev.off("presence.update", this.listeners.presence);
      this.listeners = undefined;
    }
    this.resends.stop();
    await this.history;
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
      const sent = await this.sendOwn(chat.id, message, {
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
    return parseChat(this.channel, input);
  }

  readonly reactions: Reactions = {
    react: async (ref, emoji) => {
      await this.sendOwn(ref.chat.id, {
        react: { text: emoji, key: this.original(ref).key },
      });
    },
  };

  readonly presence: Presence = {
    compose: (chat, on) =>
      this.deps.socket.sendPresenceUpdate(on ? "composing" : "paused", chat.id),
    watch: (chat) => this.deps.socket.presenceSubscribe(chat.id),
  };

  readonly groups: GroupAdmin = {
    isAdmin: async (chat, user) => {
      const member = await this.member(await this.members(chat), user);
      return member?.admin === "admin" || member?.admin === "superadmin";
    },
    members: async (chat) => {
      const participants = await this.members(chat);
      return Promise.all(
        participants.map(async (member) => ({
          user: withPrivateId(
            await resolveUser(
              this.deps.socket,
              member.id,
              member.phoneNumber,
              participants
            ),
            member.id,
            member.lid
          ),
          isAdmin: member.admin === "admin" || member.admin === "superadmin",
        }))
      );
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

  readonly edits: MessageEdits = {
    revoke: async (ref) => {
      const key = messageKey(ref);
      // Only a token says someone else wrote it. A ref rebuilt from a stored
      // id names a message this number sent.
      await this.sendOwn(ref.chat.id, {
        delete: ref.token ? key : { ...key, fromMe: true },
      });
    },
  };

  readonly contacts: Contacts = {
    pictureUrl: async (user) => {
      try {
        const url = await this.deps.socket.profilePictureUrl(user.id, "image");
        return url ?? null;
      } catch (error) {
        if (NO_VISIBLE_PICTURE.has((error as Boom).data)) return null;
        throw error;
      }
    },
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

  private async reportPresence(
    update: SocketEvents["presence.update"]
  ): Promise<void> {
    const chat = chatRef(this.channel, update.id);
    for (const [jid, { lastKnownPresence }] of Object.entries(
      update.presences
    )) {
      const state = TYPING_STATES[lastKnownPresence];
      if (state) {
        await this.emit({ kind: "typing", chat, user: userRef(jid), state });
      }
    }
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

  // The id is remembered before the send: Baileys can deliver the message back
  // before the send resolves.
  private async sendOwn(
    jid: string,
    content: AnyMessageContent,
    options?: MiscMessageGenerationOptions
  ): Promise<WAMessage | undefined> {
    const messageId = generateMessageIDV2(this.deps.socket.user?.id);
    this.ownSends.add(messageId);
    const sent = await this.deps.socket.sendMessage(jid, content, {
      ...options,
      messageId,
    });
    if (sent?.key.id) this.ownSends.add(sent.key.id);
    return sent;
  }

  private async accepted(raw: WAMessage): Promise<boolean> {
    return (
      !this.ownSends.has(raw.key.id ?? "") &&
      !(await this.ignored(sourceOf(this.channel, raw)))
    );
  }

  // A rule that names a phone must also match a person who arrived by their
  // private id alone.
  private async ignored(source: {
    chat: ChatRef;
    user: UserRef;
  }): Promise<boolean> {
    const { ignore, socket } = this.deps;
    if (!ignore) return false;
    const { chat, user } = source;
    if (user.phone || !user.privateId) return ignore(source);

    const known = await resolveUser(socket, user.privateId);
    return ignore({ chat, user: { ...known, privateId: user.privateId } });
  }

  // "append" carries what arrived while this device was offline.
  private async receive({ messages, type }: SocketEvents["messages.upsert"]) {
    if (type !== "notify" && type !== "append") return;

    const verdicts = await Promise.all(
      messages.map((raw) => this.accepted(raw))
    );
    const handled = messages
      .filter((_, index) => verdicts[index])
      .map((raw) => {
        this.deps.store.record(raw);
        const quoted = buildQuotedMessage(
          raw.key.remoteJid ?? "",
          extractContextInfo(raw.message)
        );
        if (quoted) this.deps.store.recordIfAbsent(quoted);
        if (!isConversation(raw)) return undefined;
        this.followUnreadable(raw);

        return this.track(this.deliver(raw));
      });
    await Promise.all(handled);
  }

  private track(run: Promise<void>): Promise<void> {
    this.inFlight.add(run);
    void run.finally(() => this.inFlight.delete(run));
    return run;
  }

  private async reportContacts(
    entries: SocketEvents["contacts.update"]
  ): Promise<void> {
    for (const entry of entries) {
      const contact = toContact(entry);
      if (!contact) continue;
      const { user } = contact;
      const chat = chatRef(this.channel, user.id);
      if (await this.ignored({ chat, user })) continue;
      await this.emit({ kind: "contact", contact });
    }
  }

  // One at a time, and not kept in the store: a full history would push out
  // the recent messages that replies and resends need.
  private receiveHistory(
    batch: SocketEvents["messaging-history.set"]
  ): Promise<void> {
    this.history = this.deliverAfter(this.history, batch);
    return this.history;
  }

  private async deliverAfter(
    previous: Promise<void>,
    { messages, contacts = [] }: SocketEvents["messaging-history.set"]
  ): Promise<void> {
    await previous;
    // Contacts first, so the messages can be shown under their names.
    await this.reportContacts(contacts);
    for (const raw of messages) {
      if (isConversation(raw) && (await this.accepted(raw))) {
        await this.deliver(raw, true);
      }
    }
  }

  private followUnreadable(raw: WAMessage): void {
    if (raw.message) this.resends.resolve(raw.key.id ?? "");
    else if (!raw.key.fromMe) this.resends.track(raw);
  }

  private async deliver(raw: WAMessage, history?: true): Promise<void> {
    try {
      const message = await toMessage(
        this.deps.socket,
        this.channel,
        raw,
        await this.group(raw.key.remoteJid ?? "")
      );
      await this.emit({
        kind: raw.key.fromMe ? "own-message" : "message",
        message: history ? { ...message, history } : message,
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
