import "server-only";
import { randomInt } from "node:crypto";
import { shopUrl } from "@/shop/config";
import { normalizeIndianMobile } from "@/shop/lib/india";
import { firstName } from "@/shop/lib/messaging";
import { randomToken, sha256 } from "./auth/crypto";
import { ensureCart, getOwnerKey, MAX_LINE_QTY, setCartCoupon } from "./cart";
import { db, must } from "./db";
import { canMessage, sendMessage } from "./messaging";
import { sendCartReminder } from "./notifications";
import { getSettings } from "./settings";

/**
 * Abandoned cart recovery. A cart becomes eligible once we know how to reach its
 * owner: a signed-in customer, or a guest who typed an email/mobile at checkout AND
 * ticked marketing consent. The cron sends ONE reminder per cart (email, plus
 * WhatsApp when set up and the shopper agreed to it), optionally with a single-use
 * coupon. Links carry a random token; only its hash is stored.
 */

const MAX_AGE_DAYS = 7; // don't remind about carts older than this
const BATCH = 50;

/** Opt-outs are stored as a hash of the lower-cased email or the 10-digit mobile. */
export const contactHash = (v: string) => sha256(`cart-optout|${v.trim().toLowerCase()}`);
const tenDigits = (phone: string | null) => (phone ? phone.replace(/\D/g, "").slice(-10) : null);

export const cartRestoreUrl = (token: string) => shopUrl(`/cart/restore/${token}`);
export const cartUnsubscribeUrl = (token: string) => shopUrl(`/cart/unsubscribe/${token}`);

export type CartContactInput = { email: string | null; phone: string | null; name: string | null; marketingOptIn: boolean; whatsappOptIn: boolean };

/**
 * Remember (or forget) how to reach the shopper about this cart. Guests are only
 * remembered with marketing consent; without it any saved contact is cleared.
 */
export async function saveCartContact(c: CartContactInput) {
  const settings = await getSettings();
  if (!settings.storefront.abandonedCartEnabled) return { saved: false };
  const ownerKey = await getOwnerKey(false);
  if (!ownerKey) return { saved: false };
  const id = await ensureCart(ownerKey);
  const signedIn = ownerKey.startsWith("c:");
  const email = c.email?.trim().toLowerCase() || null;
  const phone = c.phone ? normalizeIndianMobile(c.phone) : null;
  const keep = (signedIn || c.marketingOptIn) && Boolean(email || phone);
  const patch = keep
    ? {
        contact_email: email,
        contact_phone: phone,
        contact_name: c.name?.trim().slice(0, 120) || null,
        marketing_consent: c.marketingOptIn,
        whatsapp_consent: Boolean(phone && c.whatsappOptIn),
        contact_at: new Date().toISOString(),
      }
    : { contact_email: null, contact_phone: null, contact_name: null, marketing_consent: false, whatsapp_consent: false, contact_at: null };
  must(await db().from("shop_carts").update(patch).eq("id", id), "save cart contact");
  return { saved: keep };
}

type CartRow = {
  id: string; owner_key: string; updated_at: string; contact_email: string | null; contact_phone: string | null; contact_name: string | null;
  marketing_consent: boolean; whatsapp_consent: boolean;
};

async function optedOut(values: (string | null)[]) {
  const hashes = values.filter((v): v is string => Boolean(v)).map(contactHash);
  if (!hashes.length) return false;
  const { data } = await db().from("shop_cart_reminder_optouts").select("contact_hash").in("contact_hash", hashes).limit(1);
  return Boolean(data?.length);
}

async function newsletterUnsubscribed(email: string | null) {
  if (!email) return false;
  const { data } = await db().from("shop_newsletter").select("status").ilike("email", email).maybeSingle();
  return data?.status === "unsubscribed";
}

/** Has this shopper placed an order since they last touched the cart? Then there's nothing to recover. */
async function orderedSince(cart: CartRow, customerId: string | null, email: string | null) {
  let q = db().from("shop_orders").select("id").gte("created_at", cart.updated_at).limit(1);
  if (customerId) q = q.eq("customer_id", customerId);
  else if (email) q = q.ilike("email", email);
  else return false;
  const { data } = await q;
  return Boolean(data?.length);
}

function couponCode() {
  const abc = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let s = "";
  for (let i = 0; i < 8; i++) s += abc[randomInt(abc.length)];
  return `CART-${s}`;
}

async function createReminderCoupon(percent: number, days: number) {
  const ends = new Date(Date.now() + days * 86_400_000);
  for (let i = 0; i < 3; i++) {
    const code = couponCode();
    const { error } = await db().from("shop_coupons").insert({
      code, description: "Cart reminder (single use)", type: "percent", value: percent,
      usage_limit: 1, per_customer_limit: 1, ends_at: ends.toISOString(), is_active: true,
    });
    if (!error) return { code, percent, until: ends.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }) };
  }
  return null;
}

/** Cron: send the one reminder for carts left alone longer than the store's setting. */
export async function sendCartReminders(): Promise<{ sent: number; skipped: number }> {
  const settings = await getSettings();
  const s = settings.storefront;
  if (!s.abandonedCartEnabled) return { sent: 0, skipped: 0 };
  const idleBefore = new Date(Date.now() - s.abandonedCartHours * 3_600_000).toISOString();
  const notOlder = new Date(Date.now() - MAX_AGE_DAYS * 86_400_000).toISOString();
  const { data: carts } = await db()
    .from("shop_carts")
    .select("id, owner_key, updated_at, contact_email, contact_phone, contact_name, marketing_consent, whatsapp_consent")
    .is("reminder_sent_at", null)
    .lt("updated_at", idleBefore)
    .gt("updated_at", notOlder)
    .or("owner_key.like.c:%,and(marketing_consent.eq.true,or(contact_email.not.is.null,contact_phone.not.is.null))")
    .order("updated_at", { ascending: true })
    .limit(BATCH);

  let sent = 0, skipped = 0;
  for (const cart of (carts ?? []) as CartRow[]) {
    // Claim it first so two cron runs can never both send.
    const { data: claimed } = await db().from("shop_carts").update({ reminder_sent_at: new Date().toISOString() }).eq("id", cart.id).is("reminder_sent_at", null).select("id");
    if (!claimed?.length) continue;
    try {
      if (await remindOne(cart, s.abandonedCartCouponPercent, s.abandonedCartCouponDays)) sent++;
      else skipped++;
    } catch (e) {
      console.error("[shop] cart reminder failed:", e);
      skipped++;
    }
  }
  return { sent, skipped };
}

async function remindOne(cart: CartRow, couponPercent: number, couponDays: number): Promise<boolean> {
  const customerId = cart.owner_key.startsWith("c:") ? cart.owner_key.slice(2) : null;
  let email = cart.contact_email, phone = cart.contact_phone, name = cart.contact_name;
  if (customerId) {
    const { data: c } = await db().from("shop_customers").select("email, phone, full_name, status").eq("id", customerId).maybeSingle();
    if (!c || c.status !== "active") return false;
    email ||= c.email; name ||= c.full_name;
    if (cart.whatsapp_consent) phone ||= c.phone;
  }
  if (!email && !phone) return false;

  const { data: items } = await db()
    .from("shop_cart_items")
    .select("quantity, variant:shop_variants(title, is_active, product:shop_products(name, status))")
    .eq("cart_id", cart.id)
    .eq("saved_for_later", false);
  type Item = { quantity: number; variant: { title: string; is_active: boolean; product: { name: string; status: string } | null } | null };
  const live = ((items ?? []) as unknown as Item[]).filter((i) => i.variant?.is_active && i.variant.product?.status === "active");
  if (!live.length) return false;
  if (await optedOut([email, tenDigits(phone)])) return false;
  if (await newsletterUnsubscribed(email)) return false;
  if (await orderedSince(cart, customerId, email)) return false;

  const token = randomToken();
  const coupon = couponPercent > 0 ? await createReminderCoupon(couponPercent, couponDays) : null;
  must(await db().from("shop_carts").update({ reminder_token_hash: sha256(token), reminder_coupon: coupon?.code ?? null }).eq("id", cart.id), "cart reminder token");

  const link = cartRestoreUrl(token);
  const lines = live.map((i) => ({ name: i.variant!.title && i.variant!.title !== "Default" ? `${i.variant!.product!.name} (${i.variant!.title})` : i.variant!.product!.name, quantity: i.quantity }));
  let delivered = false;
  if (email) {
    await sendCartReminder({ email, name, items: lines, link, unsubscribe: cartUnsubscribeUrl(token), coupon });
    delivered = true;
  }
  if (phone && cart.whatsapp_consent && canMessage("cart_reminder")) {
    const r = await sendMessage(phone, "cart_reminder", [firstName(name ?? ""), link], ["whatsapp"]);
    delivered ||= r.ok;
  }
  return delivered;
}

type ReminderCart = { id: string; owner_key: string; contact_email: string | null; contact_phone: string | null; reminder_coupon: string | null };

async function cartByToken(token: string): Promise<ReminderCart | null> {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) return null;
  const { data } = await db().from("shop_carts").select("id, owner_key, contact_email, contact_phone, reminder_coupon").eq("reminder_token_hash", sha256(token)).maybeSingle();
  return (data as ReminderCart | null) ?? null;
}

/**
 * Restore link: copy the reminded cart's items into whoever opened it (the same
 * cart for the same shopper; a fresh cart on another device), apply the reminder's
 * coupon and mark the cart recovered.
 */
export async function restoreCart(token: string): Promise<boolean> {
  const source = await cartByToken(token);
  if (!source) return false;
  const ownerKey = (await getOwnerKey(true))!;
  const targetId = await ensureCart(ownerKey);
  if (targetId !== source.id) {
    // Another device or session: copy the items only — never sign anyone in.
    const { data: from } = await db().from("shop_cart_items").select("variant_id, customization, customization_key, quantity").eq("cart_id", source.id).eq("saved_for_later", false);
    const { data: mine } = await db().from("shop_cart_items").select("variant_id, customization_key").eq("cart_id", targetId);
    for (const it of from ?? []) {
      if ((mine ?? []).some((m) => m.variant_id === it.variant_id && m.customization_key === it.customization_key)) continue;
      await db().from("shop_cart_items").insert({ cart_id: targetId, ...it, quantity: Math.min(MAX_LINE_QTY, it.quantity) });
    }
  }
  if (source.reminder_coupon) await setCartCoupon(source.reminder_coupon, ownerKey).catch(() => undefined); // expired/used: just skip it
  await db().from("shop_carts").update({ recovered_at: new Date().toISOString() }).eq("id", source.id).is("recovered_at", null);
  return true;
}

/** Unsubscribe page: does the token exist, and has it already been used to opt out? */
export async function unsubscribeInfo(token: string) {
  const c = await cartByToken(token);
  if (!c) return null;
  return { optedOut: await optedOut([c.contact_email, tenDigits(c.contact_phone)]) };
}

/** Stop all future cart reminders to the email/mobile this reminder went to. */
export async function unsubscribeCartReminders(token: string): Promise<boolean> {
  const c = await cartByToken(token);
  if (!c) return false;
  let email = c.contact_email, phone = c.contact_phone;
  if (c.owner_key.startsWith("c:")) {
    const { data } = await db().from("shop_customers").select("email, phone").eq("id", c.owner_key.slice(2)).maybeSingle();
    email ||= data?.email ?? null;
    phone ||= data?.phone ?? null;
  }
  const rows = [email, tenDigits(phone)].filter((v): v is string => Boolean(v)).map((v) => ({ contact_hash: contactHash(v) }));
  if (rows.length) must(await db().from("shop_cart_reminder_optouts").upsert(rows, { onConflict: "contact_hash", ignoreDuplicates: true }), "cart reminder opt-out");
  return true;
}
