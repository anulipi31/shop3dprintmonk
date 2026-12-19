import "server-only";
import { whatsappUpdatesDefault } from "@/shop/lib/after-sales";
import { generateReference } from "@/lib/reference";
import { hashIp } from "@/lib/rate-limit";
import { shopHref } from "@/shop/config";
import { formatINR, round2, toPaise } from "@/shop/lib/money";
import { advanceSplit, onlineAmountDue, type PaymentMethod } from "@/shop/lib/payment";
import type { CheckoutInput } from "@/shop/lib/validation";
import { findCustomerByEmail, getCustomer, registerCustomer, startCustomerSession } from "./auth/customer";
import { randomToken, sha256 } from "./auth/crypto";
import { getCartView, getOwnerKey, prepaidRule, type CartView, type CheckoutExtras } from "./cart";
import { cleanGiftMessage, giftMessageTooLong } from "@/shop/lib/marketing";
import { cookies } from "next/headers";
import { REFERRAL_COOKIE } from "@/shop/cookies";
import { db, must, ShopError } from "./db";
import { onlinePaymentsAvailable, shopEnv, shopIntegrations } from "./env";
import { sendWelcomeVerification } from "./notifications";
import { confirmCodOrder, getOrderById } from "./orders";
import * as razorpay from "./payments/razorpay";
import { getSettings } from "./settings";
import { checkPincode, deliveryEstimate, findMethod } from "./shipping";

export type CheckoutQuoteInput = {
  shippingMethod?: string; state?: string; pincode?: string; paymentMethod?: PaymentMethod | null; couponCode?: string | null; email?: string | null;
  /** Phase 5: points, gift wrap and the details the referral checks need. */
  phone?: string | null; line1?: string | null; redeemPoints?: boolean; giftWrap?: boolean; ip?: string | null;
};

const extrasFor = (input: CheckoutQuoteInput): CheckoutExtras => ({
  redeemPoints: !!input.redeemPoints,
  giftWrap: !!input.giftWrap,
  phone: input.phone ?? null,
  address: input.line1 && input.pincode ? { line1: input.line1, pincode: input.pincode } : null,
  // No usable IP (the host sent none): skip the network signal rather than match everyone.
  ipHash: input.ip && input.ip !== "unknown" ? hashIp(input.ip) : null,
});

/** Live price preview for the checkout page — exactly the calculation placeOrder will use. */
export async function checkoutQuote(input: CheckoutQuoteInput) {
  const settings = await getSettings();
  const checkout = extrasFor(input);
  const cart = await getCartView({ shippingMethod: input.shippingMethod, state: input.state, paymentMethod: input.paymentMethod ?? null, couponCode: input.couponCode, email: input.email, checkout });
  const service = input.pincode ? await checkPincode(input.pincode, settings) : null;
  const leadDays = Math.max(0, ...cart.lines.map((l) => l.leadTimeDays));
  const methods = settings.shipping.methods
    .filter((m) => m.enabled)
    .map((m) => {
      const eta = deliveryEstimate(m, settings, { leadDays, local: service?.local });
      const free = m.freeAbove != null && cart.totals.subtotal - cart.totals.discountTotal + cart.totals.prepaidDiscount >= m.freeAbove;
      return { id: m.id, label: m.label, rate: m.rate, free: free || cart.totals.shippingFreeReason === "coupon", etaFrom: eta.from, etaTo: eta.to };
    });
  // The online-payment discount depends on the method, so price the other choice too when it's on.
  const prepaidOn = !!prepaidRule(settings) && cart.lines.length > 0;
  const other = prepaidOn
    ? await getCartView({ shippingMethod: input.shippingMethod, state: input.state, paymentMethod: input.paymentMethod === "razorpay" ? "cod_advance" : "razorpay", couponCode: input.couponCode, email: input.email, checkout })
    : null;
  const offline = input.paymentMethod === "razorpay" && other ? other : cart; // totals without the online discount
  const online = input.paymentMethod === "razorpay" ? cart : other;
  const codAllowed = codAvailability(settings, offline, service);
  // Totals as they will be if the customer picks partial COD (the COD fee applies to it too).
  const codFee = cart.lines.length ? settings.payments.codFee : 0;
  const partialTotal = round2(offline.totals.grandTotal - offline.totals.codFee + codFee);
  const partial = partialCodAvailability(settings, offline, service);
  const partialCod = { ...partial, percent: settings.payments.partialCodAdvancePercent, total: partialTotal, ...advanceSplit(partialTotal, settings.payments.partialCodAdvancePercent) };
  const p = settings.payments;
  const prepaid = prepaidOn && online
    ? { amount: online.totals.prepaidDiscount, label: p.prepaidDiscountType === "percent" ? `${p.prepaidDiscountValue}% off${p.prepaidDiscountMax > 0 ? ` (up to ${formatINR(p.prepaidDiscountMax)})` : ""}` : `${formatINR(p.prepaidDiscountValue)} off` }
    : null;
  return { cart, service, methods, makingDays: leadDays, cod: codAllowed, partialCod, razorpayAvailable: onlinePaymentsAvailable(settings), prepaid, upiFirst: p.upiFirst && onlinePaymentsAvailable(settings) };
}

/**
 * Partial COD needs online payments (for the advance) and a PIN code where the courier collects
 * cash. Personalised items stay fully prepaid. The COD order-value limit doesn't apply: the
 * advance already secures the order.
 */
function partialCodAvailability(settings: Awaited<ReturnType<typeof getSettings>>, cart: CartView, service: { courierCod: boolean } | null) {
  if (!settings.payments.partialCodEnabled) return { available: false, enabled: false, reason: null };
  if (!onlinePaymentsAvailable(settings)) return { available: false, enabled: true, reason: "Part payment needs online payment, which is temporarily unavailable." };
  if (service && !service.courierCod) return { available: false, enabled: true, reason: "Cash on delivery isn't available for this PIN code." };
  if (cart.lines.some((l) => l.prepaidOnly)) return { available: false, enabled: true, reason: prepaidReason(cart) };
  return { available: true, enabled: true, reason: null };
}

const prepaidReason = (cart: CartView) =>
  cart.lines.some((l) => l.customPrintId) ? "Custom prints and personalised items must be prepaid." : "Personalised items must be prepaid.";

function codAvailability(settings: Awaited<ReturnType<typeof getSettings>>, cart: CartView, service: { cod: boolean } | null) {
  if (!settings.payments.codEnabled) return { available: false, reason: "Cash on delivery is not available right now." };
  if (service && !service.cod) return { available: false, reason: "Cash on delivery isn't available for this PIN code." };
  if (settings.payments.codMaxOrderValue > 0 && cart.totals.grandTotal > settings.payments.codMaxOrderValue)
    return { available: false, reason: `Cash on delivery is available for orders up to ₹${settings.payments.codMaxOrderValue}.` };
  if (cart.lines.some((l) => l.prepaidOnly)) return { available: false, reason: prepaidReason(cart) };
  return { available: true, reason: null };
}

const STOCK_ERRORS: Record<string, string> = {
  SHOP_UNAVAILABLE: "An item in your cart is no longer available. Please review your cart.",
  SHOP_COUPON_INVALID: "This coupon is no longer valid.",
  SHOP_COUPON_EXHAUSTED: "This coupon has just reached its usage limit.",
  SHOP_COUPON_CUSTOMER_LIMIT: "You've already used this coupon.",
  SHOP_COUPON_FIRST_ORDER: "This coupon is for first orders only.",
  SHOP_CUSTOM_CHANGED: "A custom print in your cart changed or was already ordered. Please review your cart.",
  SHOP_PAY_LINK_INVALID: "This payment link has expired or was already used.",
  SHOP_POINTS_CHANGED: "Your points balance has changed. Please check your order summary and try again.",
  SHOP_POINTS_INVALID: "Sign in to use your loyalty points.",
};

/** The database refused the referral discount (raced or not a first order): drop the link so the next try is priced without it. */
const REFERRAL_ERRORS = ["SHOP_REFERRAL_INVALID", "SHOP_REFERRAL_SELF", "SHOP_REFERRAL_FIRST_ORDER", "SHOP_REFERRAL_USED"];

export type PlaceOrderResult = {
  orderId: string;
  orderNumber: string;
  accessKey: string;
  redirect: string;
  payment: null | { provider: "razorpay"; keyId: string; orderId: string; amount: number; currency: "INR"; name: string; description: string; prefill: { name: string; email: string; contact: string }; upiFirst?: boolean };
};

export async function placeOrder(input: CheckoutInput, ip: string): Promise<PlaceOrderResult> {
  const settings = await getSettings();
  const customer = await getCustomer();
  const ownerKey = await getOwnerKey(false);
  if (!ownerKey) throw new ShopError("Your cart is empty.", 409, "empty_cart");

  // Same idempotency key sent twice (double click, retry after a timeout) → return the first order.
  // The key is bound to this shopper's cart identity, so a leaked/guessed key can never return someone else's order.
  const idempotencyKey = sha256(`${ownerKey}|${input.idempotencyKey}`);
  const { data: prior } = await db().from("shop_orders").select("id").eq("idempotency_key", idempotencyKey).maybeSingle();
  if (prior) return resumePayment(prior.id);

  // Guest checkout switched off (Store settings → Storefront): sign in, or create the account with this order.
  if (settings.storefront.requireAccount && !customer) {
    if (!input.createAccount || !input.password)
      throw new ShopError("Please sign in or create an account to place your order.", 422, "account_required", { password: "Choose a password to create your account" });
    if (await findCustomerByEmail(input.contact.email))
      throw new ShopError("An account with this email already exists. Please sign in to place your order.", 409, "exists", { "contact.email": "Already registered. Please sign in." });
  }

  const billing = input.billingSameAsShipping || !input.billingAddress ? input.shippingAddress : input.billingAddress;
  const method = findMethod(settings, input.shippingMethod);
  // Gift options (Phase 5): the message is printed on a card, so its length is checked against the store's limit.
  const m = settings.marketing;
  const giftMessage = m.giftOptionsEnabled ? cleanGiftMessage(input.giftMessage, m.giftMessageMaxLength) : null;
  if (m.giftOptionsEnabled && giftMessageTooLong(input.giftMessage, m.giftMessageMaxLength))
    throw new ShopError(`Keep the gift message to ${m.giftMessageMaxLength} characters.`, 422, "gift", { giftMessage: `Keep the gift message to ${m.giftMessageMaxLength} characters.` });
  const cart = await getCartView({
    ownerKey, shippingMethod: method.id, state: input.shippingAddress.state /* GST place of supply */, paymentMethod: input.paymentMethod, couponCode: input.couponCode ?? null, email: input.contact.email,
    checkout: extrasFor({ phone: input.contact.phone, line1: input.shippingAddress.line1, pincode: input.shippingAddress.pincode, redeemPoints: input.redeemPoints, giftWrap: input.giftWrap, ip }),
  });

  if (!cart.lines.length) throw new ShopError("Your cart is empty.", 409, "empty_cart");
  if (cart.hasIssues) throw new ShopError("Some items in your cart need attention (stock or availability changed). Please review your cart.", 409, "cart_issues");
  if (input.couponCode && cart.couponError) throw new ShopError(cart.couponError, 422, "coupon", { couponCode: cart.couponError });

  const service = await checkPincode(input.shippingAddress.pincode, settings);
  if (!service.serviceable) throw new ShopError(service.message, 422, "pincode", { "shippingAddress.pincode": service.message });

  if (input.paymentMethod === "cod") {
    const cod = codAvailability(settings, cart, service);
    if (!cod.available) throw new ShopError(cod.reason!, 422, "cod");
  } else if (input.paymentMethod === "cod_advance") {
    const partial = partialCodAvailability(settings, cart, service);
    if (!partial.available) throw new ShopError(partial.reason ?? "Part payment isn't available right now.", 422, "cod_advance");
  } else if (!settings.payments.razorpayEnabled || !shopIntegrations.razorpay) {
    throw new ShopError("Online payment is not available right now. Please choose another payment method.", 503, "payments_unavailable");
  }

  const t = cart.totals;
  const leadDays = Math.max(0, ...cart.lines.map((l) => l.leadTimeDays));
  const eta = deliveryEstimate(method, settings, { leadDays, local: service.local });
  const accessKey = randomToken(24);
  const byId = new Map(cart.lines.map((l) => [l.id, l]));
  const items = t.lines.map((pl) => {
    const l = byId.get(pl.key)!;
    return {
      variant_id: l.variantId || null,
      product_id: l.productId || null,
      custom_print_id: l.customPrintId,
      product_name: l.name,
      variant_title: l.variantTitle || null,
      sku: l.sku,
      image_url: l.imageUrl,
      hsn_code: l.hsnCode,
      quantity: pl.quantity,
      unit_price: pl.unitPrice,
      customization: Object.fromEntries(l.customizationLabels.map((c) => [c.label, c.value])),
      line_subtotal: pl.lineSubtotal,
      discount: pl.discount,
      tax_rate: pl.gstRate,
      tax_amount: pl.taxAmount,
      line_total: pl.lineTotal,
    };
  });
  const addr = (a: typeof billing) => ({ ...a, country: "IN" });

  let placed: { id: string; order_number: string; duplicate: boolean } | null = null;
  for (let attempt = 0; attempt < 4 && !placed; attempt++) {
    const orderNumber = generateReference("SO");
    const { data, error } = await db().rpc("shop_place_order", {
      p_order: {
        order_number: orderNumber,
        idempotency_key: idempotencyKey,
        access_key: accessKey,
        owner_key: ownerKey,
        customer_id: customer?.id ?? null,
        email: input.contact.email,
        phone: input.contact.phone,
        customer_name: input.contact.fullName,
        status: input.paymentMethod === "cod" ? "processing" : "pending_payment",
        payment_status: input.paymentMethod === "cod" ? "cod_pending" : "pending",
        payment_method: input.paymentMethod,
        shipping_address: addr(input.shippingAddress),
        billing_address: addr(billing),
        gstin: input.gstin,
        business_name: input.businessName,
        shipping_method: method.id,
        shipping_method_label: method.label,
        estimated_delivery_from: eta.from,
        estimated_delivery_to: eta.to,
        subtotal: t.subtotal,
        discount_total: t.discountTotal,
        shipping_total: t.shippingTotal,
        cod_fee: t.codFee,
        tax_total: t.taxTotal,
        grand_total: t.grandTotal,
        advance_amount: input.paymentMethod === "cod_advance" ? advanceSplit(t.grandTotal, settings.payments.partialCodAdvancePercent).advance : 0,
        prepaid_discount: t.prepaidDiscount,
        prices_include_tax: settings.tax.pricesIncludeTax,
        tax_breakdown: t.taxBreakdown,
        coupon_id: t.coupon?.applied ? (await couponId(t.coupon.code)) : null,
        coupon_code: t.coupon?.applied ? t.coupon.code : null,
        notes: input.notes,
        gift_message: giftMessage,
        gift_wrap: t.giftWrapFee > 0 || (m.giftWrapEnabled && !!input.giftWrap),
        gift_wrap_fee: t.giftWrapFee,
        hide_prices: m.giftOptionsEnabled && !!input.hidePrices,
        loyalty_points_redeemed: t.loyaltyPoints,
        loyalty_discount: t.loyaltyDiscount,
        referral_code: t.referral?.applied && cart.referral.status === "ok" ? cart.referral.code : null,
        referral_discount: t.referral?.applied ? t.referralDiscount : 0,
        referral_friend_key: cart.referral.status === "ok" ? cart.referral.friendKey : null,
        ip_hash: hashIp(ip),
      },
      p_items: items,
    });
    if (error) {
      if (error.code === "23505" && /order_number/.test(error.message + (error.details ?? ""))) continue;
      const [code, name, left] = (error.message ?? "").split(":");
      if (code === "SHOP_OUT_OF_STOCK") throw new ShopError(Number(left) > 0 ? `Only ${left} of “${name}” left. Please update your cart.` : `“${name}” just sold out. Please update your cart.`, 409, "stock");
      if (STOCK_ERRORS[code]) throw new ShopError(STOCK_ERRORS[code], 409, code.toLowerCase());
      if (REFERRAL_ERRORS.includes(code)) {
        (await cookies()).delete(REFERRAL_COOKIE);
        throw new ShopError("The referral discount can't be used for this order, so it has been removed. Please check your total and place the order again.", 409, "referral");
      }
      console.error("[shop] place order failed:", error.code, error.message, error.details);
      throw new ShopError("We couldn't place your order. Please try again.", 500);
    }
    placed = data as { id: string; order_number: string; duplicate: boolean };
  }
  if (!placed) throw new ShopError("We couldn't place your order. Please try again.", 500);
  if (placed.duplicate) return resumePayment(placed.id);
  // WhatsApp order updates (Phase 4): the checkout tick box, on by default for cash on delivery.
  // A preference only, so it is saved next to the order rather than inside the stock/price transaction.
  const wantsWhatsApp = input.whatsappUpdates ?? whatsappUpdatesDefault(input.paymentMethod);
  if (wantsWhatsApp && settings.afterSales.whatsappOrderUpdates)
    await db().from("shop_orders").update({ whatsapp_updates: true }).eq("id", placed.id)
      .then(({ error }) => { if (error) console.error("[shop] save WhatsApp opt-in failed:", error.message); });
  if (t.bundles.length) {
    // Internal note so the team can see where the discount came from.
    await db().from("shop_order_events").insert({
      order_id: placed.id, note: `Bundle discount: ${t.bundles.map((b) => `${b.name} (${formatINR(b.discount)}${b.sets > 1 ? `, ×${b.sets}` : ""})`).join(", ")}`, actor: "system", is_customer_visible: false,
    }).then(() => {}, (e: unknown) => console.error("[shop] bundle note failed:", e));
  }

  // Accounts made before mobile numbers were required (or by a one-time email code) get the
  // checkout mobile number, so every customer ends up with one.
  if (customer && !customer.phone)
    await db().from("shop_customers").update({ phone: input.contact.phone }).eq("id", customer.id).is("phone", null)
      .then(({ error }) => { if (error) console.error("[shop] save customer mobile failed:", error.message); });

  // Optional account creation during checkout (after the order is safely stored).
  let accountId = customer?.id ?? null;
  if (input.createAccount && !customer && input.password) {
    try {
      const { customer: c, verifyToken } = await registerCustomer({ fullName: input.contact.fullName, email: input.contact.email, phone: input.contact.phone, password: input.password, marketingOptIn: input.marketingOptIn });
      await db().from("shop_orders").update({ customer_id: c.id }).eq("id", placed.id);
      accountId = c.id;
      await startCustomerSession(c.id);
      if (verifyToken) await sendWelcomeVerification(c, verifyToken);
    } catch (e) {
      if (!(e instanceof ShopError && e.code === "exists")) console.error("[shop] checkout account creation failed:", e);
    }
  }
  // The delivery address goes to the customer's address book (skipped if already saved; first = default).
  if (accountId)
    await db().rpc("shop_remember_address", { p_customer_id: accountId, p_address: addr(input.shippingAddress) })
      .then(({ error }) => { if (error) console.error("[shop] remember address failed:", error.message); });
  if (input.marketingOptIn) {
    await db().from("shop_newsletter").upsert({ email: input.contact.email, source: "checkout", status: "subscribed" }, { onConflict: "email", ignoreDuplicates: true }).then(() => {}, () => {});
  }

  if (input.paymentMethod === "cod") {
    await confirmCodOrder(placed.id);
    return { orderId: placed.id, orderNumber: placed.order_number, accessKey, redirect: orderPath(placed.order_number, accessKey, true), payment: null };
  }
  return startRazorpay(placed.id);
}

async function couponId(code: string) {
  const { data } = await db().from("shop_coupons").select("id").eq("code", code).maybeSingle();
  return data?.id ?? null;
}

const orderPath = (number: string, key: string, placed = false) => shopHref(`/order/${number}?key=${encodeURIComponent(key)}${placed ? "&placed=1" : ""}`);

/** Creates (or reuses) the Razorpay order for an unpaid order and returns what the browser needs to open Checkout. */
export async function startRazorpay(orderId: string): Promise<PlaceOrderResult> {
  const o = await getOrderById(orderId);
  if (!o) throw new ShopError("Order not found.", 404);
  const base = { orderId: o.id, orderNumber: o.order_number, accessKey: o.access_key, redirect: orderPath(o.order_number, o.access_key, true) };
  if (!["razorpay", "cod_advance"].includes(o.payment_method) || o.payment_status === "paid" || o.status !== "pending_payment") return { ...base, payment: null };
  if (!shopIntegrations.razorpay) throw new ShopError("Online payment is not available right now.", 503);

  let rzpOrderId = o.payments.find((p) => p.provider === "razorpay" && p.provider_order_id && p.status !== "captured")?.provider_order_id ?? null;
  // Full total, or only the advance for partial COD.
  const due = onlineAmountDue(o);
  if (due <= 0) throw new ShopError("Nothing to pay online for this order.", 409);
  const amount = toPaise(due);
  if (!rzpOrderId) {
    try {
      const r = await razorpay.createOrder(amount, o.order_number, { order_number: o.order_number });
      rzpOrderId = r.id;
      must(await db().from("shop_payments").insert({ order_id: o.id, provider: "razorpay", provider_order_id: r.id, amount: due, status: "created" }), "payment row");
    } catch (e) {
      console.error("[shop] razorpay order failed:", e);
      // Don't hold stock for an order that can't be paid.
      await db().rpc("shop_release_order_stock", { p_order_id: o.id, p_reason: "payment_expired", p_release_coupon: true });
      await db().from("shop_orders").update({ status: "cancelled", cancelled_at: new Date().toISOString(), cancel_reason: "Payment gateway unavailable" }).eq("id", o.id);
      throw new ShopError("We couldn't connect to the payment gateway. No money was taken — please try again in a minute.", 502, "gateway");
    }
  }
  const settings = await getSettings();
  return {
    ...base,
    payment: {
      provider: "razorpay",
      keyId: shopEnv.razorpay.keyId,
      orderId: rzpOrderId,
      amount,
      currency: "INR",
      name: settings.store.name,
      description: o.payment_method === "cod_advance" ? `Advance for order ${o.order_number}` : `Order ${o.order_number}`,
      prefill: { name: o.customer_name, email: o.email, contact: o.phone },
      upiFirst: settings.payments.upiFirst,
    },
  };
}

async function resumePayment(orderId: string) {
  return startRazorpay(orderId);
}
