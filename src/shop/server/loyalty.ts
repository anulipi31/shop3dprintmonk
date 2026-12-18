import "server-only";
import { loyaltyBalance, orderItemsPaid, pointsEarned, pointsExpiringSoon, refundedFraction, type LedgerEntry, type LoyaltyRules } from "@/shop/lib/marketing";
import type { ShopSettings } from "@/shop/lib/settings-schema";
import { db, ShopError } from "./db";
import { getSettings } from "./settings";

/**
 * Loyalty points (Phase 5). The ledger lives in shop_loyalty_ledger; the balance is its sum.
 *  - Earned when an order is delivered (signed-in customers only), on what was paid for the items.
 *  - Redeemed at checkout through computeTotals; the database re-checks the balance under a lock
 *    while placing the order (shop_place_order).
 *  - Given back / taken back on cancellations and refunds (shop_loyalty_settle), expired by the cron.
 */

export function loyaltyRules(s: ShopSettings["marketing"]): LoyaltyRules {
  return { earnPer100: s.loyaltyEarnPer100, pointValue: s.loyaltyPointValue, maxRedeemPercent: s.loyaltyMaxRedeemPercent, minRedeemPoints: s.loyaltyMinRedeemPoints, expiryDays: s.loyaltyExpiryDays };
}

/** Current balance (expires anything due first). 0 when the customer has no points. */
export async function pointsBalance(customerId: string): Promise<number> {
  const { data, error } = await db().rpc("shop_loyalty_balance", { p_customer: customerId });
  if (error) {
    console.error("[shop] loyalty balance failed:", error.message);
    return 0;
  }
  return Math.max(0, Number(data ?? 0));
}

export type LedgerRow = { id: string; kind: string; points: number; expires_at: string | null; note: string | null; created_at: string; order_id: string | null };

export async function pointsHistory(customerId: string, limit = 50) {
  const { data } = await db().from("shop_loyalty_ledger").select("id, kind, points, expires_at, note, created_at, order_id").eq("customer_id", customerId).order("created_at", { ascending: false }).limit(500);
  const rows = (data ?? []) as LedgerRow[];
  const entries: LedgerEntry[] = rows.map((r) => ({ points: r.points, expires_at: r.expires_at }));
  return { balance: loyaltyBalance(entries), expiring: pointsExpiringSoon(entries, 30), rows: rows.slice(0, limit) };
}

/** Points for a delivered order (idempotent: once per order). Returns the points added. */
export async function earnForOrder(o: { id: string; customer_id: string | null; grand_total: number; shipping_total: number; cod_fee: number; gift_wrap_fee?: number | null }) {
  if (!o.customer_id) return 0;
  const s = (await getSettings()).marketing;
  if (!s.loyaltyEnabled) return 0;
  const points = pointsEarned(orderItemsPaid(o), loyaltyRules(s));
  if (points <= 0) return 0;
  const expires = s.loyaltyExpiryDays > 0 ? new Date(Date.now() + s.loyaltyExpiryDays * 86_400_000).toISOString() : null;
  const { data, error } = await db().rpc("shop_loyalty_earn", { p_order_id: o.id, p_points: points, p_expires_at: expires });
  if (error) throw new Error(error.message);
  return Number(data ?? 0);
}

/**
 * After a refund: points spent on the order come back and points earned on it are taken back,
 * in proportion to the share refunded. Runs whether or not loyalty is still switched on, so
 * balances stay right after the feature is turned off.
 */
export async function settleAfterRefund(orderId: string, refunded: number, received: number) {
  const f = refundedFraction(refunded, received);
  if (f <= 0) return;
  const { error } = await db().rpc("shop_loyalty_settle", { p_order_id: orderId, p_fraction: f });
  if (error) throw new Error(error.message);
}

/** Cancelled without releasing stock (the release does this itself): settle in full and free a referral. */
export async function settleCancelled(orderId: string) {
  const { error } = await db().rpc("shop_loyalty_settle", { p_order_id: orderId, p_fraction: 1 });
  if (error) throw new Error(error.message);
  await db().from("shop_referrals").update({ status: "void", voided_at: new Date().toISOString(), void_reason: "Order cancelled" }).eq("order_id", orderId).eq("status", "pending");
}

/** Cron: expire points past their date for everyone. */
export async function expirePoints() {
  const { data, error } = await db().rpc("shop_loyalty_expire", { p_customer: null });
  if (error) throw new Error(error.message);
  return Number(data ?? 0);
}

/** Admin correction. The balance can't go below zero. */
export async function adjustPoints(customerId: string, points: number, note: string, adminId: string | null) {
  if (!Number.isInteger(points) || points === 0 || Math.abs(points) > 1_000_000) throw new ShopError("Enter a whole number of points (use − to take points away).", 422);
  const { data, error } = await db().rpc("shop_loyalty_adjust", { p_customer: customerId, p_points: points, p_note: note.slice(0, 300), p_admin_id: adminId });
  if (error) {
    if (error.message.startsWith("SHOP_POINTS_NEGATIVE")) throw new ShopError(`The customer has only ${error.message.split(":")[1] ?? 0} points.`, 422);
    throw new ShopError("Couldn't adjust the points.", 500);
  }
  return Number(data ?? 0);
}

/** Totals for the admin overview. */
export async function loyaltyOverview() {
  const { data } = await db().from("shop_loyalty_ledger").select("kind, points").limit(100000);
  const by = (k: string) => (data ?? []).filter((r) => r.kind === k).reduce((s, r) => s + Number(r.points), 0);
  return { earned: by("earn"), redeemed: -by("redeem"), outstanding: (data ?? []).reduce((s, r) => s + Number(r.points), 0) };
}
