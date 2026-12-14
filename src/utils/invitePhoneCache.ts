// In-memory session cache mapping inviteCode -> raw mobile number for direct SMS/WhatsApp addressing
// without persisting unmasked phone numbers in public/shared invite documents.
const phoneByInviteCode = new Map<string, string>();

export function rememberInvitePhone(inviteCode: string, mobile: string): void {
  const clean = mobile.trim();
  if (inviteCode && clean) {
    phoneByInviteCode.set(inviteCode, clean);
  }
}

export function getRememberedInvitePhone(inviteCode: string): string | undefined {
  return phoneByInviteCode.get(inviteCode);
}
