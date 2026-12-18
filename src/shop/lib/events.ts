/**
 * First-party analytics events (Phase 6). No personal data: a random id per browser tab session,
 * a product id, or a cleaned search phrase. Search phrases that look like an email address, phone
 * number or long digit string are not stored at all.
 */
export const EVENT_NAMES = ["product_view", "add_to_cart", "checkout_start", "order", "search"] as const;
export type EventName = (typeof EVENT_NAMES)[number];
export const SESSION_RE = /^[A-Za-z0-9_-]{8,40}$/;

export function cleanSearch(raw: string | null | undefined): string | null {
  const q = (raw ?? "").normalize("NFKC").toLowerCase().replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
  if (q.length < 2) return null;
  if (/@/.test(q) || /\d[\d\s-]{6,}\d/.test(q) || /https?:|www\./.test(q)) return null;
  return q;
}
