import "server-only";
import { generateReference } from "@/lib/reference";
import { hashIp } from "@/lib/rate-limit";
import { shopUrl } from "@/shop/config";
import { stateCode } from "@/shop/lib/india";
import { payLinkItemSchema, payLinkState, payLinkTotals, type PayLinkCreate, type PayLinkItem } from "@/shop/lib/pay-link";
import type { AddressInput } from "@/shop/lib/validation";
import { randomToken, sha256 } from "./auth/crypto";
import { db, must, ShopError } from "./db";
import { onlinePaymentsAvailable } from "./env";
import { sendPayLink } from "./notifications";
import { startRazorpay, type PlaceOrderResult } from "./checkout";
import { getSettings } from "./settings";

/**
 * Quote-to-order pay links (/pay/<secret>). Only the SHA-256 of the secret is stored, so a
 * link can be shown once (and re-issued with "new link"). Paying creates a normal shop order
 * through shop_place_order, which locks the link and allows one live order per link;
 * shop_mark_order_paid marks it used, so it works only once.
 */

export type PayLinkRow = {
  id: string; reference: string; enquiry_id: string | null; customer_name: string; email: string; phone: string;
  items: PayLinkItem[]; shipping_amount: number; total: number; note: string | null; valid_until: string;
  status: "active" | "used" | "cancelled"; order_id: string | null; created_at: string; used_at: string | null;
};

const COLS = "id, reference, enquiry_id, customer_name, email, phone, items, shipping_amount, total, note, valid_until, status, order_id, created_at, used_at";
const norm = (r: PayLinkRow): PayLinkRow => ({ ...r, total: Number(r.total), shipping_amount: Number(r.shipping_amount), items: (r.items ?? []).map((i) => payLinkItemSchema.parse(i)) });

async function totalsFor(items: PayLinkItem[], shipping: number, destinationState: string | null) {
  const s = await getSettings();
  return payLinkTotals(items, shipping, {
    pricesIncludeTax: s.tax.pricesIncludeTax,
    shippingGstRate: s.tax.shippingGstRate,
    storeStateCode: stateCode(s.store.state),
    destinationStateCode: destinationState ? stateCode(destinationState) : null,
  });
}

export async function listPayLinks(limit = 100) {
  const { data } = await db().from("shop_pay_links").select(`${COLS}, order:shop_orders!shop_pay_links_order_id_fkey (order_number, payment_status)`).order("created_at", { ascending: false }).limit(limit);
  return ((data ?? []) as unknown as (PayLinkRow & { order: { order_number: string; payment_status: string } | null })[]).map((r) => ({ ...norm(r), order: r.order, state: payLinkState(r) }));
}

/** Recent quote / bulk enquiries to prefill a link from. */
export async function recentEnquiries(limit = 30) {
  const { data } = await db()
    .from("enquiries")
    .select("reference, full_name, email, phone, project_title, quantity, quoted_amount_inr, status, enquiry_type")
    .not("status", "in", "(closed,spam)")
    .order("created_at", { ascending: false })
    .limit(limit);
  return (data ?? []) as { reference: string; full_name: string; email: string; phone: string; project_title: string; quantity: number; quoted_amount_inr: number | null; status: string; enquiry_type: string }[];
}

export async function createPayLink(input: PayLinkCreate, adminId: string) {
  const settings = await getSettings();
  if (!settings.storefront.payLinksEnabled) throw new ShopError("Turn on pay links in Store settings → Storefront features first.", 409, "disabled");
  let enquiryId: string | null = null;
  if (input.enquiryReference) {
    const { data } = await db().from("enquiries").select("id").eq("reference", input.enquiryReference).maybeSingle();
    if (!data) throw new ShopError("No enquiry with that reference.", 422, "enquiry", { enquiryReference: "No enquiry with that reference" });
    enquiryId = data.id;
  }
  const totals = await totalsFor(input.items, input.shippingAmount, null);
  if (totals.grandTotal <= 0) throw new ShopError("The total must be more than ₹0.", 422);
  const token = randomToken(24);
  const validUntil = new Date(Date.now() + input.validDays * 86_400_000).toISOString();
  let row: PayLinkRow | null = null;
  for (let attempt = 0; attempt < 4 && !row; attempt++) {
    const { data, error } = await db()
      .from("shop_pay_links")
      .insert({
        token_hash: sha256(token), reference: generateReference("PL"), enquiry_id: enquiryId, customer_name: input.customerName, email: input.email,
        phone: input.phone, items: input.items, shipping_amount: input.shippingAmount, total: totals.grandTotal, note: input.note, valid_until: validUntil, created_by: adminId,
      })
      .select(COLS)
      .single();
    if (data) row = norm(data as PayLinkRow);
    else if (error?.code !== "23505") must({ data: null, error }, "create pay link");
  }
  if (!row) throw new ShopError("Couldn't create the link. Please try again.", 500);
  if (enquiryId) await db().from("enquiries").update({ status: "quotation_sent", quoted_amount_inr: totals.grandTotal }).eq("id", enquiryId).in("status", ["received", "under_review"]);
  const url = shopUrl(`/pay/${token}`);
  const emailed = input.sendEmail ? (await sendPayLink({ email: row.email, customerName: row.customer_name, reference: row.reference, url, total: row.total, validUntil, items: row.items, note: row.note })).ok : false;
  return { link: row, url, emailed };
}

/** Issue a new secret (the old URL stops working), e.g. when the first one was lost. */
export async function rotatePayLink(id: string, sendEmail: boolean) {
  const { data } = await db().from("shop_pay_links").select(COLS).eq("id", id).maybeSingle();
  if (!data) throw new ShopError("Link not found.", 404);
  const l = norm(data as PayLinkRow);
  if (payLinkState(l) !== "active") throw new ShopError("Only active links can be re-issued.", 409);
  const token = randomToken(24);
  must(await db().from("shop_pay_links").update({ token_hash: sha256(token), updated_at: new Date().toISOString() }).eq("id", id).eq("status", "active"), "rotate link");
  const url = shopUrl(`/pay/${token}`);
  const emailed = sendEmail ? (await sendPayLink({ email: l.email, customerName: l.customer_name, reference: l.reference, url, total: l.total, validUntil: l.valid_until, items: l.items, note: l.note })).ok : false;
  return { link: l, url, emailed };
}

export async function cancelPayLink(id: string) {
  const { data } = await db().from("shop_pay_links").update({ status: "cancelled", updated_at: new Date().toISOString() }).eq("id", id).eq("status", "active").select("reference").maybeSingle();
  if (!data) throw new ShopError("Only active links can be cancelled.", 409);
  return data.reference as string;
}

/** Public lookup by secret. Returns null for unknown secrets (no hints). */
export async function getPayLink(token: string) {
  if (!/^[\w-]{20,64}$/.test(token)) return null;
  const { data } = await db().from("shop_pay_links").select(COLS).eq("token_hash", sha256(token)).maybeSingle();
  if (!data) return null;
  const l = norm(data as PayLinkRow);
  const order = l.order_id ? (await db().from("shop_orders").select("order_number, access_key, payment_status, status").eq("id", l.order_id).maybeSingle()).data : null;
  return { link: l, state: payLinkState(l), order: order as { order_number: string; access_key: string; payment_status: string; status: string } | null };
}

export async function payLinkPreview(token: string, state: string | null) {
  const found = await getPayLink(token);
  if (!found) return null;
  const totals = await totalsFor(found.link.items, found.link.shipping_amount, state);
  return { ...found, totals };
}

/** The customer pays: create (or resume) the shop order for this link and start Razorpay. */
export async function placePayLinkOrder(
  token: string,
  input: { idempotencyKey: string; shippingAddress: AddressInput; billingAddress: AddressInput | null; gstin: string | null; businessName: string | null; notes: string | null },
  ip: string,
): Promise<PlaceOrderResult> {
  const settings = await getSettings();
  if (!settings.storefront.payLinksEnabled) throw new ShopError("Payment links are not available right now. Please contact us.", 404);
  if (!onlinePaymentsAvailable(settings)) throw new ShopError("Online payment is not available right now. Please contact us.", 503, "payments_unavailable");
  const found = await getPayLink(token);
  if (!found) throw new ShopError("This payment link is not valid.", 404);
  if (found.state !== "active") throw new ShopError(found.state === "used" ? "This link has already been paid." : "This payment link has expired. Please contact us for a new one.", 410, "pay_link");
  const l = found.link;
  // A fresh attempt (new page load, maybe a corrected address) replaces an earlier unpaid one.
  const idem = sha256(`paylink|${l.id}|${input.idempotencyKey}`);
  if (l.order_id && found.order?.status === "pending_payment" && ["pending", "failed"].includes(found.order.payment_status)) {
    const { data: same } = await db().from("shop_orders").select("id").eq("id", l.order_id).eq("idempotency_key", idem).maybeSingle();
    if (same) return startRazorpay(same.id);
    await db().from("shop_orders").update({ status: "cancelled", cancelled_at: new Date().toISOString(), cancel_reason: "Replaced by a new payment attempt" }).eq("id", l.order_id).eq("status", "pending_payment");
  }
  const t = await totalsFor(l.items, l.shipping_amount, input.shippingAddress.state);
  const billing = input.billingAddress ?? input.shippingAddress;
  const accessKey = randomToken(24);
  const items = t.lines.map((pl, i) => ({
    variant_id: null, product_id: null, custom_print_id: null,
    product_name: l.items[i].description, variant_title: null, sku: `QUOTE-${l.reference}`, image_url: null, hsn_code: l.items[i].hsnCode,
    quantity: pl.quantity, unit_price: pl.unitPrice, customization: {}, line_subtotal: pl.lineSubtotal, discount: pl.discount,
    tax_rate: pl.gstRate, tax_amount: pl.taxAmount, line_total: pl.lineTotal,
  }));
  const addr = (a: AddressInput) => ({ ...a, country: "IN" });
  const proc = settings.shipping.processingDays;
  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

  for (let attempt = 0; attempt < 4; attempt++) {
    const { data, error } = await db().rpc("shop_place_order", {
      p_order: {
        order_number: generateReference("SO"),
        idempotency_key: idem,
        access_key: accessKey,
        owner_key: null, // a pay link never touches the customer's shop cart
        pay_link_id: l.id,
        customer_id: null,
        email: l.email,
        phone: input.shippingAddress.phone || l.phone,
        customer_name: l.customer_name,
        status: "pending_payment",
        payment_status: "pending",
        payment_method: "razorpay",
        shipping_address: addr(input.shippingAddress),
        billing_address: addr(billing),
        gstin: input.gstin,
        business_name: input.businessName,
        shipping_method: "quote",
        shipping_method_label: "As quoted",
        estimated_delivery_from: day(proc + 3),
        estimated_delivery_to: day(proc + 8),
        subtotal: t.subtotal,
        discount_total: t.discountTotal,
        shipping_total: t.shippingTotal,
        cod_fee: 0,
        tax_total: t.taxTotal,
        grand_total: t.grandTotal,
        advance_amount: 0,
        prices_include_tax: settings.tax.pricesIncludeTax,
        tax_breakdown: t.taxBreakdown,
        coupon_id: null,
        coupon_code: null,
        notes: [`Quote ${l.reference}`, input.notes].filter(Boolean).join(" — "),
        ip_hash: hashIp(ip),
      },
      p_items: items,
    });
    if (error) {
      if (error.code === "23505" && /order_number/.test(error.message + (error.details ?? ""))) continue;
      if ((error.message ?? "").startsWith("SHOP_PAY_LINK_INVALID")) throw new ShopError("This payment link has expired or was already used.", 410, "pay_link");
      console.error("[shop] pay link order failed:", error.code, error.message, error.details);
      throw new ShopError("We couldn't start the payment. Please try again.", 500);
    }
    return startRazorpay((data as { id: string }).id);
  }
  throw new ShopError("We couldn't start the payment. Please try again.", 500);
}
