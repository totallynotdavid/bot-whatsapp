// A LID-addressed group lists each member under an opaque @lid id and carries
// the phone-number jid apart. The app knows users only by phone number, while
// group operations must name a member by the listed id.
import type { GroupParticipant } from "@whiskeysockets/baileys";
import { normalizePhoneNumber } from "./message-mapping";

export function findMember(
  members: readonly GroupParticipant[],
  userId: string
): GroupParticipant | undefined {
  return (
    members.find(
      (member) =>
        member.phoneNumber !== undefined &&
        normalizePhoneNumber(member.phoneNumber) === userId
    ) ?? members.find((member) => normalizePhoneNumber(member.id) === userId)
  );
}

export function memberPhoneJid(
  members: readonly GroupParticipant[],
  jid: string
): string | undefined {
  return members.find((member) => member.id === jid)?.phoneNumber;
}
