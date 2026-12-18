/**
 * Pure helpers for WhatsApp / SMS messages (no I/O). Template parameters are plain text:
 * WhatsApp rejects new lines, tabs and long runs of spaces in parameters, and SMS (DLT)
 * variables have short length limits, so every value is cleaned and cut before sending.
 */

export const MESSAGE_KINDS = [
  "cod_confirm", "otp", "cart_reminder",
  // Phase 4 — WhatsApp order updates and review requests (WhatsApp only).
  "order_confirmed", "order_printing", "order_photo", "order_shipped", "order_out_for_delivery", "order_delivered", "review_request",
] as const;
export type MessageKind = (typeof MESSAGE_KINDS)[number];

/** One-line, control-character-free text of at most `max` characters (never empty: "-" instead). */
export function messageParam(value: unknown, max = 60): string {
  const s = String(value ?? "")
    .normalize("NFKC")
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const cut = s.length > max ? `${s.slice(0, Math.max(1, max - 1)).trimEnd()}…` : s;
  return cut || "-";
}

/** First name for greetings ("Asha" from "Asha Rao"), cleaned. */
export const firstName = (fullName: string) => messageParam(fullName.trim().split(/\s+/)[0] || "there", 30);

/** Indian mobile as WhatsApp/MSG91 expect it: 91 + 10 digits, or null. */
export function msisdn(phone: string | null | undefined): string | null {
  const d = String(phone ?? "").replace(/\D/g, "").replace(/^0+/, "");
  const ten = d.length === 12 && d.startsWith("91") ? d.slice(2) : d;
  return /^[6-9]\d{9}$/.test(ten) ? `91${ten}` : null;
}

/** Last 10 digits of a phone number (to match a WhatsApp sender to an order). */
export const lastTen = (phone: string) => phone.replace(/\D/g, "").slice(-10);

/** Does an inbound WhatsApp reply confirm the order? Accepts YES / Y / CONFIRM / OK (any case, optional punctuation). */
export function isYesReply(text: string | null | undefined): boolean {
  const t = String(text ?? "").trim().toLowerCase().replace(/[.!\s]+$/, "");
  return /^(yes|y|yes confirm|confirm|confirmed|confirm order|ok|okay)$/.test(t);
}

/** Does an inbound reply cancel the order? */
export function isNoReply(text: string | null | undefined): boolean {
  const t = String(text ?? "").trim().toLowerCase().replace(/[.!\s]+$/, "");
  return /^(no|n|cancel|cancel order)$/.test(t);
}
