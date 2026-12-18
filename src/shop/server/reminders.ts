import "server-only";
import { z } from "zod";
import { shopUrl } from "@/shop/config";
import { campaignDue, reorderReminderDue } from "@/shop/lib/after-sales";
import { emailSchema } from "@/shop/lib/validation";
import { randomToken } from "./auth/crypto";
import { db, must, ShopError } from "./db";
import { sendReminder } from "./notifications";
import { addEvent } from "./orders";
import { getSettings } from "./settings";

/**
 * Re-order and occasion reminders (Phase 4). Strictly opt-in: a customer subscribes from their
 * order page. Every email has an unsubscribe link (/reminders/unsubscribe/<token>, a page with a
 * button so link scanners can't unsubscribe people); unsubscribed addresses and addresses that
 * left the newsletter are never emailed. The team schedules occasion campaigns in Admin → Reminders.
 */

export const reminderUnsubscribeUrl = (token: string) => shopUrl(`/reminders/unsubscribe/${token}`);
const BATCH = 200;

export async function subscribeReminders(s: { email: string; name: string | null; customerId: string | null; source: string }) {
  const email = emailSchema.parse(s.email);
  const { data: row } = await db().from("shop_reminder_subscribers").select("id, unsubscribed_at").ilike("email", email).maybeSingle();
  if (row) {
    // An explicit new opt-in turns reminders back on.
    if (row.unsubscribed_at) must(await db().from("shop_reminder_subscribers").update({ unsubscribed_at: null, subscribed_at: new Date().toISOString(), source: s.source }).eq("id", row.id), "resubscribe");
    return;
  }
  const { error } = await db().from("shop_reminder_subscribers").insert({ email, name: s.name, customer_id: s.customerId, unsubscribe_token: randomToken(24), source: s.source });
  if (error && error.code !== "23505") throw new ShopError("Couldn't save that. Please try again.", 500);
}

export async function isSubscribed(email: string) {
  const { data } = await db().from("shop_reminder_subscribers").select("unsubscribed_at").ilike("email", email).maybeSingle();
  return !!data && !data.unsubscribed_at;
}

const tokenOk = (t: string) => /^[\w-]{20,64}$/.test(t);

export async function unsubscribePageData(token: string) {
  if (!tokenOk(token)) return null;
  const { data } = await db().from("shop_reminder_subscribers").select("email, unsubscribed_at").eq("unsubscribe_token", token).maybeSingle();
  if (!data) return null;
  const [user, domain] = String(data.email).split("@");
  return { masked: `${user.slice(0, 2)}${"•".repeat(Math.max(1, user.length - 2))}@${domain}`, unsubscribed: !!data.unsubscribed_at };
}

export async function unsubscribeByToken(token: string) {
  if (!tokenOk(token)) throw new ShopError("This link isn't valid.", 404);
  const { data } = await db().from("shop_reminder_subscribers").update({ unsubscribed_at: new Date().toISOString() }).eq("unsubscribe_token", token).is("unsubscribed_at", null).select("id");
  if (!data?.length) {
    const exists = await unsubscribePageData(token);
    if (!exists) throw new ShopError("This link isn't valid.", 404);
  }
}

type Subscriber = { id: string; email: string; name: string | null; unsubscribe_token: string };

async function newsletterLeft(emails: string[]) {
  if (!emails.length) return new Set<string>();
  const { data } = await db().from("shop_newsletter").select("email").eq("status", "unsubscribed").in("email", emails.map((e) => e.toLowerCase()));
  return new Set((data ?? []).map((r) => String(r.email).toLowerCase()));
}

// ── Campaigns (admin) ──────────────────────────────────────────────────────
export const campaignSchema = z.object({
  id: z.uuid().optional(),
  name: z.string().trim().min(1).max(120),
  subject: z.string().trim().min(1).max(150),
  message: z.string().trim().min(1).max(2000),
  occasionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date"),
  daysBefore: z.number().int().min(0).max(60),
  couponCode: z.string().trim().max(40).regex(/^[A-Za-z0-9_-]*$/, "Letters, numbers, - and _ only").optional().default(""),
  linkPath: z.string().trim().max(200).regex(/^\/[A-Za-z0-9/_?=&.-]*$/, "A path on this shop, like /collections/diwali").optional().default("/"),
});
export type CampaignInput = z.input<typeof campaignSchema>;

export async function saveCampaign(input: CampaignInput) {
  const c = campaignSchema.parse(input);
  const row = { name: c.name, subject: c.subject, message: c.message, occasion_date: c.occasionDate, days_before: c.daysBefore, coupon_code: c.couponCode || null, link_path: c.linkPath || "/" };
  if (c.id) {
    const upd = must(await db().from("shop_reminder_campaigns").update(row).eq("id", c.id).in("status", ["draft", "scheduled"]).select("id"), "save campaign");
    if (!upd?.length) throw new ShopError("Only draft or scheduled campaigns can be edited.", 409);
    return c.id;
  }
  const ins = must(await db().from("shop_reminder_campaigns").insert(row).select("id").single(), "add campaign") as { id: string };
  return ins.id;
}

export async function setCampaignStatus(id: string, status: "draft" | "scheduled" | "cancelled") {
  const from = status === "scheduled" ? ["draft", "cancelled"] : ["draft", "scheduled", "sending"];
  const upd = must(await db().from("shop_reminder_campaigns").update({ status }).eq("id", id).in("status", from).select("id"), "update campaign");
  if (!upd?.length) throw new ShopError("That campaign can't be changed now.", 409);
}

// ── Cron ───────────────────────────────────────────────────────────────────
/** Sends due occasion campaigns and "order again" reminders, in batches. */
export async function sendDueReminders(): Promise<{ campaigns: number; reorder: number }> {
  const settings = await getSettings();
  if (!settings.afterSales.remindersEnabled) return { campaigns: 0, reorder: 0 };
  let campaigns = 0;
  let budget = BATCH;
  const { data: list } = await db().from("shop_reminder_campaigns").select("*").in("status", ["scheduled", "sending"]).order("occasion_date").limit(10);
  for (const c of (list ?? []) as { id: string; subject: string; name: string; message: string; occasion_date: string; days_before: number; coupon_code: string | null; link_path: string }[]) {
    if (!campaignDue(c.occasion_date, c.days_before)) {
      // Past the occasion: stop.
      if (Date.parse(`${c.occasion_date}T00:00:00+05:30`) + 86_400_000 <= Date.now()) await db().from("shop_reminder_campaigns").update({ status: "sent", sent_at: new Date().toISOString() }).eq("id", c.id);
      continue;
    }
    if (budget <= 0) break;
    const { data: sentTo } = await db().from("shop_reminder_sends").select("subscriber_id").eq("campaign_id", c.id);
    const done = new Set((sentTo ?? []).map((r) => r.subscriber_id as string));
    const { data: subs } = await db().from("shop_reminder_subscribers").select("id, email, name, unsubscribe_token").is("unsubscribed_at", null).order("subscribed_at").limit(5000);
    const todo = ((subs ?? []) as Subscriber[]).filter((s) => !done.has(s.id)).slice(0, budget);
    if (!todo.length) {
      await db().from("shop_reminder_campaigns").update({ status: "sent", sent_at: new Date().toISOString() }).eq("id", c.id);
      continue;
    }
    await db().from("shop_reminder_campaigns").update({ status: "sending" }).eq("id", c.id).eq("status", "scheduled");
    const left = await newsletterLeft(todo.map((s) => s.email));
    let n = 0;
    for (const s of todo) {
      // Claim first (primary key): a parallel run can't email the same person twice.
      const { error } = await db().from("shop_reminder_sends").insert({ campaign_id: c.id, subscriber_id: s.id });
      if (error) continue;
      budget--;
      if (left.has(s.email.toLowerCase())) continue;
      const r = await sendReminder({ email: s.email, name: s.name, subject: c.subject, title: c.name, message: c.message, link: shopUrl(c.link_path), linkLabel: "Shop now", coupon: c.coupon_code, unsubscribe: reminderUnsubscribeUrl(s.unsubscribe_token) });
      if (r.ok) n++;
    }
    if (n) {
      const { data: cur } = await db().from("shop_reminder_campaigns").select("sent_count").eq("id", c.id).single();
      await db().from("shop_reminder_campaigns").update({ sent_count: Number(cur?.sent_count ?? 0) + n }).eq("id", c.id);
      await db().from("shop_reminder_subscribers").update({ last_sent_at: new Date().toISOString() }).in("id", todo.map((s) => s.id));
    }
    campaigns += n;
  }

  // "Order again": N days after delivery, for subscribers only, once per order.
  let reorder = 0;
  const days = settings.afterSales.reorderReminderDays;
  if (days > 0 && budget > 0) {
    const now = Date.now();
    const { data: orders } = await db()
      .from("shop_orders")
      .select("id, order_number, access_key, email, customer_name, delivered_at, reorder_reminder_sent_at")
      .eq("status", "delivered")
      .is("reorder_reminder_sent_at", null)
      .lte("delivered_at", new Date(now - days * 86_400_000).toISOString())
      .gte("delivered_at", new Date(now - (days + 14) * 86_400_000).toISOString())
      .limit(Math.min(budget, 100));
    const rows = (orders ?? []) as { id: string; order_number: string; access_key: string; email: string; customer_name: string; delivered_at: string | null; reorder_reminder_sent_at: string | null }[];
    if (rows.length) {
      const { data: subs } = await db().from("shop_reminder_subscribers").select("id, email, name, unsubscribe_token").is("unsubscribed_at", null).in("email", [...new Set(rows.map((o) => o.email.toLowerCase()))]);
      const byEmail = new Map(((subs ?? []) as Subscriber[]).map((s) => [s.email.toLowerCase(), s]));
      const left = await newsletterLeft(rows.map((o) => o.email));
      for (const o of rows) {
        const sub = byEmail.get(o.email.toLowerCase());
        if (!sub || left.has(o.email.toLowerCase()) || !reorderReminderDue(o.delivered_at, days, o.reorder_reminder_sent_at)) continue;
        const { data: claimed } = await db().from("shop_orders").update({ reorder_reminder_sent_at: new Date().toISOString() }).eq("id", o.id).is("reorder_reminder_sent_at", null).select("id");
        if (!claimed?.length) continue;
        const link = shopUrl(`/order/${encodeURIComponent(o.order_number)}?key=${encodeURIComponent(o.access_key)}`);
        const r = await sendReminder({
          email: o.email, name: o.customer_name, subject: "Time for another print?", title: "Order again",
          message: `Loved your order ${o.order_number}? You can order the same items again in one tap — or pick something new.`,
          link, linkLabel: "Order again", coupon: null, unsubscribe: reminderUnsubscribeUrl(sub.unsubscribe_token),
        });
        await addEvent(o.id, { note: `“Order again” reminder ${r.ok ? "sent" : "failed"}.`, visible: false });
        if (r.ok) reorder++;
      }
    }
  }
  return { campaigns, reorder };
}
