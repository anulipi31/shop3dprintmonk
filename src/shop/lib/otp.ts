/**
 * One-time sign-in codes: pure rules shared by the server and tests.
 * Codes are 6 digits, live 10 minutes, allow 5 wrong tries, and are stored only as salted hashes.
 */
import { normalizeIndianMobile } from "./india";

export const OTP_LENGTH = 6;
export const OTP_TTL_MINUTES = 10;
export const OTP_MAX_ATTEMPTS = 5;
/** Codes per identifier per 15 minutes, and the wait between two codes. */
export const OTP_MAX_SENDS = 3;
export const OTP_SEND_WINDOW_MS = 15 * 60_000;
export const OTP_RESEND_SECONDS = 30;

export type OtpIdentifier = { kind: "email"; value: string } | { kind: "phone"; value: string };

/** An email address (lower-cased) or an Indian mobile (+91XXXXXXXXXX), or null. */
export function parseIdentifier(input: string): OtpIdentifier | null {
  const t = input.trim();
  if (t.includes("@")) {
    const e = t.toLowerCase();
    return /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/.test(e) && e.length <= 254 ? { kind: "email", value: e } : null;
  }
  const m = normalizeIndianMobile(t);
  return m ? { kind: "phone", value: m } : null;
}

/** A code typed by the customer: digits only, exactly 6 (spaces/dashes ignored). */
export function cleanCode(input: string): string | null {
  const d = input.replace(/[\s-]/g, "");
  return new RegExp(`^\\d{${OTP_LENGTH}}$`).test(d) ? d : null;
}

/** "a•••@gmail.com" / "+91 •••••• 3210" — shown after sending, without revealing the full contact. */
export function maskIdentifier(id: OtpIdentifier): string {
  if (id.kind === "phone") return `+91 •••••• ${id.value.slice(-4)}`;
  const [user, domain] = id.value.split("@");
  return `${user.slice(0, 1)}•••@${domain}`;
}

/** A readable placeholder name for an account created by email code ("asha.rao@x.com" → "Asha Rao"). */
export function nameFromEmail(email: string): string {
  const local = email.split("@")[0].replace(/[._+-]+/g, " ").replace(/\d+/g, " ").trim();
  const name = local.split(/\s+/).filter(Boolean).slice(0, 3).map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");
  return (name || "Customer").slice(0, 120);
}
