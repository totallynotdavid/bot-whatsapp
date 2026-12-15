export function normalizePhoneNumber(jidOrPhone: string): string {
  const atIndex = jidOrPhone.indexOf("@");
  const withoutHost =
    atIndex === -1 ? jidOrPhone : jidOrPhone.slice(0, atIndex);
  const colonIndex = withoutHost.indexOf(":");
  const phoneNumber =
    colonIndex === -1 ? withoutHost : withoutHost.slice(0, colonIndex);
  return phoneNumber.replace(/\D/g, "");
}

export function toJid(phoneNumber: string): string {
  return `${normalizePhoneNumber(phoneNumber)}@s.whatsapp.net`;
}
