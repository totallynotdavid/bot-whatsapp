import {
  isJidGroup,
  jidNormalizedUser,
  type GroupParticipant,
} from "@whiskeysockets/baileys";
import type {
  ChatRef,
  GroupManagement,
  MemberAction,
  MemberOutcome,
  UserRef,
} from "../transport";
import { findMember } from "./group-members";
import {
  chatRef,
  normalizePhoneNumber,
  toJid,
} from "../transport/whatsapp-web";
import { resolveUser, withPrivateId } from "./inbound";
import type { BaileysSocket } from "./socket-types";

type ParticipantResult = Awaited<
  ReturnType<BaileysSocket["groupParticipantsUpdate"]>
>[number];

const isAdmin = (member: GroupParticipant) =>
  member.admin === "admin" || member.admin === "superadmin";

// A user known only by LID keeps it: it is not a phone number.
const userJid = (user: UserRef) => (user.phone ? toJid(user.phone) : user.id);

const groupJid = (chat: ChatRef) => {
  if (!isJidGroup(chat.id)) throw new Error("The chat is not a group");
  return chat.id;
};

// `changed` tells the caller that a cached name or member list is stale.
export function createGroupManagement(
  channel: string,
  socket: BaileysSocket,
  changed: (jid: string) => void
): GroupManagement {
  const isSelf = (member: GroupParticipant) => {
    const own = [socket.user?.id, socket.user?.lid]
      .filter((jid) => jid !== undefined)
      .map((jid) => jidNormalizedUser(jid));
    return [member.id, member.phoneNumber, member.lid].some(
      (jid) => jid !== undefined && own.includes(jidNormalizedUser(jid))
    );
  };

  const adminRef = async (member: GroupParticipant) =>
    withPrivateId(
      await resolveUser(socket, member.id, member.phoneNumber),
      member.id,
      member.lid
    );

  // Members of a LID-addressed group must be named by their listed id.
  const memberJids = async (
    jid: string,
    users: readonly UserRef[],
    action: MemberAction
  ) => {
    if (action === "add") return users.map(userJid);
    const { participants } = await socket.groupMetadata(jid);
    return Promise.all(
      users.map(async (user) => {
        const member = await findMember(
          socket,
          participants,
          user.phone ?? normalizePhoneNumber(user.id)
        );
        return member?.id ?? userJid(user);
      })
    );
  };

  const outcome = (
    user: UserRef,
    result: ParticipantResult | undefined
  ): MemberOutcome => {
    if (result?.status === "200") return { user, ok: true };
    return { user, ok: false, reason: result?.status ?? "no answer" };
  };

  return {
    list: async () => {
      const groups = Object.values(await socket.groupFetchAllParticipating());
      return Promise.all(
        groups.map(async ({ id, subject, participants }) => ({
          chat: chatRef(channel, id),
          name: subject,
          size: participants.length,
          admins: await Promise.all(participants.filter(isAdmin).map(adminRef)),
          selfIsAdmin: participants.some(
            (member) => isAdmin(member) && isSelf(member)
          ),
        }))
      );
    },

    create: async (name, members) => {
      const { id } = await socket.groupCreate(name, members.map(userJid));
      return chatRef(channel, id);
    },

    rename: async (chat, name) => {
      const jid = groupJid(chat);
      await socket.groupUpdateSubject(jid, name);
      changed(jid);
    },

    describe: async (chat, description) => {
      await socket.groupUpdateDescription(
        groupJid(chat),
        description || undefined
      );
    },

    setPicture: async (chat, image) => {
      const jid = groupJid(chat);
      if (image) {
        await socket.updateProfilePicture(jid, Buffer.from(image));
      } else {
        await socket.removeProfilePicture(jid);
      }
    },

    configure: async (chat, settings) => {
      const jid = groupJid(chat);
      const { onlyAdminsSend, onlyAdminsEdit, onlyAdminsAdd, joinApproval } =
        settings;
      if (onlyAdminsSend !== undefined) {
        await socket.groupSettingUpdate(
          jid,
          onlyAdminsSend ? "announcement" : "not_announcement"
        );
      }
      if (onlyAdminsEdit !== undefined) {
        await socket.groupSettingUpdate(
          jid,
          onlyAdminsEdit ? "locked" : "unlocked"
        );
      }
      if (onlyAdminsAdd !== undefined) {
        await socket.groupMemberAddMode(
          jid,
          onlyAdminsAdd ? "admin_add" : "all_member_add"
        );
      }
      if (joinApproval !== undefined) {
        await socket.groupJoinApprovalMode(jid, joinApproval ? "on" : "off");
      }
    },

    inviteLink: async (chat, options) => {
      const jid = groupJid(chat);
      const code = options?.reset
        ? await socket.groupRevokeInvite(jid)
        : await socket.groupInviteCode(jid);
      return code ? `https://chat.whatsapp.com/${code}` : null;
    },

    updateMembers: async (chat, users, action) => {
      const jid = groupJid(chat);
      const jids = await memberJids(jid, users, action);
      const results = await socket.groupParticipantsUpdate(jid, jids, action);
      changed(jid);
      return users.map((user, index) => {
        const sent = jids[index];
        return outcome(
          user,
          results.find(
            (result) => result.jid === sent || result.phoneNumber === sent
          ) ?? results[index]
        );
      });
    },

    leave: async (chat) => {
      const jid = groupJid(chat);
      await socket.groupLeave(jid);
      changed(jid);
    },
  };
}
