import type { ChatRef, Contacts, UserRef } from "@risinghq/whatsapp/transport";

// Users are stored by phone number. A user whose number the backend does not
// know is stored under their opaque id.
export async function phoneOf(
  contacts: Contacts | undefined,
  user: UserRef,
  chat: ChatRef
): Promise<string> {
  return user.phone ?? (await contacts?.phoneOf(user, chat)) ?? user.id;
}
