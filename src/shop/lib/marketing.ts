/**
 * Pure rules for Phase 5 "loyalty and marketing" (no I/O, unit-tested in phase5.test.ts):
 * loyalty points (earning, redemption limits, expiry), referral eligibility and anti-abuse checks,
 * festival campaign states, gift options and "shop the look" input checks.
 */
import { round2 } from "./money";

// ── Loyalty points ─────────────────────────────────────────────────────────

export type LoyaltyRules = {
  /** Points earned per ₹100 of items paid for. */
  earnPer100: number;
  /** ₹ value of one point when redeemed. */
  pointValue: number;
  /** Points can pay for at most this % of the items (after other discounts). */
  maxRedeemPercent: number;
  /** A balance below this can't be redeemed yet. */
  minRedeemPoints: number;
  /** Days before earned points expire (0 = never). */
  expiryDays: number;
};

/**
 * Points for a delivered order: on what the customer paid for the items (after discounts and
 * points used, excluding shipping, COD and gift-wrap fees). Whole points, rounded down.
 */
export function pointsEarned(itemsPaid: number, rules: Pick<LoyaltyRules, "earnPer100">): number {
  if (!(itemsPaid > 0) || !(rules.earnPer100 > 0)) return 0;
  return Math.max(0, Math.floor((itemsPaid * rules.earnPer100) / 100 + 1e-9));
}

/** What the items of an order cost the customer: the order total minus fees (never below 0). */
export function orderItemsPaid(o: { grand_total: number; shipping_total: number; cod_fee: number; gift_wrap_fee?: number | null }): number {
  return round2(Math.max(0, o.grand_total - o.shipping_total - o.cod_fee - (o.gift_wrap_fee ?? 0)));
}

/**
 * How many points can be used on items worth `itemsValue` (after every other discount):
 * at most `maxRedeemPercent` % of it, never more than the balance, and only once the
 * balance reaches the minimum. Returns whole points and their ₹ value.
 */
export function redeemablePoints(balance: number, itemsValue: number, rules: Pick<LoyaltyRules, "pointValue" | "maxRedeemPercent" | "minRedeemPoints">): { points: number; value: number } {
  const bal = Math.floor(Number(balance) || 0);
  if (bal <= 0 || !(itemsValue > 0) || !(rules.pointValue > 0) || !(rules.maxRedeemPercent > 0)) return { points: 0, value: 0 };
  if (bal < Math.max(1, rules.minRedeemPoints)) return { points: 0, value: 0 };
  const cap = (itemsValue * Math.min(rules.maxRedeemPercent, 100)) / 100;
  const points = Math.max(0, Math.min(bal, Math.floor(cap / rules.pointValue + 1e-9)));
  return { points, value: round2(Math.min(points * rules.pointValue, itemsValue)) };
}

export type LedgerEntry = { points: number; expires_at: string | null; created_at?: string };

/**
 * Points that should expire now. Points are used oldest first, so everything taken out of the
 * balance (redemptions, reversals, earlier expiries) counts against the oldest lots first.
 * Mirrors shop_loyalty_expire() in the database.
 */
export function pointsToExpire(entries: LedgerEntry[], now = new Date()): number {
  const t = now.getTime();
  const expiredLots = entries.filter((e) => e.points > 0 && e.expires_at && Date.parse(e.expires_at) <= t).reduce((s, e) => s + e.points, 0);
  const used = entries.filter((e) => e.points < 0).reduce((s, e) => s - e.points, 0);
  return Math.max(0, expiredLots - used);
}

/** Balance after any due expiry (what the customer can use). Never negative for display. */
export function loyaltyBalance(entries: LedgerEntry[], now = new Date()): number {
  const sum = entries.reduce((s, e) => s + e.points, 0) - pointsToExpire(entries, now);
  return Math.max(0, sum);
}

/** Points that will expire within `days` (for "120 points expire on …" hints). */
export function pointsExpiringSoon(entries: LedgerEntry[], days: number, now = new Date()): { points: number; by: string | null } {
  const soon = new Date(now.getTime() + days * 86_400_000);
  const due = pointsToExpire(entries, soon) - pointsToExpire(entries, now);
  if (due <= 0) return { points: 0, by: null };
  const next = entries
    .filter((e) => e.points > 0 && e.expires_at && Date.parse(e.expires_at) > now.getTime() && Date.parse(e.expires_at) <= soon.getTime())
    .map((e) => e.expires_at!)
    .sort()[0] ?? null;
  return { points: due, by: next };
}

/**
 * Share of an order that has been refunded (0–1). Points earned on the order are reversed and
 * points spent on it are given back in the same proportion.
 */
export function refundedFraction(refunded: number, received: number): number {
  if (!(received > 0) || !(refunded > 0)) return 0;
  return Math.min(1, Math.round((refunded / received) * 10_000) / 10_000);
}

// ── Referrals ──────────────────────────────────────────────────────────────

export const REFERRAL_CODE_RE = /^[A-Z0-9]{6,12}$/;

/** A readable code: up to 4 letters of the name + 4 random characters (no 0/O/1/I). */
export function referralCode(name: string, random: string): string {
  const prefix = name.normalize("NFKD").replace(/[^A-Za-z]/g, "").toUpperCase().slice(0, 4);
  const tail = random.toUpperCase().replace(/[^A-HJ-NP-Z2-9]/g, "").slice(0, 4).padEnd(4, "X");
  return `${prefix || "PM"}${tail}`.slice(0, 12).padEnd(6, "X");
}

export const normaliseCode = (c: string | null | undefined) => (c ?? "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");

export const phoneKey = (p: string | null | undefined) => (p ?? "").replace(/\D/g, "").slice(-10);
export const emailKey = (e: string | null | undefined) => {
  const v = (e ?? "").trim().toLowerCase();
  const [user, domain] = v.split("@");
  if (!user || !domain) return v;
  // Gmail ignores dots and +tags: a.sha+x@gmail.com is the same inbox as asha@gmail.com.
  const base = user.split("+")[0];
  return `${domain === "googlemail.com" || domain === "gmail.com" ? base.replace(/\./g, "") : base}@${domain === "googlemail.com" ? "gmail.com" : domain}`;
};

export type AddressLike = { line1?: string | null; line2?: string | null; pincode?: string | null };
/** Same delivery address: the same PIN code and the same first address line, ignoring case, spaces and punctuation. */
export function sameAddress(a: AddressLike | null | undefined, b: AddressLike | null | undefined): boolean {
  if (!a || !b) return false;
  const pin = (x: AddressLike) => (x.pincode ?? "").replace(/\D/g, "");
  const line = (x: AddressLike) => (x.line1 ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
  return !!pin(a) && pin(a) === pin(b) && line(a).length >= 4 && line(a) === line(b);
}

export type ReferralParty = {
  customerId: string | null;
  email: string;
  phone: string | null;
  addresses: AddressLike[];
  /** Hashed IPs and cart/device keys seen on this person's orders. */
  ipHashes: string[];
  deviceKeys: string[];
};

export type ReferralCheck = { ok: true } | { ok: false; reason: "self" | "not_first_order" | "min_order" | "used" | "inactive" | "limit" };

export const REFERRAL_MESSAGES: Record<Exclude<ReferralCheck, { ok: true }>["reason"], string> = {
  self: "Referral discounts are for friends you invite — you can't use your own link.",
  not_first_order: "The referral discount is for a first order only.",
  min_order: "Add a little more to your cart to use the referral discount.",
  used: "A referral discount was already used for these details.",
  inactive: "This referral link is no longer active.",
  limit: "This referral link has reached its limit.",
};

/**
 * Can this shopper (the friend) get the referral discount from this referrer?
 * Self-referral is blocked on the same account, email (Gmail dots/+tags ignored), phone,
 * delivery address or device (IP / cart key seen on the referrer's orders).
 */
export function referralEligibility(i: {
  referrer: ReferralParty;
  friend: { customerId: string | null; email: string; phone: string | null; address: AddressLike | null; ipHash: string | null; deviceKey: string | null };
  friendHasOrders: boolean;
  friendAlreadyReferred: boolean;
  itemsValue: number;
  minOrder: number;
}): ReferralCheck {
  const { referrer: r, friend: f } = i;
  if (r.customerId && f.customerId && r.customerId === f.customerId) return { ok: false, reason: "self" };
  if (emailKey(r.email) && emailKey(r.email) === emailKey(f.email)) return { ok: false, reason: "self" };
  if (phoneKey(f.phone).length === 10 && phoneKey(r.phone) === phoneKey(f.phone)) return { ok: false, reason: "self" };
  if (f.address && r.addresses.some((a) => sameAddress(a, f.address))) return { ok: false, reason: "self" };
  if (f.ipHash && r.ipHashes.includes(f.ipHash)) return { ok: false, reason: "self" };
  if (f.deviceKey && r.deviceKeys.includes(f.deviceKey)) return { ok: false, reason: "self" };
  if (i.friendHasOrders) return { ok: false, reason: "not_first_order" };
  if (i.friendAlreadyReferred) return { ok: false, reason: "used" };
  if (i.minOrder > 0 && i.itemsValue < i.minOrder) return { ok: false, reason: "min_order" };
  return { ok: true };
}

/**
 * When the referrer earns their reward: the friend's order was delivered, the return window
 * has passed, and it wasn't cancelled, refunded or returned.
 */
export function referralRewardState(i: {
  orderStatus: string;
  paymentStatus: string;
  deliveredAt: string | null;
  returnWindowDays: number;
  hasReturn: boolean;
  now?: Date;
}): "wait" | "reward" | "void" {
  if (["cancelled", "refunded"].includes(i.orderStatus) || ["refunded", "partially_refunded", "failed"].includes(i.paymentStatus) || i.hasReturn) return "void";
  if (i.orderStatus !== "delivered" || !i.deliveredAt) return "wait";
  const due = Date.parse(i.deliveredAt) + Math.max(0, i.returnWindowDays) * 86_400_000;
  return (i.now ?? new Date()).getTime() >= due ? "reward" : "wait";
}

// ── Festival campaigns ─────────────────────────────────────────────────────

export type CampaignState = "draft" | "scheduled" | "live" | "ended";

/** A campaign is live between its start and end while switched on; no dates = draft. */
export function campaignState(c: { is_enabled: boolean; starts_at: string | null; ends_at: string | null }, now = new Date()): CampaignState {
  if (!c.starts_at || !c.ends_at) return "draft";
  const t = now.getTime();
  if (Date.parse(c.ends_at) <= t) return "ended";
  if (!c.is_enabled) return "draft";
  return Date.parse(c.starts_at) > t ? "scheduled" : "live";
}

export const CAMPAIGN_PRESETS = [
  { id: "diwali", name: "Diwali", theme: "accent" },
  { id: "rakhi", name: "Rakhi", theme: "light" },
  { id: "holi", name: "Holi", theme: "accent" },
  { id: "christmas", name: "Christmas", theme: "dark" },
] as const;
export type CampaignPresetId = (typeof CAMPAIGN_PRESETS)[number]["id"];

/** A new, empty campaign from a preset: name and slug only — the content is for the team to add. */
export function campaignFromPreset(id: CampaignPresetId, now = new Date()) {
  const p = CAMPAIGN_PRESETS.find((x) => x.id === id)!;
  const year = now.getUTCFullYear() + (id === "holi" && now.getUTCMonth() >= 3 ? 1 : 0);
  return { name: `${p.name} ${year}`, slug: `${p.id}-${year}`, preset: p.id, theme: p.theme, headline: "", description: "", is_enabled: false, starts_at: null, ends_at: null };
}

// ── Gift options ───────────────────────────────────────────────────────────

/** Gift message as it will be printed on the card: trimmed, no control characters, at most `max` characters. */
export function cleanGiftMessage(raw: string | null | undefined, max: number): string | null {
  const v = (raw ?? "").replace(/\r\n?/g, "\n").replace(/[^\S\n]+/g, " ").replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, "").replace(/\n{3,}/g, "\n\n").trim();
  if (!v) return null;
  return [...v].length > max ? null : v;
}

export const giftMessageTooLong = (raw: string | null | undefined, max: number) => [...(raw ?? "").trim()].length > max;

// ── Shop the look ──────────────────────────────────────────────────────────

/** An Instagram post or reel link (shown as "View on Instagram"); anything else is rejected. */
export function instagramPostUrl(raw: string | null | undefined): string | null {
  const v = (raw ?? "").trim();
  if (!v) return null;
  try {
    const u = new URL(v);
    if (u.protocol !== "https:" || !/^(www\.)?instagram\.com$/i.test(u.hostname)) return null;
    if (!/^\/(p|reel|tv)\/[A-Za-z0-9_-]+\/?$/.test(u.pathname)) return null;
    return `https://www.instagram.com${u.pathname.replace(/\/?$/, "/")}`;
  } catch {
    return null;
  }
}

/** IPv4/IPv6 addresses an image import must never reach (loopback, private, link-local, CGNAT, metadata). */
export function isPrivateAddress(ip: string): boolean {
  const v = ip.toLowerCase().replace(/^\[|\]$/g, "");
  const mapped = v.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isPrivateAddress(mapped[1]);
  const m = v.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  if (v.includes(":")) return v === "::" || v === "::1" || /^f[cd]/.test(v) || /^fe[89ab]/.test(v) || v.startsWith("ff") || v.startsWith("64:ff9b") || v.startsWith("2001:db8");
  return true; // not an IP address at all: refuse
}
