import "server-only";
import webpush from "web-push";
import type { OrderUpdateKind } from "@/shop/lib/after-sales";
import { pushMessage } from "@/shop/lib/pwa";
import { db, ShopError } from "./db";
import { shopEnv, shopIntegrations } from "./env";
import { orderLink } from "./notifications";
import type { OrderRow } from "./orders";
import { getSettings } from "./settings";

/**
 * Web Push for order updates (Phase 8). Off unless VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY are set and
 * the store setting is on. Customers opt in per device on their order page.
 */

export async function pushAvailable() {
  return shopIntegrations.push && (await getSettings()).app.pushEnabled;
}

let configured = false;
async function configure() {
  if (configured) return;
  const s = await getSettings();
  const subject = shopEnv.vapid.subject || `mailto:${s.store.supportEmail || s.store.email || "support@3dprintmonk.com"}`;
  webpush.setVapidDetails(subject.startsWith("mailto:") || subject.startsWith("https://") ? subject : `mailto:${subject}`, shopEnv.vapid.publicKey, shopEnv.vapid.privateKey);
  configured = true;
}

export async function savePushSubscription(orderId: string, customerId: string | null, sub: { endpoint: string; p256dh: string; auth: string }) {
  const { count } = await db().from("shop_push_subscriptions").select("id", { count: "exact", head: true }).eq("order_id", orderId);
  if ((count ?? 0) >= 10) throw new ShopError("Updates are already on for this order on 10 devices.", 409);
  const { error } = await db().from("shop_push_subscriptions").upsert(
    { endpoint: sub.endpoint, p256dh: sub.p256dh, auth: sub.auth, order_id: orderId, customer_id: customerId, failures: 0 },
    { onConflict: "endpoint,order_id" },
  );
  if (error) throw new ShopError("Couldn't turn on notifications. Please try again.", 500);
}

export async function removePushSubscription(orderId: string, endpoint: string) {
  await db().from("shop_push_subscriptions").delete().eq("order_id", orderId).eq("endpoint", endpoint);
}

export async function isSubscribed(orderId: string, endpoint: string) {
  const { count } = await db().from("shop_push_subscriptions").select("id", { count: "exact", head: true }).eq("order_id", orderId).eq("endpoint", endpoint);
  return (count ?? 0) > 0;
}

/** Sends the update to every device following the order. Returns how many got it. Never throws. */
export async function sendOrderPush(o: OrderRow, kind: OrderUpdateKind): Promise<number> {
  try {
    if (!(await pushAvailable())) return 0;
    const { data } = await db().from("shop_push_subscriptions").select("id, endpoint, p256dh, auth, failures").eq("order_id", o.id).limit(10);
    if (!data?.length) return 0;
    await configure();
    const msg = pushMessage(kind, o.order_number, { courier: o.shipments.at(-1)?.carrier ?? null });
    const payload = JSON.stringify({ ...msg, url: orderLink(o), tag: `order-${o.order_number}` });
    let sent = 0;
    for (const s of data) {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 86_400, urgency: "normal", timeout: 10_000 });
        sent++;
        await db().from("shop_push_subscriptions").update({ last_sent_at: new Date().toISOString(), failures: 0 }).eq("id", s.id);
      } catch (e) {
        const status = (e as { statusCode?: number }).statusCode;
        // Gone for good (unsubscribed / expired), or failing repeatedly: forget the device.
        if (status === 404 || status === 410 || s.failures >= 4) await db().from("shop_push_subscriptions").delete().eq("endpoint", s.endpoint);
        else await db().from("shop_push_subscriptions").update({ failures: s.failures + 1 }).eq("id", s.id);
        console.error(`[shop] push ${kind} for ${o.order_number} failed:`, status ?? (e instanceof Error ? e.message : e));
      }
    }
    return sent;
  } catch (e) {
    console.error(`[shop] push ${kind} failed:`, e);
    return 0;
  }
}
