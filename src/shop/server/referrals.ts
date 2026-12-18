import "server-only";
import { randomInt } from "node:crypto";
import { cookies } from "next/headers";
import { shopUrl } from "@/shop/config";
import { REFERRAL_COOKIE } from "@/shop/cookies";
import { emailKey, normaliseCode, phoneKey, REFERRAL_CODE_RE, REFERRAL_MESSAGES, referralCode, referralEligibility, referralRewardState, type AddressLike, type ReferralParty } from "@/shop/lib/marketing";
import { db, must, ShopError } from "./db";
import { sendReferralReward } from "./notifications";
import { getSettings } from "./settings";
import { hashIp } from "@/lib/rate-limit";

/** Orders placed when the host sent no client IP all carry this hash; it says nothing about who placed them. */
const UNKNOWN_IP = hashIp("unknown");

/**
 * Referral programme (Phase 5). Every signed-in customer gets a code and a link (/r/<code>).
 * The link sets a cookie; at checkout the friend gets ₹X off their first order when the server
 * finds no sign of self-referral. The database re-checks "first order", "not the referrer's
 * email/phone" and "one referral per friend" while placing the order. The referrer's reward
 * (a single-use ₹X code) is sent by the cron once the friend's order is delivered and the
 * return window has passed without a refund or return.
 */

export const referralLink = (code: string) => shopUrl(`/r/${code}`);
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const randomChars = (n: number) => Array.from({ length: n }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");

/** The customer's referral code, created on first use. */
export async function getReferralCode(customer: { id: string; full_name?: string | null; fullName?: string | null }) {
  const { data } = await db().from("shop_referral_codes").select("code, is_active").eq("customer_id", customer.id).maybeSingle();
  if (data) return data as { code: string; is_active: boolean };
  for (let i = 0; i < 5; i++) {
    const code = referralCode(customer.full_name ?? customer.fullName ?? "", randomChars(4));
    const { error } = await db().from("shop_referral_codes").insert({ customer_id: customer.id, code });
    if (!error) return { code, is_active: true };
    if (error.code !== "23505") break;
    const again = await db().from("shop_referral_codes").select("code, is_active").eq("customer_id", customer.id).maybeSingle();
    if (again.data) return again.data as { code: string; is_active: boolean };
  }
  throw new ShopError("Couldn't create your referral code. Please try again.", 500);
}

/** For the /r/<code> landing: the code exists and is active. */
export async function referralCodeInfo(raw: string) {
  const code = normaliseCode(raw);
  if (!REFERRAL_CODE_RE.test(code)) return null;
  const { data } = await db().from("shop_referral_codes").select("code, is_active, customer_id, customer:shop_customers (full_name, status)").eq("code", code).maybeSingle();
  const row = data as unknown as { code: string; is_active: boolean; customer_id: string; customer: { full_name: string; status: string } | null } | null;
  if (!row || !row.is_active || row.customer?.status !== "active") return null;
  return { code: row.code, referrerId: row.customer_id, referrerFirstName: (row.customer.full_name ?? "").trim().split(/\s+/)[0] || null };
}

export async function referralCookie(): Promise<string | null> {
  const v = normaliseCode((await cookies()).get(REFERRAL_COOKIE)?.value);
  return REFERRAL_CODE_RE.test(v) ? v : null;
}

export type ReferralQuote =
  | { status: "none" }
  | { status: "ok"; code: string; amount: number; friendKey: string }
  | { status: "blocked"; code: string; message: string };

/** Who the referrer is, as far as self-referral checks go (recent orders only for IP/device). */
async function referrerParty(code: string): Promise<(ReferralParty & { id: string }) | null> {
  const { data } = await db().from("shop_referral_codes").select("customer_id, is_active, customer:shop_customers (id, email, phone, status)").eq("code", code).maybeSingle();
  const row = data as unknown as { customer_id: string; is_active: boolean; customer: { id: string; email: string; phone: string | null; status: string } | null } | null;
  if (!row?.customer || !row.is_active || row.customer.status !== "active") return null;
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const [{ data: addrs }, { data: orders }, { data: recent }] = await Promise.all([
    db().from("shop_addresses").select("line1, line2, pincode").eq("customer_id", row.customer_id).limit(50),
    db().from("shop_orders").select("shipping_address, owner_key").or(`customer_id.eq.${row.customer_id},email.ilike.${row.customer.email}`).limit(100),
    db().from("shop_orders").select("ip_hash").or(`customer_id.eq.${row.customer_id},email.ilike.${row.customer.email}`).gte("created_at", since).limit(100),
  ]);
  return {
    id: row.customer_id,
    customerId: row.customer_id,
    email: row.customer.email,
    phone: row.customer.phone,
    addresses: [...(addrs ?? []), ...(orders ?? []).map((o) => o.shipping_address as AddressLike).filter(Boolean)],
    ipHashes: (recent ?? []).map((o) => o.ip_hash).filter((h): h is string => !!h && h !== UNKNOWN_IP),
    deviceKeys: (orders ?? []).map((o) => o.owner_key).filter((k): k is string => !!k && !k.startsWith("c:")).concat(`c:${row.customer_id}`),
  };
}

const safeEmail = (e: string) => {
  const v = e.trim().toLowerCase();
  return /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(v) ? v : null;
};

/**
 * Should this checkout get the referral discount? Server-side only (never trusts the browser):
 * the code comes from the cookie, the shopper's details from the checkout form / account.
 */
export async function quoteReferral(i: {
  itemsValue: number;
  customerId: string | null;
  email: string | null;
  phone: string | null;
  address: AddressLike | null;
  ownerKey: string | null;
  ipHash: string | null;
}): Promise<ReferralQuote> {
  const s = (await getSettings()).marketing;
  if (!s.referralsEnabled || s.referralFriendDiscount <= 0) return { status: "none" };
  const code = await referralCookie();
  if (!code) return { status: "none" };
  const referrer = await referrerParty(code);
  if (!referrer) return { status: "blocked", code, message: REFERRAL_MESSAGES.inactive };
  const email = i.email ? safeEmail(i.email) : null;
  if (!email && !i.customerId) return { status: "ok", code, amount: s.referralFriendDiscount, friendKey: "" }; // shown as "applies at checkout" until the email is known
  const phone10 = phoneKey(i.phone);
  const ident = [email ? `email.ilike.${email}` : null, i.customerId ? `customer_id.eq.${i.customerId}` : null, phone10.length === 10 ? `phone.like.*${phone10}` : null].filter(Boolean).join(",");
  const [{ count: prior }, { count: used }] = await Promise.all([
    db().from("shop_orders").select("id", { count: "exact", head: true }).or(ident).neq("status", "cancelled"),
    db().from("shop_referrals").select("id", { count: "exact", head: true }).neq("status", "void")
      .or([`friend_key.eq.${emailKey(email ?? "")}`, phone10.length === 10 ? `friend_phone.eq.${phone10}` : null].filter(Boolean).join(",")),
  ]);
  const check = referralEligibility({
    referrer,
    friend: { customerId: i.customerId, email: email ?? "", phone: i.phone, address: i.address, ipHash: i.ipHash, deviceKey: i.ownerKey },
    friendHasOrders: (prior ?? 0) > 0,
    friendAlreadyReferred: !!email && (used ?? 0) > 0,
    itemsValue: i.itemsValue,
    minOrder: s.referralFriendMinOrder,
  });
  if (!check.ok) {
    const message = check.reason === "min_order" ? `Add items worth ₹${Math.ceil(s.referralFriendMinOrder - i.itemsValue)} more to use the referral discount.` : REFERRAL_MESSAGES[check.reason];
    return { status: "blocked", code, message };
  }
  return { status: "ok", code, amount: s.referralFriendDiscount, friendKey: email ? emailKey(email) : "" };
}

/** Summary for the customer's Rewards page. */
export async function myReferrals(customerId: string) {
  const { data } = await db().from("shop_referrals").select("status, reward_amount, reward_coupon, created_at").eq("referrer_id", customerId).order("created_at", { ascending: false }).limit(100);
  const rows = data ?? [];
  return {
    pending: rows.filter((r) => r.status === "pending").length,
    rewarded: rows.filter((r) => r.status === "rewarded").map((r) => ({ amount: Number(r.reward_amount ?? 0), code: r.reward_coupon as string | null, at: r.created_at as string })),
  };
}

const rewardCode = () => `REF-${randomChars(8)}`;

/**
 * Cron: reward referrers whose friend's order was delivered and kept past the return window;
 * void referrals whose order was cancelled, refunded or returned. Each reward is claimed with a
 * conditional update first, so overlapping cron runs can't send two codes.
 */
export async function processReferralRewards(limit = 100) {
  const settings = await getSettings();
  const s = settings.marketing;
  const out = { rewarded: 0, voided: 0 };
  const { data } = await db()
    .from("shop_referrals")
    .select("id, referrer_id, order_id, order:shop_orders (status, payment_status, delivered_at, order_number), referrer:shop_customers!shop_referrals_referrer_id_fkey (email, full_name, status)")
    .eq("status", "pending")
    .order("created_at")
    .limit(limit);
  type Row = { id: string; referrer_id: string; order_id: string; order: { status: string; payment_status: string; delivered_at: string | null; order_number: string } | null; referrer: { email: string; full_name: string; status: string } | null };
  for (const r of (data ?? []) as unknown as Row[]) {
    if (!r.order || !r.referrer) continue;
    const { count: returns } = await db().from("shop_returns").select("id", { count: "exact", head: true }).eq("order_id", r.order_id).neq("status", "rejected");
    const state = referralRewardState({ orderStatus: r.order.status, paymentStatus: r.order.payment_status, deliveredAt: r.order.delivered_at, returnWindowDays: settings.afterSales.returnWindowDays, hasReturn: (returns ?? 0) > 0 });
    if (state === "wait") continue;
    const voidIt = async (reason: string) => {
      const { data: v } = await db().from("shop_referrals").update({ status: "void", voided_at: new Date().toISOString(), void_reason: reason }).eq("id", r.id).eq("status", "pending").select("id");
      if (v?.length) out.voided++;
    };
    if (state === "void") { await voidIt("Friend's order was cancelled, refunded or returned"); continue; }
    if (!s.referralsEnabled || s.referralReward <= 0) continue; // programme paused: keep waiting
    if (r.referrer.status !== "active") { await voidIt("Referrer account closed"); continue; }
    if (s.referralMaxRewards > 0) {
      const { count } = await db().from("shop_referrals").select("id", { count: "exact", head: true }).eq("referrer_id", r.referrer_id).eq("status", "rewarded");
      if ((count ?? 0) >= s.referralMaxRewards) { await voidIt("Reward limit reached"); continue; }
    }
    const code = rewardCode();
    const { data: claimed } = await db().from("shop_referrals").update({ status: "rewarded", rewarded_at: new Date().toISOString(), reward_amount: s.referralReward, reward_coupon: code }).eq("id", r.id).eq("status", "pending").select("id");
    if (!claimed?.length) continue;
    const ends = new Date(Date.now() + s.referralRewardDays * 86_400_000);
    const { error } = await db().from("shop_coupons").insert({ code, description: "Referral reward (single use)", type: "fixed", value: s.referralReward, usage_limit: 1, per_customer_limit: 1, ends_at: ends.toISOString(), is_active: true });
    if (error) {
      console.error("[shop] referral reward coupon failed:", error.message);
      await db().from("shop_referrals").update({ status: "pending", rewarded_at: null, reward_amount: null, reward_coupon: null }).eq("id", r.id);
      continue;
    }
    out.rewarded++;
    await sendReferralReward({ email: r.referrer.email, customerName: r.referrer.full_name, code, amount: s.referralReward, until: ends.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }) })
      .catch((e) => console.error("[shop] referral reward email failed:", e));
  }
  return out;
}

export async function voidReferral(id: string, reason: string) {
  const rows = must(await db().from("shop_referrals").update({ status: "void", voided_at: new Date().toISOString(), void_reason: reason.slice(0, 200) || "Voided by the team" }).eq("id", id).eq("status", "pending").select("id"), "void referral");
  if (!rows?.length) throw new ShopError("Only pending referrals can be voided.", 409);
}
