import { authorised } from "@/lib/http";
import { getSettings } from "@/shop/server/settings";
import { pruneEvents } from "@/shop/server/analytics";
import { sendCartReminders } from "@/shop/server/cart-recovery";
import { sweepCodConfirmations } from "@/shop/server/cod-confirm";
import { expireCustomPrints } from "@/shop/server/custom-print";
import { db, shopConfigured } from "@/shop/server/db";
import { shopEnv } from "@/shop/server/env";
import { json } from "@/shop/server/http";
import { expireUnpaidOrders } from "@/shop/server/orders";
import { syncActiveDelhivery } from "@/shop/server/shipping/tracking";
import { sendDueReminders } from "@/shop/server/reminders";
import { sendReviewRequests } from "@/shop/server/reviews";
import { expirePoints } from "@/shop/server/loyalty";
import { processReferralRewards } from "@/shop/server/referrals";

export const dynamic = "force-dynamic";

/**
 * Shop housekeeping — schedule every 15 minutes (Hostinger cron / cron-job.org):
 *   curl -s <SHOP_URL>/api/cron -H "Authorization: Bearer $CRON_SECRET"
 * Releases stock held by unpaid orders (after checking Razorpay for late payments)
 * syncs Delhivery tracking for open shipments, and removes expired sessions, tokens, abandoned guest carts
 * and custom-print uploads nobody bought (30 days). Also flags (and, if set, cancels) unconfirmed COD
 * orders and sends abandoned-cart reminders when those settings are on. Phase 4: review requests
 * N days after delivery, occasion campaigns and "order again" reminders (each behind its setting).
 * Phase 5: expires loyalty points past their date and rewards (or voids) referrals once the
 * friend's order has been kept past the return window.
 */
export async function GET(req: Request) {
  if (!authorised(req.headers.get("authorization"), shopEnv.cronSecret)) return json({ error: "Unauthorised" }, 401);
  if (!shopConfigured()) return json({ error: "Database not configured" }, 503);
  const now = new Date().toISOString();
  const orders = await expireUnpaidOrders();
  const customPrints = await expireCustomPrints().catch((e) => (console.error("[shop] custom print cleanup failed:", e), 0));
  const codConfirm = await sweepCodConfirmations().catch((e) => ({ error: e instanceof Error ? e.message : "COD confirmation sweep failed" }));
  const cartReminders = await sendCartReminders().catch((e) => ({ error: e instanceof Error ? e.message : "cart reminders failed" }));
  const reviewRequests = await sendReviewRequests().catch((e) => ({ error: e instanceof Error ? e.message : "review requests failed" }));
  const reminders = await sendDueReminders().catch((e) => ({ error: e instanceof Error ? e.message : "reminders failed" }));
  const loyaltyExpired = await expirePoints().catch((e) => ({ error: e instanceof Error ? e.message : "points expiry failed" }));
  const referrals = await processReferralRewards().catch((e) => ({ error: e instanceof Error ? e.message : "referral rewards failed" }));
  // Phase 6: analytics events are kept only for the retention period.
  const eventsPruned = await getSettings().then((st) => pruneEvents(st.production.analyticsRetentionDays)).catch((e) => ({ error: e instanceof Error ? e.message : "events prune failed" }));
  const tracking = await syncActiveDelhivery().catch((e) => ({ error: e instanceof Error ? e.message : "tracking sync failed" }));
  await Promise.all([
    db().from("shop_customer_sessions").delete().lt("expires_at", now),
    db().from("shop_admin_sessions").delete().lt("expires_at", now),
    db().from("shop_auth_tokens").delete().lt("expires_at", new Date(Date.now() - 7 * 86_400_000).toISOString()),
    db().from("shop_carts").delete().like("owner_key", "g:%").lt("updated_at", new Date(Date.now() - 90 * 86_400_000).toISOString()),
    db().from("shop_webhook_events").delete().lt("received_at", new Date(Date.now() - 30 * 86_400_000).toISOString()),
    db().from("shop_rate_limits").delete().lt("expires_at", now), // expired rate-limit windows
    db().from("shop_login_codes").delete().lt("expires_at", new Date(Date.now() - 86_400_000).toISOString()), // one-time codes, a day after expiry
    db().from("shop_pincode_cache").delete().lt("fetched_at", new Date(Date.now() - 60 * 86_400_000).toISOString()),
  ]);
  return json({ ok: true, ...orders, tracking, customPrints, codConfirm, cartReminders, reviewRequests, reminders, loyaltyExpired, referrals, eventsPruned });
}
