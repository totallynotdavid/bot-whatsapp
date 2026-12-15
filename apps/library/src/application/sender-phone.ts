import type { Actor } from "@risinghq/whatsapp";

// The number librarians are registered under. A chat network that hides phones
// leaves its own user id.
export async function senderPhone(actor: Actor): Promise<string> {
  return (await actor.phone()) ?? actor.user.id;
}
