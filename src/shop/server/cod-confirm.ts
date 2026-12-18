import "server-only";
import { formatINR } from "@/shop/lib/money";
import { firstName, lastTen } from "@/shop/lib/messaging";
import { cashDueOnDelivery } from "@/shop/lib/payment";
import { randomToken, sha256 } from "./auth/crypto";
import { db } from "./db";
import { canMessage, sendMessage } from "./messaging";
import { sendCodConfirmRequest } from "./notifications";
import { addEvent, cancelOrder, getOrderById, type OrderRow } from "./orders";
import { getSettings } from "./settings";
import { shopUrl } from "@/shop/config";

/**
 * COD confirmation. Once a COD order is placed (or a partial-COD advance is paid) the customer is
 * asked to confirm: by WhatsApp (reply YES or tap the link), SMS (tap the link) or — when neither is
 * set up — by email. The link opens a page with a button, so link previews can't confirm by themselves.
 * Unconfirmed orders are flagged in the admin after N hours and full-COD orders can be cancelled after M hours.
 */

export const codConfirmUrl = (token: string) => shopUrl(`/confirm/${token}`);

type Pending = Pick<OrderRow, "id" | "order_number" | "customer_name" | "phone" | "email" | "payment_method" | "payment_status" | "grand_total" | "advance_amount" | "paid_at">;

/** Starts confirmation for an order that now waits for cash on delivery. Safe to call twice. */
export async function startCodConfirmation(orderId: string) {
  const settings = await getSettings();
  if (!settings.payments.codConfirmEnabled) return;
  const o = await getOrderById(orderId);
  if (!o || o.payment_status !== "cod_pending" || o.cod_confirm_status) return;
  const token = randomToken(24);
  const { data } = await db()
    .from("shop_orders")
    .update({ cod_confirm_status: "pending", cod_confirm_token_hash: sha256(token), cod_confirm_sent_at: new Date().toISOString() })
    .eq("id", orderId)
    .is("cod_confirm_status", null)
    .select("id");
  if (!data?.length) return; // someone else started it
  await sendConfirmRequest(o, token);
}

async function sendConfirmRequest(o: Pending, token: string) {
  const link = codConfirmUrl(token);
  const due = formatINR(cashDueOnDelivery(o));
  let channel = "email";
  if (canMessage("cod_confirm")) {
    const r = await sendMessage(o.phone, "cod_confirm", [firstName(o.customer_name), o.order_number, due, link]);
    if (r.ok) channel = r.channel;
  }
  if (channel === "email") await sendCodConfirmRequest({ email: o.email, customerName: o.customer_name, orderNumber: o.order_number, amount: due, link });
  await db().from("shop_orders").update({ cod_confirm_channel: channel }).eq("id", o.id);
  await addEvent(o.id, { note: `Asked the customer to confirm this cash-on-delivery order (${channel === "sms" ? "SMS" : channel === "whatsapp" ? "WhatsApp" : "email"}).`, visible: false });
}

/** Issues a fresh link and asks again (admin "Resend"). */
export async function resendCodConfirmation(orderId: string) {
  const o = await getOrderById(orderId);
  if (!o || o.cod_confirm_status !== "pending") return false;
  const token = randomToken(24);
  await db().from("shop_orders").update({ cod_confirm_token_hash: sha256(token), cod_confirm_sent_at: new Date().toISOString(), cod_confirm_flagged_at: null }).eq("id", orderId);
  await sendConfirmRequest(o, token);
  return true;
}

export type ConfirmPage = { state: "pending" | "confirmed" | "closed"; orderNumber: string; amount: string } | null;

/** What the /confirm/<token> page shows. */
export async function confirmPageData(token: string): Promise<ConfirmPage> {
  if (!/^[\w-]{20,64}$/.test(token)) return null;
  const { data } = await db().from("shop_orders").select("order_number, status, cod_confirm_status, payment_method, payment_status, grand_total, advance_amount, paid_at").eq("cod_confirm_token_hash", sha256(token)).maybeSingle();
  if (!data) return null;
  const amount = formatINR(cashDueOnDelivery(data as Parameters<typeof cashDueOnDelivery>[0]));
  if (data.cod_confirm_status === "confirmed") return { state: "confirmed", orderNumber: data.order_number, amount };
  if (data.cod_confirm_status !== "pending" || ["cancelled", "refunded"].includes(data.status)) return { state: "closed", orderNumber: data.order_number, amount };
  return { state: "pending", orderNumber: data.order_number, amount };
}

async function markConfirmed(match: { column: "cod_confirm_token_hash" | "id"; value: string }, via: string) {
  const { data } = await db()
    .from("shop_orders")
    .update({ cod_confirm_status: "confirmed", cod_confirmed_at: new Date().toISOString(), cod_confirm_channel: via })
    .eq(match.column, match.value)
    .eq("cod_confirm_status", "pending")
    .not("status", "in", "(cancelled,refunded)")
    .select("id, order_number");
  const row = data?.[0];
  if (!row) return null;
  await addEvent(row.id, { note: via === "admin" ? "COD order marked as confirmed by the team." : "Customer confirmed the cash-on-delivery order.", actor: via === "admin" ? "admin" : "customer" });
  return row as { id: string; order_number: string };
}

/** Customer tapped "Confirm order" on the link page. */
export const confirmByToken = (token: string) => (/^[\w-]{20,64}$/.test(token) ? markConfirmed({ column: "cod_confirm_token_hash", value: sha256(token) }, "link") : Promise.resolve(null));

/** Customer tapped "Confirm order" on their order page (they opened it with the order's secret key or are signed in). */
export const confirmByOrder = (orderId: string) => markConfirmed({ column: "id", value: orderId }, "order page");

/** Team confirmed on the phone. */
export const confirmByAdmin = (orderId: string) => markConfirmed({ column: "id", value: orderId }, "admin");

/** WhatsApp reply from a customer: confirms their most recent order that is waiting for confirmation. */
export async function confirmByPhone(fromPhone: string, reply: "yes" | "no") {
  const since = new Date(Date.now() - 14 * 86_400_000).toISOString();
  const { data } = await db().from("shop_orders").select("id, phone").eq("cod_confirm_status", "pending").gte("created_at", since).order("created_at", { ascending: false }).limit(200);
  const want = lastTen(fromPhone);
  const match = (data ?? []).find((o) => lastTen(o.phone ?? "") === want);
  if (!match) return null;
  if (reply === "no") {
    await addEvent(match.id, { note: "Customer replied NO to the COD confirmation on WhatsApp — please call them.", visible: false });
    await db().from("shop_orders").update({ cod_confirm_flagged_at: new Date().toISOString() }).eq("id", match.id).is("cod_confirm_flagged_at", null);
    return null;
  }
  return markConfirmed({ column: "id", value: match.id }, "whatsapp");
}

/** Cron: flag unconfirmed orders after N hours; cancel unconfirmed full-COD orders after M hours (if set). */
export async function sweepCodConfirmations() {
  const settings = await getSettings();
  const p = settings.payments;
  if (!p.codConfirmEnabled) return { flagged: 0, cancelled: 0 };
  const now = Date.now();
  const flagBefore = new Date(now - p.codConfirmFlagHours * 3_600_000).toISOString();
  const { data: toFlag } = await db()
    .from("shop_orders")
    .update({ cod_confirm_flagged_at: new Date().toISOString() })
    .eq("cod_confirm_status", "pending")
    .is("cod_confirm_flagged_at", null)
    .lt("cod_confirm_sent_at", flagBefore)
    .select("id");
  for (const o of toFlag ?? []) await addEvent(o.id, { note: `Not confirmed by the customer within ${p.codConfirmFlagHours} h — please call before dispatch.`, visible: false });

  let cancelled = 0;
  if (p.codAutoCancelHours > 0) {
    const cancelBefore = new Date(now - p.codAutoCancelHours * 3_600_000).toISOString();
    const { data: late } = await db()
      .from("shop_orders")
      .select("id")
      .eq("cod_confirm_status", "pending")
      .eq("payment_method", "cod") // partial COD paid an advance: only flagged, never auto-cancelled
      .in("status", ["processing", "payment_confirmed"])
      .lt("cod_confirm_sent_at", cancelBefore)
      .limit(50);
    for (const o of late ?? []) {
      // Claim it first so two cron runs can't cancel the same order twice.
      const { data: claimed } = await db().from("shop_orders").update({ cod_confirm_status: "cancelled" }).eq("id", o.id).eq("cod_confirm_status", "pending").select("id");
      if (!claimed?.length) continue;
      try {
        await cancelOrder(o.id, { actor: "system", reason: `Cash-on-delivery order not confirmed within ${p.codAutoCancelHours} hours` });
        cancelled++;
      } catch (e) {
        console.error("[shop] COD auto-cancel failed:", e);
        await db().from("shop_orders").update({ cod_confirm_status: "pending" }).eq("id", o.id);
      }
    }
  }
  return { flagged: toFlag?.length ?? 0, cancelled };
}
