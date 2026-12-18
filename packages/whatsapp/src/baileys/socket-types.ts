import type {
  AnyMessageContent,
  BaileysEventMap,
  GroupMetadata,
  MiscMessageGenerationOptions,
  ParticipantAction,
  WAMessage,
  WAMessageKey,
} from "@whiskeysockets/baileys";

export interface MessagesUpsertEvent {
  readonly messages: WAMessage[];
  readonly type: string;
}

export interface SocketEvents {
  "messages.upsert": MessagesUpsertEvent;
  "messaging-history.set": Pick<
    BaileysEventMap["messaging-history.set"],
    "messages"
  > &
    Partial<Pick<BaileysEventMap["messaging-history.set"], "contacts">>;
  "contacts.upsert": BaileysEventMap["contacts.upsert"];
  "contacts.update": BaileysEventMap["contacts.update"];
  "presence.update": BaileysEventMap["presence.update"];
}

export type SocketListener<E extends keyof SocketEvents> = (
  arg: SocketEvents[E]
) => Promise<void>;

// The slice of WASocket (the real makeWASocket() return value, which is
// structurally compatible) that this adapter calls. Kept narrow so fakes in
// tests only need to implement what the adapter actually uses.
export interface BaileysSocket {
  readonly user?: { readonly id?: string; readonly lid?: string };
  readonly ev: {
    on<E extends keyof SocketEvents>(
      event: E,
      listener: SocketListener<E>
    ): void;
    off<E extends keyof SocketEvents>(
      event: E,
      listener: SocketListener<E>
    ): void;
  };
  sendMessage(
    jid: string,
    content: AnyMessageContent,
    options?: MiscMessageGenerationOptions
  ): Promise<WAMessage | undefined>;
  // Asks the phone to send a message this device could not decrypt.
  requestPlaceholderResend(
    key: WAMessageKey,
    original?: Partial<WAMessage>
  ): Promise<string | undefined>;
  // Asks the sender's phone to upload expired media again.
  updateMediaMessage(message: WAMessage): Promise<WAMessage>;
  sendPresenceUpdate(type: "composing" | "paused", jid: string): Promise<void>;
  presenceSubscribe(jid: string): Promise<void>;
  groupMetadata(jid: string): Promise<GroupMetadata>;
  groupParticipantsUpdate(
    jid: string,
    participants: string[],
    action: ParticipantAction
  ): Promise<
    readonly {
      readonly status: string;
      readonly jid?: string;
      readonly phoneNumber?: string;
    }[]
  >;
  groupFetchAllParticipating(): Promise<Record<string, GroupMetadata>>;
  groupCreate(subject: string, participants: string[]): Promise<GroupMetadata>;
  groupUpdateSubject(jid: string, subject: string): Promise<void>;
  groupUpdateDescription(jid: string, description?: string): Promise<void>;
  groupSettingUpdate(
    jid: string,
    setting: "announcement" | "not_announcement" | "locked" | "unlocked"
  ): Promise<void>;
  groupMemberAddMode(
    jid: string,
    mode: "admin_add" | "all_member_add"
  ): Promise<void>;
  groupJoinApprovalMode(jid: string, mode: "on" | "off"): Promise<void>;
  groupInviteCode(jid: string): Promise<string | undefined>;
  groupRevokeInvite(jid: string): Promise<string | undefined>;
  groupLeave(jid: string): Promise<void>;
  updateProfilePicture(jid: string, image: Buffer): Promise<void>;
  removeProfilePicture(jid: string): Promise<void>;
  profilePictureUrl(jid: string, type: "image"): Promise<string | undefined>;
  end(error: Error | undefined): Promise<void>;
  // Baileys' own map between a phone-number jid and a LID jid. getLIDForPN
  // asks WhatsApp about a number it has not seen; getPNForLID only reads.
  readonly signalRepository: {
    readonly lidMapping: {
      getLIDForPN(pn: string): Promise<string | null>;
      getPNForLID(lid: string): Promise<string | null>;
    };
  };
}

// The library boundary for reading media off a message: real code downloads
// and decrypts it, fakes just hand back fixed bytes.
export type MediaDownloader = (message: WAMessage) => Promise<Buffer>;
