/** Gift finder (/gift-finder): budget bands and safe parsing of the shopper's picks. Pure and unit-tested. */

export const GIFT_BUDGETS = [
  { id: "under-500", label: "Under ₹500", min: undefined, max: 500 },
  { id: "500-1000", label: "₹500 – ₹1,000", min: 500, max: 1000 },
  { id: "1000-2000", label: "₹1,000 – ₹2,000", min: 1000, max: 2000 },
  { id: "2000-plus", label: "₹2,000+", min: 2000, max: undefined },
] as const;
export type GiftBudget = (typeof GIFT_BUDGETS)[number];

export type GiftQuery = { recipient: string | null; occasion: string | null; budget: GiftBudget | null };

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim() ?? "";

/** Only values from the admin's lists are accepted; anything else is ignored (never echoed back). */
export function parseGiftParams(sp: Record<string, string | string[] | undefined>, lists: { recipients: string[]; occasions: string[] }): GiftQuery {
  const pick = (v: string, list: string[]) => list.find((x) => x.toLowerCase() === v.toLowerCase()) ?? null;
  const b = one(sp.budget);
  return {
    recipient: pick(one(sp.for), lists.recipients),
    occasion: pick(one(sp.occasion), lists.occasions),
    budget: GIFT_BUDGETS.find((x) => x.id === b) ?? null,
  };
}

/** Does a product's tags match the picks? (No pick = any.) Products without any gift tags never match. */
export function matchesGift(tags: { recipients: string[]; occasions: string[] }, q: Pick<GiftQuery, "recipient" | "occasion">): boolean {
  if (!tags.recipients.length && !tags.occasions.length) return false;
  const has = (list: string[], v: string | null) => !v || list.some((x) => x.toLowerCase() === v.toLowerCase());
  return has(tags.recipients, q.recipient) && has(tags.occasions, q.occasion);
}

/** Query string for a set of picks (used by the filter links). */
export function giftQs(q: { recipient?: string | null; occasion?: string | null; budget?: string | null }) {
  const u = new URLSearchParams();
  if (q.recipient) u.set("for", q.recipient);
  if (q.occasion) u.set("occasion", q.occasion);
  if (q.budget) u.set("budget", q.budget);
  return u.size ? `?${u}` : "";
}
