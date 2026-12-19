import "server-only";
import { esc, layout, rows, sendEmail, type SendResult } from "@/lib/email";
import { serverEnv } from "@/lib/env";
import { shopUrl } from "@/shop/config";
import { formatINR } from "@/shop/lib/money";
import { onlineAmountDue } from "@/shop/lib/payment";
import { isHttpsUrl } from "@/shop/lib/url";
import { getSettings } from "./settings";
import { formatDeliveryRange } from "@/shop/lib/delivery";
import type { Vars } from "@/shop/lib/templates";
import { customEmail } from "./templates";

/**
 * Transactional shop emails, sent through the site's existing Resend setup
 * (RESEND_API_KEY / EMAIL_FROM). Failures are logged and never break the flow
 * that triggered them (orders and payments are already saved first).
 */

export type EmailOrder = {
  order_number: string;
  access_key: string;
  customer_name: string;
  email: string;
  phone: string;
  payment_method: string;
  payment_status: string;
  status: string;
  grand_total: number;
  subtotal: number;
  discount_total: number;
  shipping_total: number;
  cod_fee: number;
  /** Partial COD: the part paid online (0 for other methods). */
  advance_amount?: number;
  /** Discount for paying online (part of discount_total). */
  prepaid_discount?: number;
  /** Phase 5 (all part of discount_total, except the gift-wrap fee). */
  loyalty_discount?: number;
  loyalty_points_redeemed?: number;
  referral_discount?: number;
  gift_wrap_fee?: number;
  gift_message?: string | null;
  tax_total: number;
  coupon_code: string | null;
  shipping_address: { fullName: string; line1: string; line2?: string | null; city: string; state: string; pincode: string; phone: string };
  shipping_method_label: string | null;
  estimated_delivery_from: string | null;
  estimated_delivery_to: string | null;
  invoice_number?: string | null;
  items: { product_name: string; variant_title: string | null; quantity: number; line_total: number; customization: Record<string, unknown> }[];
};

const btn = (href: string, label: string) =>
  `<p style="margin:24px 0"><a href="${esc(href)}" style="display:inline-block;background:#ff6a13;color:#0c0806;font-weight:700;text-decoration:none;padding:12px 22px;border-radius:999px">${esc(label)}</a></p>`;
const p = (html: string) => `<p style="font-size:15px;line-height:1.6;margin:0 0 12px">${html}</p>`;
const small = (html: string) => `<p style="font-size:12px;line-height:1.6;color:#6b5d53;margin:16px 0 0">${html}</p>`;

export const orderLink = (o: { order_number: string; access_key: string }) => shopUrl(`/order/${encodeURIComponent(o.order_number)}?key=${encodeURIComponent(o.access_key)}`);

function itemsTable(o: EmailOrder) {
  const lines = o.items
    .map((i) => {
      const custom = Object.entries(i.customization ?? {})
        .map(([, v]) => (v === true ? "" : String(v)))
        .filter(Boolean)
        .join(" · ");
      return `<tr><td style="padding:8px 0;border-bottom:1px solid #f2ebe4;font-size:14px">${esc(i.product_name)}${i.variant_title ? ` <span style="color:#6b5d53">— ${esc(i.variant_title)}</span>` : ""}${custom ? `<br><span style="color:#6b5d53;font-size:12px">${esc(custom)}</span>` : ""}</td><td style="padding:8px 0;border-bottom:1px solid #f2ebe4;font-size:14px;text-align:center">× ${i.quantity}</td><td style="padding:8px 0;border-bottom:1px solid #f2ebe4;font-size:14px;text-align:right">${formatINR(i.line_total)}</td></tr>`;
    })
    .join("");
  // Coupon, bundle and bulk discounts: everything not shown on its own row below.
  const other = Math.round((o.discount_total - (o.prepaid_discount ?? 0) - (o.loyalty_discount ?? 0) - (o.referral_discount ?? 0)) * 100) / 100;
  const sum = (label: string, v: number, bold = false) =>
    `<tr><td colspan="2" style="padding:4px 0;font-size:14px;${bold ? "font-weight:700" : "color:#6b5d53"}">${esc(label)}</td><td style="padding:4px 0;font-size:14px;text-align:right;${bold ? "font-weight:700" : ""}">${formatINR(v)}</td></tr>`;
  return `<table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;margin:16px 0">${lines}
${sum("Subtotal", o.subtotal)}${other > 0.004 ? sum(`Discount${o.coupon_code ? ` (${o.coupon_code})` : ""}`, -other) : ""}${(o.referral_discount ?? 0) > 0.004 ? sum("Referral discount", -(o.referral_discount ?? 0)) : ""}${(o.prepaid_discount ?? 0) > 0.004 ? sum("Online payment discount", -(o.prepaid_discount ?? 0)) : ""}${(o.loyalty_discount ?? 0) > 0.004 ? sum(`Loyalty points (${o.loyalty_points_redeemed ?? 0})`, -(o.loyalty_discount ?? 0)) : ""}
${sum(`Shipping${o.shipping_method_label ? ` — ${o.shipping_method_label}` : ""}`, o.shipping_total)}${o.cod_fee > 0 ? sum("Cash on delivery fee", o.cod_fee) : ""}${(o.gift_wrap_fee ?? 0) > 0 ? sum("Gift wrap", o.gift_wrap_fee ?? 0) : ""}
${sum("Total (incl. GST)", o.grand_total, true)}<tr><td colspan="3" style="font-size:12px;color:#6b5d53;padding-top:2px">Includes GST of ${formatINR(o.tax_total)}</td></tr></table>`;
}

const address = (a: EmailOrder["shipping_address"]) =>
  `${esc(a.fullName)}<br>${esc(a.line1)}${a.line2 ? `<br>${esc(a.line2)}` : ""}<br>${esc(a.city)}, ${esc(a.state)} ${esc(a.pincode)}<br>${esc(a.phone)}`;

async function adminRecipients() {
  const s = await getSettings();
  return s.notifications.adminEmails.length ? s.notifications.adminEmails : serverEnv.businessNotificationEmails;
}

type Tpl = { key: string; vars: Vars; details: string };

async function toCustomer(to: string, subject: string, title: string, body: string, text: string, opts: { always?: boolean; tpl?: Tpl } = {}): Promise<SendResult> {
  const s = await getSettings();
  // Sign-in codes are always sent: the customer can't sign in without them.
  if (!s.notifications.customerEmails && !opts.always) return { ok: false, error: "customer emails disabled in settings" };
  // Phase 6: wording from Admin → Message templates replaces the opening text; the details stay.
  if (opts.tpl) {
    const custom = await customEmail(opts.tpl.key, opts.tpl.vars);
    if (custom) {
      subject = custom.subject;
      body = custom.paragraphs.map((x) => p(x)).join("") + opts.tpl.details;
      text = `${custom.text}\n\n${text}`;
    }
  }
  const support = s.store.supportEmail || s.store.email;
  const res = await sendEmail({
    to: [to],
    subject,
    html: layout(title, `${body}${support ? small(`Questions? Reply to this email or write to <a href="mailto:${esc(support)}">${esc(support)}</a>.`) : ""}`),
    text,
    replyTo: support || undefined,
  });
  if (!res.ok) console.error(`[shop] email "${subject}" to customer failed:`, res.error);
  return res;
}

// ── Account emails ─────────────────────────────────────────────────────────
export function sendWelcomeVerification(c: { email: string; fullName: string }, token: string) {
  const link = shopUrl(`/account/verify?token=${encodeURIComponent(token)}`);
  return toCustomer(
    c.email,
    "Welcome to the 3D PRINTMONK Shop — confirm your email",
    "Welcome to the 3D PRINTMONK Shop",
    p(`Hi ${esc(c.fullName.split(" ")[0])},`) + p("Thanks for creating an account. Please confirm your email address so we can keep your orders and account secure.") + btn(link, "Confirm my email") + small("This link is valid for 48 hours. If you didn't create an account, you can ignore this email."),
    `Confirm your email: ${link}`,
  );
}

export function sendVerification(c: { email: string; fullName: string }, token: string) {
  const link = shopUrl(`/account/verify?token=${encodeURIComponent(token)}`);
  return toCustomer(c.email, "Confirm your email address", "Confirm your email", p(`Hi ${esc(c.fullName.split(" ")[0])},`) + p("Please confirm your email address:") + btn(link, "Confirm my email") + small("Valid for 48 hours."), `Confirm your email: ${link}`);
}

export function sendPasswordReset(to: { email: string; fullName: string }, token: string, kind: "customer" | "admin" = "customer") {
  const link = shopUrl(kind === "admin" ? `/admin/reset?token=${encodeURIComponent(token)}` : `/account/reset?token=${encodeURIComponent(token)}`);
  return sendEmail({
    to: [to.email],
    subject: kind === "admin" ? "Reset your 3D PRINTMONK admin password" : "Reset your 3D PRINTMONK password",
    html: layout("Reset your password", p(`Hi ${esc(to.fullName.split(" ")[0])},`) + p("We received a request to reset your password. This link works once and expires in 1 hour.") + btn(link, "Choose a new password") + small("If you didn't ask for this, ignore this email — your password won't change.")),
    text: `Reset your password (valid 1 hour): ${link}`,
  }).then((r) => {
    if (!r.ok) console.error("[shop] password reset email failed:", r.error);
    return r;
  });
}

// ── Order emails ───────────────────────────────────────────────────────────
const firstName = (n: string | null | undefined) => (n ?? "").trim().split(/\s+/)[0] || "there";
const orderVars = (o: EmailOrder) => ({ name: firstName(o.customer_name), order_number: o.order_number, order_link: orderLink(o) });
/** Partial COD balance still to be paid in cash on delivery. */
const balanceDue = (o: EmailOrder) => Math.round((o.grand_total - Number(o.advance_amount ?? 0)) * 100) / 100;

export function sendOrderConfirmation(o: EmailOrder) {
  const cod = o.payment_method === "cod";
  const partial = o.payment_method === "cod_advance";
  const eta = formatDeliveryRange(o.estimated_delivery_from, o.estimated_delivery_to, { weekday: false, longMonth: true });
  const details =
    itemsTable(o) +
    `<h2 style="font-size:15px;margin:16px 0 6px">Delivering to</h2><p style="font-size:14px;line-height:1.6;margin:0">${address(o.shipping_address)}</p>` +
    btn(orderLink(o), "View or track your order");
  const paymentNote = cod ? `You chose Cash on Delivery — please keep ${formatINR(o.grand_total)} ready when it arrives.` : partial ? `We've received your advance of ${formatINR(Number(o.advance_amount ?? 0))}. Please keep the balance of ${formatINR(balanceDue(o))} ready (cash or UPI) when it arrives.` : "Your payment was successful.";
  return toCustomer(
    o.email,
    `Order confirmed — ${o.order_number}`,
    "Thank you for your order!",
    p(`Hi ${esc(o.customer_name.split(" ")[0])}, we've received your order <strong>${esc(o.order_number)}</strong> and our print farm is on it.`) +
      p(cod ? `You chose <strong>Cash on Delivery</strong> — please keep ${formatINR(o.grand_total)} ready when it arrives.` : partial ? `We've received your advance of <strong>${formatINR(Number(o.advance_amount ?? 0))}</strong>. Please keep the balance of <strong>${formatINR(balanceDue(o))}</strong> ready (cash or UPI) when it arrives.` : "Your payment was successful.") +
      (eta ? p(`Estimated delivery: <strong>${esc(eta)}</strong>`) : "") +
      details,
    `Order ${o.order_number} confirmed. Total ${formatINR(o.grand_total)}. Track: ${orderLink(o)}`,
    { tpl: { key: "order_confirmed", vars: { ...orderVars(o), total: formatINR(o.grand_total), payment_note: paymentNote, delivery_estimate: eta ?? "" }, details } },
  );
}

export function sendPaymentSuccess(o: EmailOrder) {
  return toCustomer(
    o.email,
    `Payment received — ${o.order_number}`,
    "Payment received",
    p(`We've received your ${o.payment_method === "cod_advance" ? "advance payment" : "payment"} of <strong>${formatINR(onlineAmountDue(o))}</strong> for order <strong>${esc(o.order_number)}</strong>.`) +
      (o.invoice_number ? p(`Your GST invoice <strong>${esc(o.invoice_number)}</strong> is available on your order page.`) : "") +
      btn(orderLink(o), "View order & invoice"),
    `Payment of ${formatINR(onlineAmountDue(o))} received for ${o.order_number}. ${orderLink(o)}`,
    { tpl: { key: "payment_received", vars: { ...orderVars(o), amount: formatINR(onlineAmountDue(o)), invoice_number: o.invoice_number ?? "" }, details: btn(orderLink(o), "View order & invoice") } },
  );
}

export function sendPaymentFailed(o: EmailOrder) {
  return toCustomer(
    o.email,
    `Payment not completed — ${o.order_number}`,
    "Your payment didn't go through",
    p(`The payment for order <strong>${esc(o.order_number)}</strong> (${formatINR(onlineAmountDue(o))}) was not completed. No money has been taken — if any amount was debited, your bank will reverse it automatically within 5–7 working days.`) +
      p("Your items are reserved for a short while. You can try again with UPI, card, net banking or another method.") +
      btn(orderLink(o), "Retry payment"),
    `Payment for ${o.order_number} failed. Retry: ${orderLink(o)}`,
    { tpl: { key: "payment_failed", vars: { ...orderVars(o), amount: formatINR(onlineAmountDue(o)) }, details: btn(orderLink(o), "Retry payment") } },
  );
}

export function sendOrderShipped(o: EmailOrder, s: { carrier: string | null; tracking_number: string | null; tracking_url: string | null }) {
  if (s.tracking_url && !isHttpsUrl(s.tracking_url)) s = { ...s, tracking_url: null };
  const details =
    rows([["Courier", s.carrier], ["Tracking number", s.tracking_number]]) +
    (s.tracking_url ? btn(s.tracking_url, "Track your package") : btn(orderLink(o), "View order")) +
    (o.payment_method === "cod" ? small(`Cash on delivery: please keep ${formatINR(o.grand_total)} ready.`) : o.payment_method === "cod_advance" && o.payment_status === "cod_pending" ? small(`Balance on delivery: please keep ${formatINR(balanceDue(o))} ready (cash or UPI).`) : "");
  return toCustomer(
    o.email,
    `Your order ${o.order_number} has shipped`,
    "Your order is on its way",
    p(`Good news, ${esc(o.customer_name.split(" ")[0])} — order <strong>${esc(o.order_number)}</strong> has been dispatched.`) + details,
    `Order ${o.order_number} shipped via ${s.carrier ?? "courier"} ${s.tracking_number ?? ""}. ${s.tracking_url ?? orderLink(o)}`,
    { tpl: { key: "order_shipped", vars: { ...orderVars(o), courier: s.carrier ?? "", tracking_number: s.tracking_number ?? "", tracking_link: s.tracking_url ?? "" }, details } },
  );
}

export function sendOrderDelivered(o: EmailOrder) {
  return toCustomer(
    o.email,
    `Delivered — ${o.order_number}`,
    "Your order has been delivered",
    p(`Order <strong>${esc(o.order_number)}</strong> has been delivered. We hope you love it!`) +
      p("If anything isn't right, reply to this email within 7 days and we'll sort it out. Reviews help other customers — we'd love to hear what you think.") +
      btn(orderLink(o), "Rate your products"),
    `Order ${o.order_number} delivered. ${orderLink(o)}`,
    { tpl: { key: "order_delivered", vars: orderVars(o), details: btn(orderLink(o), "Rate your products") } },
  );
}

export function sendOrderCancelled(o: EmailOrder, reason: string | null, refundNote: string | null) {
  return toCustomer(
    o.email,
    `Order cancelled — ${o.order_number}`,
    "Your order has been cancelled",
    p(`Order <strong>${esc(o.order_number)}</strong> has been cancelled.${reason ? ` Reason: ${esc(reason)}` : ""}`) + (refundNote ? p(esc(refundNote)) : "") + btn(orderLink(o), "View order"),
    `Order ${o.order_number} cancelled. ${refundNote ?? ""}`,
    { tpl: { key: "order_cancelled", vars: { ...orderVars(o), reason: reason ? `Reason: ${reason}` : "", refund_note: refundNote ?? "" }, details: btn(orderLink(o), "View order") } },
  );
}

export function sendRefundProcessed(o: EmailOrder, amount: number) {
  return toCustomer(
    o.email,
    `Refund of ${formatINR(amount)} processed — ${o.order_number}`,
    "Your refund is on its way",
    p(`We've refunded <strong>${formatINR(amount)}</strong> for order <strong>${esc(o.order_number)}</strong> to your original payment method.`) +
      p("Refunds usually reach your account within 5–7 working days, depending on your bank."),
    `Refund of ${formatINR(amount)} processed for ${o.order_number}.`,
    { tpl: { key: "refund_processed", vars: { name: firstName(o.customer_name), order_number: o.order_number, amount: formatINR(amount) }, details: "" } },
  );
}

// ── Team emails ────────────────────────────────────────────────────────────
export async function sendAdminNewOrder(o: EmailOrder, adminOrderUrl: string) {
  const s = await getSettings();
  if (!s.notifications.notifyOnNewOrder) return;
  const to = await adminRecipients();
  if (!to.length) return;
  const res = await sendEmail({
    to,
    subject: `🛒 New order ${o.order_number} — ${formatINR(o.grand_total)} (${o.payment_method === "cod" ? "COD" : o.payment_method === "cod_advance" ? `Part COD, collect ${formatINR(balanceDue(o))}` : "Prepaid"})`,
    html: layout(
      `New order ${o.order_number}`,
      rows([
        ["Customer", o.customer_name],
        ["Email", o.email],
        ["Phone", o.phone],
        ["Payment", o.payment_method === "cod" ? "Cash on delivery" : o.payment_method === "cod_advance" ? `Advance ${formatINR(Number(o.advance_amount ?? 0))} paid online · collect ${formatINR(balanceDue(o))} on delivery` : "Paid online"],
        ["Ship to", `${o.shipping_address.city}, ${o.shipping_address.state} ${o.shipping_address.pincode}`],
      ]) +
        itemsTable(o) +
        btn(adminOrderUrl, "Open in admin"),
    ),
    text: `New order ${o.order_number} ${formatINR(o.grand_total)} from ${o.customer_name}. ${adminOrderUrl}`,
    replyTo: o.email,
  });
  if (!res.ok) console.error("[shop] admin order email failed:", res.error);
}

export async function sendAdminLowStock(items: { name: string; sku: string; stock: number }[]) {
  const s = await getSettings();
  if (!s.notifications.notifyOnLowStock || !items.length) return;
  const to = await adminRecipients();
  if (!to.length) return;
  await sendEmail({
    to,
    subject: `Low stock: ${items.map((i) => i.sku).join(", ").slice(0, 120)}`,
    html: layout("Low stock alert", rows(items.map((i) => [`${i.name} (${i.sku})`, `${i.stock} left`])) + btn(shopUrl("/admin/inventory?filter=low"), "Open inventory")),
    text: items.map((i) => `${i.sku}: ${i.stock} left`).join("\n"),
  });
}

/** Phase 6: a filament spool dropped to its low-stock weight (sent once per spool until refilled). */
export async function sendAdminLowFilament(spools: { material: string; colour: string; left: number }[]) {
  const to = await adminRecipients();
  if (!to.length || !spools.length) return;
  await sendEmail({
    to,
    subject: `Low filament: ${spools.map((s) => `${s.material} ${s.colour}`).join(", ").slice(0, 120)}`,
    html: layout("Filament running low", rows(spools.map((s) => [`${s.material} · ${s.colour}`, `${Number(s.left)} g left`])) + btn(shopUrl("/admin/filament"), "Open filament")),
    text: spools.map((s) => `${s.material} ${s.colour}: ${Number(s.left)} g left`).join("\n"),
  });
}

// ── Quote pay links (Phase 2) ─────────────────────────────────────────────
export function sendPayLink(l: { email: string; customerName: string; reference: string; url: string; total: number; validUntil: string; items: { description: string; quantity: number }[]; note: string | null }) {
  const until = new Date(l.validUntil).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" });
  const list = l.items.map((i) => `<li>${esc(i.description)} × ${esc(i.quantity)}</li>`).join("");
  return toCustomer(
    l.email,
    `Your quote ${l.reference} is ready to pay`,
    "Your quote is ready",
    p(`Hi ${esc(l.customerName.split(" ")[0])},`) +
      p(`Your order is ready to confirm. Total: <strong>${esc(formatINR(l.total))}</strong> (incl. GST and shipping).`) +
      `<ul>${list}</ul>` +
      (l.note ? p(esc(l.note)) : "") +
      btn(l.url, "Review and pay") +
      small(`This link works once and is valid until ${esc(until)}. Please don't forward it.`),
    `Your quote ${l.reference} is ready: ${formatINR(l.total)}. Pay here (valid until ${until}): ${l.url}`,
  );
}

// ── Bulk quote requests (Phase 2) ─────────────────────────────────────────
export async function sendBulkQuoteEmails(q: { reference: string; product: string; quantity: number; name: string; email: string; phone: string; company: string | null; city: string; notes: string | null; productUrl: string }) {
  const team = await adminRecipients();
  const table = rows([["Reference", q.reference], ["Product", q.product], ["Quantity", q.quantity], ["Name", q.name], ["Company", q.company], ["Email", q.email], ["Phone", q.phone], ["City", q.city], ["Notes", q.notes]]);
  const business = team.length
    ? await sendEmail({ to: team, subject: `Bulk quote request ${q.reference}: ${q.quantity} × ${q.product}`, html: layout("New bulk quote request", table + btn(q.productUrl, "View product")), text: `Bulk quote ${q.reference}: ${q.quantity} × ${q.product} from ${q.name} (${q.email}, ${q.phone})`, replyTo: q.email })
    : ({ ok: false, error: "no team inbox configured" } as SendResult);
  if (!business.ok) console.error("[shop] bulk quote team email failed:", business.error);
  const customer = await toCustomer(
    q.email,
    `We received your bulk request ${q.reference}`,
    "Thanks — we're on it",
    p(`Hi ${esc(q.name.split(" ")[0])},`) + p(`We received your request for <strong>${esc(q.quantity)} × ${esc(q.product)}</strong>. Our team will reply with a quotation, usually within one working day.`) + small(`Reference: ${esc(q.reference)}`),
    `We received your bulk request ${q.reference} for ${q.quantity} × ${q.product}. We'll reply with a quotation soon.`,
  );
  return { business, customer };
}

// ── Phase 3: COD confirmation, sign-in codes, cart reminders ───────────────
export function sendCodConfirmRequest(o: { email: string; customerName: string; orderNumber: string; amount: string; link: string }) {
  return toCustomer(
    o.email,
    `Please confirm your cash-on-delivery order ${o.orderNumber}`,
    "Please confirm your order",
    p(`Hi ${esc(o.customerName.split(" ")[0])},`) +
      p(`Thanks for your cash-on-delivery order <strong>${esc(o.orderNumber)}</strong>. Please confirm it so we can start printing — you'll pay <strong>${esc(o.amount)}</strong> when it arrives.`) +
      btn(o.link, "Confirm my order") +
      small("Didn't place this order? Just ignore this email and it won't be sent."),
    `Please confirm your cash-on-delivery order ${o.orderNumber} (${o.amount} on delivery): ${o.link}`,
    { tpl: { key: "cod_confirm", vars: { name: firstName(o.customerName), order_number: o.orderNumber, amount: o.amount, confirm_link: o.link }, details: btn(o.link, "Confirm my order") + small("Didn't place this order? Just ignore this email and it won't be sent.") } },
  );
}

export function sendLoginCode(to: string, code: string, minutes: number) {
  return toCustomer(
    to,
    `${code} is your 3D PRINTMONK sign-in code`,
    "Your sign-in code",
    p("Use this code to sign in to the 3D PRINTMONK Shop:") +
      `<p style="font-size:32px;font-weight:700;letter-spacing:8px;margin:16px 0;font-family:monospace">${esc(code)}</p>` +
      small(`It expires in ${minutes} minutes and works once. If you didn't ask for it, you can ignore this email — nobody can sign in without the code.`),
    `Your sign-in code is ${code}. It expires in ${minutes} minutes.`,
    { always: true },
  );
}

export function sendSignupCode(to: string, code: string, minutes: number) {
  return toCustomer(
    to,
    `${code} is your 3D PRINTMONK verification code`,
    "Confirm your email",
    p("Enter this code to confirm your email and create your 3D PRINTMONK Shop account:") +
      `<p style="font-size:32px;font-weight:700;letter-spacing:8px;margin:16px 0;font-family:monospace">${esc(code)}</p>` +
      small(`It expires in ${minutes} minutes and works once. If you didn't try to create an account, you can ignore this email — no account is made without the code.`),
    `Your verification code is ${code}. It expires in ${minutes} minutes.`,
    { always: true },
  );
}

export function sendCartReminder(r: { email: string; name: string | null; items: { name: string; quantity: number }[]; link: string; unsubscribe: string; coupon: { code: string; percent: number; until: string } | null }) {
  const list = r.items.slice(0, 6).map((i) => `<li>${esc(i.name)}${i.quantity > 1 ? ` × ${esc(i.quantity)}` : ""}</li>`).join("");
  const more = r.items.length > 6 ? `<li>and ${r.items.length - 6} more</li>` : "";
  const offer = r.coupon
    ? p(`Here's <strong>${esc(r.coupon.percent)}% off</strong> to finish your order: use code <strong>${esc(r.coupon.code)}</strong> (valid until ${esc(r.coupon.until)}, one use). The link below applies it for you.`)
    : "";
  const details = `<ul>${list}${more}</ul>` + offer + btn(r.link, "Back to my cart") + small(`We send one reminder only. <a href="${esc(r.unsubscribe)}">Don't send me cart reminders</a>.`);
  return toCustomer(
    r.email,
    "You left something in your cart",
    "Your cart is waiting",
    p(`Hi ${esc((r.name ?? "").split(" ")[0] || "there")},`) + p("You left these in your cart — they're still there when you're ready:") + details,
    `You left something in your cart: ${r.link}${r.coupon ? ` — code ${r.coupon.code} for ${r.coupon.percent}% off` : ""}. Stop cart reminders: ${r.unsubscribe}`,
    { tpl: { key: "cart_reminder", vars: { name: firstName(r.name), cart_link: r.link, coupon_code: r.coupon?.code ?? "", coupon_percent: r.coupon?.percent ?? "" }, details } },
  );
}

// ── Phase 4: order updates, returns, review requests, reminders ────────────
const greet = (name: string) => p(`Hi ${esc(name.trim().split(/\s+/)[0] || "there")},`);
const codeBlock = (code: string) => `<p style="font-size:24px;font-weight:700;letter-spacing:2px;margin:16px 0;font-family:monospace">${esc(code)}</p>`;
const photoBlock = (url: string | null) =>
  url ? `<p style="margin:16px 0"><img src="${esc(url)}" alt="Photo of your finished item" width="100%" style="max-width:520px;border-radius:12px;display:block"></p>` : "";

export function sendOrderPrinting(o: EmailOrder) {
  return toCustomer(
    o.email,
    `Now printing — ${o.order_number}`,
    "Your order is on the printer",
    greet(o.customer_name) + p(`We've started printing order <strong>${esc(o.order_number)}</strong>. We'll let you know as soon as it ships.`) + btn(orderLink(o), "View order"),
    `Order ${o.order_number} is being printed. ${orderLink(o)}`,
    { tpl: { key: "order_printing", vars: orderVars(o), details: btn(orderLink(o), "View order") } },
  );
}

export function sendOrderPhoto(o: EmailOrder, photoUrl: string | null) {
  return toCustomer(
    o.email,
    `Your item is ready — ${o.order_number}`,
    "Here's your finished item",
    greet(o.customer_name) + p(`Your order <strong>${esc(o.order_number)}</strong> is printed and checked. Here's a photo before we pack it:`) + photoBlock(photoUrl) +
      p("You can see the photo on your order page too.") + btn(orderLink(o), "View order"),
    `Order ${o.order_number} is printed. See the photo: ${orderLink(o)}`,
    { tpl: { key: "order_photo", vars: orderVars(o), details: photoBlock(photoUrl) + btn(orderLink(o), "View order") } },
  );
}

export function sendOrderOutForDelivery(o: EmailOrder) {
  const cash = o.payment_status === "cod_pending";
  return toCustomer(
    o.email,
    `Out for delivery — ${o.order_number}`,
    "Arriving today",
    greet(o.customer_name) + p(`Order <strong>${esc(o.order_number)}</strong> is out for delivery and should reach you today.`) +
      (cash ? p("Please keep the cash-on-delivery amount ready.") : "") + btn(orderLink(o), "Track order"),
    `Order ${o.order_number} is out for delivery today. ${orderLink(o)}`,
    { tpl: { key: "order_out_for_delivery", vars: orderVars(o), details: (cash ? p("Please keep the cash-on-delivery amount ready.") : "") + btn(orderLink(o), "Track order") } },
  );
}

export type ReturnEmail = { email: string; customerName: string; orderNumber: string; returnNumber: string; type: "return" | "replacement"; link: string };
const RETURN_COPY: Record<string, (r: ReturnEmail, extra: { note?: string | null; amount?: string | null }) => [string, string, string]> = {
  requested: (r) => [`We received your ${r.type} request ${r.returnNumber}`, "Request received", `We've received your ${r.type} request <strong>${esc(r.returnNumber)}</strong> for order ${esc(r.orderNumber)}. We'll review it within 2 working days and email you.`],
  approved: (r) => [`Your ${r.type} request ${r.returnNumber} is approved`, "Request approved", `Good news — your ${r.type} request <strong>${esc(r.returnNumber)}</strong> is approved. We'll be in touch about collecting the item if it needs to come back to us.`],
  rejected: (r) => [`About your ${r.type} request ${r.returnNumber}`, "Request not approved", `We're sorry — we couldn't approve your ${r.type} request <strong>${esc(r.returnNumber)}</strong>.`],
  received: (r) => [`We received your item — ${r.returnNumber}`, "Item received", `We've received the item for request <strong>${esc(r.returnNumber)}</strong> and are checking it now.`],
  refunded: (r, x) => [`Refund issued — ${r.returnNumber}`, "Refund issued", `We've refunded <strong>${esc(x.amount ?? "")}</strong> for request <strong>${esc(r.returnNumber)}</strong>. Online payments reach your account in 5–7 working days.`],
  replaced: (r) => [`Replacement on its way — ${r.returnNumber}`, "Replacement sent", `Your replacement for request <strong>${esc(r.returnNumber)}</strong> is being prepared. You'll get the tracking details once it ships.`],
  closed: (r) => [`Request closed — ${r.returnNumber}`, "Request closed", `Your request <strong>${esc(r.returnNumber)}</strong> is now closed.`],
};

export function sendReturnUpdate(r: ReturnEmail, status: string, extra: { note?: string | null; amount?: string | null } = {}) {
  const copy = RETURN_COPY[status];
  if (!copy) return Promise.resolve({ ok: false, error: "no email for this status" } as SendResult);
  const [subject, title, body] = copy(r, extra);
  return toCustomer(
    r.email,
    subject,
    title,
    greet(r.customerName) + p(body) + (extra.note ? p(`<strong>Note from us:</strong> ${esc(extra.note)}`) : "") + btn(r.link, "View request"),
    `${subject}. ${extra.note ? `Note: ${extra.note}. ` : ""}${r.link}`,
    { tpl: { key: "return_update", vars: { name: firstName(r.customerName), request_type: r.type, return_number: r.returnNumber, order_number: r.orderNumber, status: title.toLowerCase() }, details: (extra.note ? p(`<strong>Note from us:</strong> ${esc(extra.note)}`) : "") + btn(r.link, "View request") } },
  );
}

export function sendReviewRequest(r: { email: string; customerName: string; orderNumber: string; link: string; rewardPercent: number }) {
  return toCustomer(
    r.email,
    `How did we do? Review your order ${r.orderNumber}`,
    "How's your print?",
    greet(r.customerName) + p(`We hope you're enjoying order <strong>${esc(r.orderNumber)}</strong>. A quick review helps other customers and helps us print better.`) +
      (r.rewardPercent > 0 ? p(`Add a photo and we'll send you <strong>${esc(r.rewardPercent)}% off</strong> your next order once your review is approved.`) : "") +
      btn(r.link, "Write a review") + small("The link works only for your order, no sign-in needed."),
    `Review your order ${r.orderNumber}: ${r.link}`,
    {
      tpl: {
        key: "review_request", vars: { name: firstName(r.customerName), order_number: r.orderNumber, review_link: r.link, reward_percent: r.rewardPercent || "" },
        details: (r.rewardPercent > 0 ? p(`Add a photo and we'll send you <strong>${esc(r.rewardPercent)}% off</strong> your next order once your review is approved.`) : "") + btn(r.link, "Write a review") + small("The link works only for your order, no sign-in needed."),
      },
    },
  );
}

export function sendReviewReward(r: { email: string; customerName: string; code: string; percent: number; until: string }) {
  return toCustomer(
    r.email,
    `Thanks for your photo review — ${r.percent}% off inside`,
    "Thanks for your review",
    greet(r.customerName) + p("Your photo review is now live. As a thank-you, here's a code for your next order:") +
      `<p style="font-size:24px;font-weight:700;letter-spacing:2px;margin:16px 0;font-family:monospace">${esc(r.code)}</p>` +
      p(`<strong>${esc(r.percent)}% off</strong>, one use, valid until ${esc(r.until)}.`) + btn(shopUrl("/"), "Shop now"),
    `Thanks for your review! Code ${r.code} gives ${r.percent}% off (one use, until ${r.until}).`,
    { tpl: { key: "review_reward", vars: { name: firstName(r.customerName), code: r.code, percent: r.percent, valid_until: r.until }, details: codeBlock(r.code) + p(`<strong>${esc(r.percent)}% off</strong>, one use, valid until ${esc(r.until)}.`) + btn(shopUrl("/"), "Shop now") } },
  );
}

export function sendReferralReward(r: { email: string; customerName: string; code: string; amount: number; until: string }) {
  return toCustomer(
    r.email,
    `Your friend's order arrived — here's ${formatINR(r.amount)} for you`,
    "Thanks for the referral",
    greet(r.customerName) + p("A friend you invited has received their order. As a thank-you, here's credit for your next order:") +
      `<p style="font-size:24px;font-weight:700;letter-spacing:2px;margin:16px 0;font-family:monospace">${esc(r.code)}</p>` +
      p(`<strong>${esc(formatINR(r.amount))} off</strong>, one use, valid until ${esc(r.until)}. Enter it as a coupon at checkout.`) + btn(shopUrl("/"), "Shop now"),
    `Thanks for the referral! Code ${r.code} gives ${formatINR(r.amount)} off (one use, until ${r.until}).`,
    { tpl: { key: "referral_reward", vars: { name: firstName(r.customerName), code: r.code, amount: formatINR(r.amount), valid_until: r.until }, details: codeBlock(r.code) + p(`<strong>${esc(formatINR(r.amount))} off</strong>, one use, valid until ${esc(r.until)}. Enter it as a coupon at checkout.`) + btn(shopUrl("/"), "Shop now") } },
  );
}

export function sendReminder(r: { email: string; name: string | null; subject: string; title: string; message: string; link: string; linkLabel: string; coupon: string | null; unsubscribe: string }) {
  return toCustomer(
    r.email,
    r.subject,
    r.title,
    greet(r.name ?? "") + r.message.split(/\n{2,}/).map((para) => p(esc(para).replace(/\n/g, "<br>"))).join("") +
      (r.coupon ? p(`Use code <strong>${esc(r.coupon)}</strong> at checkout.`) : "") + btn(r.link, r.linkLabel) +
      small(`You get these because you asked for reminders. <a href="${esc(r.unsubscribe)}">Stop reminders</a>.`),
    `${r.message}\n\n${r.coupon ? `Code: ${r.coupon}\n` : ""}${r.link}\n\nStop reminders: ${r.unsubscribe}`,
  );
}

export async function sendAdminReturnRequested(r: { orderNumber: string; returnNumber: string; type: string; reason: string; customer: string; orderId: string }) {
  const to = await adminRecipients();
  if (!to.length) return;
  const url = shopUrl(`/admin/orders/${r.orderId}`);
  const res = await sendEmail({
    to,
    subject: `↩ ${r.type === "replacement" ? "Replacement" : "Return"} request ${r.returnNumber} — order ${r.orderNumber}`,
    html: layout(`${r.type === "replacement" ? "Replacement" : "Return"} request ${r.returnNumber}`, rows([["Order", r.orderNumber], ["Customer", r.customer], ["Reason", r.reason]]) + btn(url, "Review in admin")),
    text: `${r.type} request ${r.returnNumber} for order ${r.orderNumber} (${r.reason}). ${url}`,
  });
  if (!res.ok) console.error("[shop] admin return email failed:", res.error);
}
