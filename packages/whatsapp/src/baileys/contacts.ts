import { jidNormalizedUser, type Contact } from "@whiskeysockets/baileys";
import type { Contact as ContactReport } from "../transport";
import { userRef, withPrivateId } from "./inbound";

// Null when the entry says nothing worth keeping: an update can carry only a
// picture change.
export function toContact(entry: Partial<Contact>): ContactReport | null {
  const jids = [entry.id, entry.lid, entry.phoneNumber]
    .filter((jid): jid is string => Boolean(jid))
    .map((jid) => jidNormalizedUser(jid));
  const lid = jids.find((jid) => jid.endsWith("@lid"));
  const phone = jids.find((jid) => jid.endsWith("@s.whatsapp.net"));
  const jid = phone ?? lid;
  const savedName = entry.name?.trim() || undefined;
  const pushName = entry.notify?.trim() || undefined;
  if (!jid || !(savedName || pushName || (phone && lid))) return null;
  return {
    user: withPrivateId(userRef(jid), lid),
    ...(savedName && { savedName }),
    ...(pushName && { pushName }),
  };
}
