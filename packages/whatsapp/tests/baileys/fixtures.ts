import { EventEmitter } from "node:events";
import { Boom } from "@hapi/boom";
import type {
  AnyMessageContent,
  GroupMetadata,
  MiscMessageGenerationOptions,
  ParticipantAction,
  WAMessage,
  WAMessageKey,
} from "@whiskeysockets/baileys";
import type { RawBaileysSocket } from "../../src/baileys/connection";
import type {
  BaileysSocket,
  MessagesUpsertEvent,
  SocketEvents,
} from "../../src/baileys/socket-types";
import type { Logger } from "../../src/logger";

// Tests assert on recorded events, not log output; a no-op keeps output
// clean without hiding anything the assertions would catch.
export const silentLogger: Logger = () => {};

export interface LoggedEntry {
  readonly level: string;
  readonly message: string;
  readonly metadata?: Record<string, unknown>;
}

export function recordingLogger(): { logger: Logger; entries: LoggedEntry[] } {
  const entries: LoggedEntry[] = [];
  return {
    entries,
    logger: (level, message, metadata) => {
      entries.push({ level, message, metadata });
    },
  };
}

interface FakeGroupParticipant {
  readonly userId: string;
  readonly isAdmin: boolean;
  // Set for a member of a LID-addressed group.
  readonly lid?: string;
  // False when the group list carries the LID alone.
  readonly listsPhone?: boolean;
}

interface FakeMessageInput {
  readonly chatId: string;
  readonly senderId: string;
  readonly senderName: string;
  readonly body: string;
  readonly isGroup: boolean;
  readonly mentionedUserIds?: string[];
}

const toJid = (phoneNumber: string): string => `${phoneNumber}@s.whatsapp.net`;

// Fakes the baileys WASocket at the boundary the adapter calls: no network,
// no real WhatsApp connection.
export class FakeBaileysSocket extends EventEmitter implements BaileysSocket {
  user?: { id?: string; lid?: string } = {
    id: "51900000001:1@s.whatsapp.net",
  };
  readonly events: string[] = [];
  // Group and profile calls, as the library method and its arguments.
  readonly calls: unknown[][] = [];
  // The URL to answer, or the error WhatsApp's refusal raises.
  picture: string | Error | undefined;
  readonly ev: BaileysSocket["ev"];
  lastStickerPayload?: Buffer;
  private readonly groups = new Map<string, FakeGroupParticipant[]>();
  private readonly failingReactions = new Set<string>();
  private messageCounter = 0;
  participantStatus = "200";
  readonly sends: {
    jid: string;
    content: AnyMessageContent;
    quotedId: string | undefined;
    id: string;
  }[] = [];
  private failNext = false;

  failNextSend(): void {
    this.failNext = true;
  }

  constructor() {
    super();
    this.ev = {
      on: (event, listener) => {
        this.on(event, listener);
      },
      off: (event, listener) => {
        this.off(event, listener);
      },
    };
  }

  setGroup(chatId: string, participants: FakeGroupParticipant[]): void {
    this.groups.set(chatId, participants);
  }

  failReaction(messageId: string): void {
    this.failingReactions.add(messageId);
  }

  async deliverMessage(input: FakeMessageInput): Promise<void> {
    const id = `msg-${++this.messageCounter}`;
    const mentionedJid = (input.mentionedUserIds ?? []).map(toJid);
    const raw: WAMessage = {
      key: {
        remoteJid: input.chatId,
        id,
        fromMe: false,
        participant: input.isGroup ? toJid(input.senderId) : undefined,
      },
      pushName: input.senderName,
      messageTimestamp: 1_700_000_000,
      message:
        mentionedJid.length > 0
          ? {
              extendedTextMessage: {
                text: input.body,
                contextInfo: { mentionedJid },
              },
            }
          : { conversation: input.body },
    };

    const event: MessagesUpsertEvent = { messages: [raw], type: "notify" };
    await Promise.all(
      this.listeners("messages.upsert").map((listener) => listener(event))
    );
  }

  // Delivers a caller-built WAMessage as-is, for cases deliverMessage's
  // input shape can't express (LID addressing, a non-"notify" event type).
  async deliverRaw(raw: WAMessage, type = "notify"): Promise<void> {
    const event: MessagesUpsertEvent = { messages: [raw], type };
    await Promise.all(
      this.listeners("messages.upsert").map((listener) => listener(event))
    );
  }

  // -- BaileysSocket surface used by the adapter --

  readonly signalRepository: BaileysSocket["signalRepository"] = {
    lidMapping: {
      getLIDForPN: async (pn) => {
        const member = this.members().find((p) => toJid(p.userId) === pn);
        return member?.lid ? `${member.lid}@lid` : null;
      },
      getPNForLID: async (lid) => {
        const member = this.members().find((p) => `${p.lid}@lid` === lid);
        // Baileys names a device in the jid it returns.
        return member ? `${member.userId}:0@s.whatsapp.net` : null;
      },
    },
  };

  private members(): FakeGroupParticipant[] {
    return [...this.groups.values()].flat();
  }

  readonly resendRequests: WAMessageKey[] = [];

  async requestPlaceholderResend(key: WAMessageKey): Promise<string> {
    this.resendRequests.push(key);
    return "request";
  }

  async updateMediaMessage(message: WAMessage): Promise<WAMessage> {
    return message;
  }

  // As the real socket does, delivers a sent message back as an "append".
  echoSends = false;

  async deliverHistory(
    messages: WAMessage[],
    contacts: SocketEvents["contacts.upsert"] = []
  ): Promise<void> {
    await Promise.all(
      this.listeners("messaging-history.set").map((listener) =>
        listener({ messages, contacts })
      )
    );
  }

  async deliverContacts<E extends "contacts.upsert" | "contacts.update">(
    event: E,
    entries: SocketEvents[E]
  ): Promise<void> {
    await Promise.all(
      this.listeners(event).map((listener) => listener(entries))
    );
  }

  async groupFetchAllParticipating(): Promise<Record<string, GroupMetadata>> {
    const entries = await Promise.all(
      [...this.groups.keys()].map(
        async (jid) => [jid, await this.groupMetadata(jid)] as const
      )
    );
    return Object.fromEntries(entries);
  }

  async groupCreate(
    subject: string,
    participants: string[]
  ): Promise<GroupMetadata> {
    this.calls.push(["groupCreate", subject, participants]);
    return { id: "120363000000000009@g.us" } as GroupMetadata;
  }

  async groupUpdateSubject(jid: string, subject: string): Promise<void> {
    this.calls.push(["groupUpdateSubject", jid, subject]);
  }

  async groupUpdateDescription(
    jid: string,
    description?: string
  ): Promise<void> {
    this.calls.push(["groupUpdateDescription", jid, description]);
  }

  async groupSettingUpdate(jid: string, setting: string): Promise<void> {
    this.calls.push(["groupSettingUpdate", jid, setting]);
  }

  async groupMemberAddMode(jid: string, mode: string): Promise<void> {
    this.calls.push(["groupMemberAddMode", jid, mode]);
  }

  async groupJoinApprovalMode(jid: string, mode: string): Promise<void> {
    this.calls.push(["groupJoinApprovalMode", jid, mode]);
  }

  async groupInviteCode(jid: string): Promise<string> {
    this.calls.push(["groupInviteCode", jid]);
    return "current";
  }

  async groupRevokeInvite(jid: string): Promise<string> {
    this.calls.push(["groupRevokeInvite", jid]);
    return "fresh";
  }

  async groupLeave(jid: string): Promise<void> {
    this.calls.push(["groupLeave", jid]);
  }

  async updateProfilePicture(jid: string, image: Buffer): Promise<void> {
    this.calls.push(["updateProfilePicture", jid, image.toString()]);
  }

  async sendPresenceUpdate(type: string, jid: string): Promise<void> {
    this.calls.push(["sendPresenceUpdate", type, jid]);
  }

  async presenceSubscribe(jid: string): Promise<void> {
    this.calls.push(["presenceSubscribe", jid]);
  }

  async removeProfilePicture(jid: string): Promise<void> {
    this.calls.push(["removeProfilePicture", jid]);
  }

  async profilePictureUrl(): Promise<string | undefined> {
    if (this.picture instanceof Error) throw this.picture;
    return this.picture;
  }

  async sendMessage(
    jid: string,
    content: AnyMessageContent,
    options: MiscMessageGenerationOptions = {}
  ): Promise<WAMessage | undefined> {
    if (this.failNext) {
      this.failNext = false;
      throw new Error("send failed");
    }
    const record = content as Record<string, unknown>;
    if ("react" in record) {
      const reaction = record["react"] as {
        text: string;
        key: { id?: string };
      };
      if (reaction.key.id && this.failingReactions.has(reaction.key.id)) {
        throw new Error("reaction failed");
      }
      this.events.push(`react:${jid}:${reaction.text}`);
    } else if ("text" in record) {
      this.events.push(`text:${jid}:${record["text"]}`);
    } else if ("sticker" in record) {
      this.events.push(`sticker:${jid}`);
      this.lastStickerPayload = record["sticker"] as Buffer;
    } else {
      this.events.push(`media:${jid}:${record["caption"] ?? ""}`);
    }
    const id = `out-${++this.messageCounter}`;
    this.sends.push({
      jid,
      content,
      quotedId: options.quoted?.key.id ?? undefined,
      id,
    });
    if (this.echoSends) {
      await this.deliverRaw(
        {
          key: { remoteJid: jid, id: options.messageId, fromMe: true },
          message: { conversation: "echo" },
        },
        "append"
      );
    }
    return { key: { remoteJid: jid, id, fromMe: true } };
  }

  async groupMetadata(jid: string): Promise<GroupMetadata> {
    const participants = this.groups.get(jid) ?? [];
    return {
      id: jid,
      subject: "Group",
      participants: participants.map((p) => ({
        id: p.lid ? `${p.lid}@lid` : toJid(p.userId),
        phoneNumber:
          p.lid && p.listsPhone !== false ? toJid(p.userId) : undefined,
        admin: p.isAdmin ? "admin" : null,
      })),
    } as GroupMetadata;
  }

  async groupParticipantsUpdate(
    jid: string,
    participants: string[],
    action: ParticipantAction
  ): Promise<{ status: string; jid: string }[]> {
    for (const participant of participants) {
      this.events.push(
        `${action}:${jid}:${participant.replace("@s.whatsapp.net", "")}`
      );
    }
    return participants.map((participant) => ({
      status: this.participantStatus,
      jid: participant,
    }));
  }

  async end(): Promise<void> {
    // No connection to tear down; the fake socket has nothing else to do.
  }
}

// Fakes just enough of the raw WASocket surface for manageConnection: the
// connection lifecycle events, plus the narrow BaileysSocket methods it
// forwards through ReconnectingBaileysSocket.swap.
export class FakeRawSocket extends EventEmitter implements RawBaileysSocket {
  user?: { id?: string } = { id: "51900000001@s.whatsapp.net" };
  readonly ev = {
    on: (event: string, listener: (...args: unknown[]) => void) => {
      this.on(event, listener);
    },
    off: (event: string, listener: (...args: unknown[]) => void) => {
      this.off(event, listener);
    },
  } as RawBaileysSocket["ev"];

  emitOpen(): void {
    this.emit("connection.update", { connection: "open" });
  }

  emitQr(qr: string): void {
    this.emit("connection.update", { qr });
  }

  emitClose(statusCode: number | undefined): void {
    const error =
      statusCode === undefined ? undefined : new Boom("closed", { statusCode });
    this.emit("connection.update", {
      connection: "close",
      lastDisconnect: { error },
    });
  }

  readonly signalRepository: BaileysSocket["signalRepository"] = {
    lidMapping: {
      getLIDForPN: async () => null,
      getPNForLID: async () => null,
    },
  };

  async sendMessage(): Promise<undefined> {
    return undefined;
  }

  async sendPresenceUpdate(): Promise<void> {}

  async presenceSubscribe(): Promise<void> {}

  async requestPlaceholderResend(): Promise<undefined> {
    return undefined;
  }

  async updateMediaMessage(message: WAMessage): Promise<WAMessage> {
    return message;
  }

  async groupMetadata(): Promise<never> {
    throw new Error("not used by these tests");
  }

  async groupParticipantsUpdate(): Promise<{ status: string }[]> {
    return [];
  }

  async groupFetchAllParticipating(): Promise<Record<string, never>> {
    return {};
  }

  async groupCreate(): Promise<never> {
    throw new Error("not used by these tests");
  }

  async groupUpdateSubject(): Promise<void> {}
  async groupUpdateDescription(): Promise<void> {}
  async groupSettingUpdate(): Promise<void> {}
  async groupMemberAddMode(): Promise<void> {}
  async groupJoinApprovalMode(): Promise<void> {}

  async groupInviteCode(): Promise<undefined> {
    return undefined;
  }

  async groupRevokeInvite(): Promise<undefined> {
    return undefined;
  }

  async groupLeave(): Promise<void> {}
  async updateProfilePicture(): Promise<void> {}
  async removeProfilePicture(): Promise<void> {}

  async profilePictureUrl(): Promise<undefined> {
    return undefined;
  }

  async end(): Promise<void> {}
}
