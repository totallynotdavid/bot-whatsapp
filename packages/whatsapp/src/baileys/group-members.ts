// A LID-addressed group lists each member under an opaque @lid id. The app knows
// users only by phone number, while group operations must name a member by the
// listed id. WhatsApp does not always send the phone number with a member, so
// Baileys' LID mapping answers when the list cannot.
import type { GroupParticipant } from "@whiskeysockets/baileys";
import { normalizePhoneNumber, toJid } from "../transport/whatsapp-web";
import type { BaileysSocket } from "./socket-types";

export async function findMember(
  socket: BaileysSocket,
  members: readonly GroupParticipant[],
  userId: string
): Promise<GroupParticipant | undefined> {
  const listed =
    members.find(
      (member) =>
        member.phoneNumber !== undefined &&
        normalizePhoneNumber(member.phoneNumber) === userId
    ) ?? members.find((member) => normalizePhoneNumber(member.id) === userId);
  if (listed) return listed;

  const lid = await socket.signalRepository.lidMapping.getLIDForPN(
    toJid(userId)
  );
  if (!lid) return undefined;
  const user = normalizePhoneNumber(lid);
  return members.find((member) => normalizePhoneNumber(member.id) === user);
}

// Returns the jid unchanged when neither source knows its phone number.
export async function phoneJid(
  socket: BaileysSocket,
  members: readonly GroupParticipant[],
  jid: string
): Promise<string> {
  if (!jid.endsWith("@lid")) return jid;
  return (
    members.find((member) => member.id === jid)?.phoneNumber ??
    (await socket.signalRepository.lidMapping.getPNForLID(jid)) ??
    jid
  );
}
