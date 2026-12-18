import { redeemablePoints } from "./marketing";
import { formatINR, round2 } from "./money";
import { collectsCash, type PaymentMethod } from "./payment";

/**
 * The single price calculator for carts, checkout and orders. Pure and
 * deterministic; the server always feeds it live prices from the database, so
 * totals can't be influenced from the browser. Unit tested in pricing.test.ts.
 */

export type PricingLine = {
  key: string;
  productId: string;
  /** Needed for bundle discounts (bundles are made of variants). */
  variantId?: string;
  categoryIds: string[]; // product category + its parent
  unitPrice: number; // incl. customisation surcharge
  quantity: number;
  gstRate: number;
  /** Bulk / B2B quantity tiers (e.g. 10+ = 5% off). Quantities are pooled per `bulkKey`. */
  bulkTiers?: BulkTier[];
  /** Lines sharing a key count together towards a tier (the variant, or the product when tiers are set on the product). */
  bulkKey?: string;
  /** Lines that coupons never discount (custom prints, pay-link items). */
  noCoupon?: boolean;
};

export type BulkTier = { minQty: number; percent: number };

/** Store setting: ₹ or % off for paying the whole order online, with an optional cap (₹). */
export type PrepaidDiscount = { type: "percent" | "fixed"; value: number; maxDiscount: number | null };

export type CouponRule = {
  id: string;
  code: string;
  type: "percent" | "fixed" | "free_shipping";
  value: number;
  maxDiscount: number | null;
  minOrderValue: number;
  appliesTo: "all" | "products" | "categories";
  productIds: string[];
  categoryIds: string[];
  freeShipping: boolean;
};

/** "Frequently bought together": a discount when every item of the bundle is in the cart. */
export type BundleRule = {
  id: string;
  name: string;
  type: "percent" | "fixed";
  /** percent: % off the bundle items' value; fixed: ₹ off per complete bundle. */
  value: number;
  items: { variantId: string; quantity: number }[];
};

export type PricingInput = {
  lines: PricingLine[];
  coupon: CouponRule | null;
  /** Active bundles that might apply. Applied in the given order; each cart unit counts towards one bundle at most. */
  bundles?: BundleRule[];
  /** When false (default), a coupon and a bundle discount don't stack: the bigger item discount is used. */
  bundlesStackWithCoupons?: boolean;
  shipping: { id: string; label: string; rate: number; freeAbove: number | null } | null;
  paymentMethod: PaymentMethod | null;
  codFee: number;
  /** "Discount for paying online": applied only when the whole order is paid online (razorpay). */
  prepaidDiscount?: PrepaidDiscount | null;
  pricesIncludeTax: boolean;
  shippingGstRate: number;
  /** GST state codes. Same state → CGST + SGST, otherwise IGST. Unknown destination → intra-state estimate. */
  storeStateCode: string | null;
  destinationStateCode: string | null;
  /** Referral (Phase 5): ₹ off a friend's first order, checked for eligibility by the server beforehand. */
  referral?: { code: string; amount: number } | null;
  /** When false (default), the referral discount and a coupon don't combine: the bigger item discount is used. */
  referralStacksWithCoupons?: boolean;
  /** Loyalty points (Phase 5): the signed-in customer's balance and the store's redemption rules. */
  loyalty?: { balance: number; pointValue: number; maxRedeemPercent: number; minRedeemPoints: number; redeem: boolean } | null;
  /** Gift wrap add-on (Phase 5), charged like a fee (GST at the shipping rate). 0 = none. */
  giftWrapFee?: number;
};

export type PricedLine = PricingLine & {
  lineSubtotal: number;
  /** Bulk tier applied to this line (0 = none). */
  bulkPercent: number;
  discount: number;
  taxable: number;
  taxAmount: number;
  lineTotal: number;
};

export type Totals = {
  lines: PricedLine[];
  subtotal: number;
  discountTotal: number;
  shippingTotal: number;
  shippingFreeReason: "threshold" | "coupon" | null;
  amountForFreeShipping: number | null;
  codFee: number;
  taxTotal: number;
  grandTotal: number;
  taxBreakdown: { type: "intra" | "inter"; cgst: number; sgst: number; igst: number; taxableValue: number; byRate: { rate: number; taxable: number; tax: number }[] };
  coupon: { code: string; applied: boolean; message: string | null; superseded?: boolean } | null;
  /** Bundle discounts applied (included in discountTotal). */
  bundleDiscount: number;
  bundles: { id: string; name: string; sets: number; discount: number }[];
  /** Bulk quantity discounts applied (included in discountTotal). */
  bulkDiscount: number;
  /** Discount for paying online (included in discountTotal). */
  prepaidDiscount: number;
  /** Referral discount on a friend's first order (included in discountTotal). */
  referralDiscount: number;
  referral: { code: string; applied: boolean; message: string | null } | null;
  /** Points used and what they took off (included in discountTotal). */
  loyaltyPoints: number;
  loyaltyDiscount: number;
  /** What the customer could redeem on this cart (shown as "Use 120 points, save ₹120"). */
  loyaltyAvailable: { points: number; value: number } | null;
  /** Gift wrap add-on (a fee, like shipping). */
  giftWrapFee: number;
};

const taxOf = (amount: number, rate: number, inclusive: boolean) => (inclusive ? (amount * rate) / (100 + rate) : (amount * rate) / 100);

export function couponEligible(line: PricingLine, c: CouponRule) {
  if (line.noCoupon) return false;
  if (c.appliesTo === "products") return c.productIds.includes(line.productId);
  if (c.appliesTo === "categories") return line.categoryIds.some((id) => c.categoryIds.includes(id));
  return true;
}

/** Clean, sorted tiers: positive whole quantities ≥ 2, 0 < percent ≤ 90, one tier per quantity. */
export function normaliseTiers(tiers: BulkTier[] | null | undefined): BulkTier[] {
  const byQty = new Map<number, number>();
  for (const t of tiers ?? []) {
    const q = Math.floor(Number(t?.minQty));
    const p = round2(Number(t?.percent));
    if (!Number.isFinite(q) || !Number.isFinite(p) || q < 2 || p <= 0 || p > 90) continue;
    byQty.set(q, p);
  }
  return [...byQty].sort((a, b) => a[0] - b[0]).map(([minQty, percent]) => ({ minQty, percent }));
}

/** The best tier for a quantity (the highest minQty reached), or null. */
export function bulkTierFor(tiers: BulkTier[] | null | undefined, quantity: number): BulkTier | null {
  let best: BulkTier | null = null;
  for (const t of normaliseTiers(tiers)) if (quantity >= t.minQty && (!best || t.percent >= best.percent)) best = t;
  return best;
}

/** Bulk discount per line key. Quantities are pooled per bulkKey (lines without tiers are skipped). */
export function bulkAllocation(lines: { key: string; productId: string; unitPrice: number; quantity: number; bulkTiers?: BulkTier[]; bulkKey?: string }[]) {
  const pooled = new Map<string, number>();
  const keyOf = (l: (typeof lines)[number]) => l.bulkKey ?? l.productId;
  for (const l of lines) if (l.bulkTiers?.length) pooled.set(keyOf(l), (pooled.get(keyOf(l)) ?? 0) + l.quantity);
  const perLine = new Map<string, number>();
  const percent = new Map<string, number>();
  for (const l of lines) {
    if (!l.bulkTiers?.length) continue;
    const tier = bulkTierFor(l.bulkTiers, pooled.get(keyOf(l)) ?? 0);
    if (!tier) continue;
    perLine.set(l.key, round2((l.unitPrice * l.quantity * tier.percent) / 100));
    percent.set(l.key, tier.percent);
  }
  return { perLine, percent, total: round2([...perLine.values()].reduce((s, x) => s + x, 0)) };
}

/**
 * Bundle discounts per line key. A bundle applies once per complete set of its items in the cart
 * (quantities are pooled per variant across lines, e.g. the same item with different engravings).
 * The discount is spread over the bundle's lines in proportion to their value.
 */
export function bundleAllocation(lines: { key: string; variantId?: string; unitPrice: number; quantity: number }[], bundles: BundleRule[]) {
  const perLine = new Map<string, number>();
  const applied: Totals["bundles"] = [];
  const byVariant = new Map<string, typeof lines>();
  for (const l of lines) if (l.variantId) byVariant.set(l.variantId, [...(byVariant.get(l.variantId) ?? []), l]);
  const remaining = new Map([...byVariant].map(([v, ls]) => [v, ls.reduce((s, l) => s + l.quantity, 0)]));
  // Each line can only be discounted down to zero.
  const room = new Map(lines.map((l) => [l.key, round2(l.unitPrice * l.quantity)]));

  for (const b of bundles) {
    if (b.items.length < 2 || b.value <= 0) continue;
    const sets = Math.min(...b.items.map((it) => Math.floor((remaining.get(it.variantId) ?? 0) / Math.max(1, it.quantity))));
    if (!Number.isFinite(sets) || sets <= 0) continue;
    // Price of one item of a variant: its cheapest line (personalisation surcharges aren't discounted extra).
    const unit = (variantId: string) => Math.min(...byVariant.get(variantId)!.map((l) => l.unitPrice));
    const parts = b.items.map((it) => ({ variantId: it.variantId, value: round2(unit(it.variantId) * it.quantity * sets) }));
    const bundleValue = round2(parts.reduce((s, x) => s + x.value, 0));
    if (bundleValue <= 0) continue;
    let discount = b.type === "percent" ? (bundleValue * Math.min(b.value, 90)) / 100 : b.value * sets;
    discount = round2(Math.min(discount, bundleValue));
    let left = discount;
    let given = 0;
    parts.forEach((part, i) => {
      let share = i === parts.length - 1 ? left : round2((discount * part.value) / bundleValue);
      left = round2(left - share);
      for (const l of byVariant.get(part.variantId)!) {
        if (share <= 0) break;
        const take = round2(Math.min(share, room.get(l.key) ?? 0));
        if (take <= 0) continue;
        perLine.set(l.key, round2((perLine.get(l.key) ?? 0) + take));
        room.set(l.key, round2((room.get(l.key) ?? 0) - take));
        share = round2(share - take);
        given = round2(given + take);
      }
    });
    for (const it of b.items) remaining.set(it.variantId, (remaining.get(it.variantId) ?? 0) - it.quantity * sets);
    if (given > 0) applied.push({ id: b.id, name: b.name, sets, discount: given });
  }
  return { perLine, applied, total: round2(applied.reduce((s, x) => s + x.discount, 0)) };
}

/** Coupon discount per line key, computed on each line's value after `already` (earlier discounts). */
function couponAllocation(lines: PricedLine[], c: CouponRule, already: Map<string, number>) {
  const perLine = new Map<string, number>();
  const eligible = lines.filter((l) => couponEligible(l, c));
  const base = (l: PricedLine) => round2(l.lineSubtotal - (already.get(l.key) ?? 0));
  // The minimum order value is checked on the items' full value, as before bundles existed.
  const eligibleSubtotal = round2(eligible.reduce((s, l) => s + l.lineSubtotal, 0));
  const eligibleNet = round2(eligible.reduce((s, l) => s + base(l), 0));
  if (!eligible.length) return { perLine, discount: 0, freeShipping: false, result: { code: c.code, applied: false, message: "This code doesn't apply to the items in your cart." } };
  if (eligibleSubtotal < c.minOrderValue)
    return { perLine, discount: 0, freeShipping: false, result: { code: c.code, applied: false, message: `Add items worth ₹${round2(c.minOrderValue - eligibleSubtotal)} more to use this code.` } };
  let discount = 0;
  if (c.type === "percent") discount = (eligibleNet * c.value) / 100;
  else if (c.type === "fixed") discount = c.value;
  if (c.maxDiscount != null) discount = Math.min(discount, c.maxDiscount);
  discount = round2(Math.max(0, Math.min(discount, eligibleNet)));
  // Spread the discount over eligible lines in proportion to their value (last line takes the rounding).
  let left = discount;
  eligible.forEach((l, i) => {
    const share = i === eligible.length - 1 ? left : eligibleNet > 0 ? round2((discount * base(l)) / eligibleNet) : 0;
    const d = round2(Math.max(0, Math.min(share, base(l))));
    perLine.set(l.key, d);
    left = round2(left - d);
  });
  return { perLine, discount, freeShipping: c.type === "free_shipping" || c.freeShipping, result: { code: c.code, applied: true, message: null } as NonNullable<Totals["coupon"]> };
}

export function computeTotals(input: PricingInput): Totals {
  const lines: PricedLine[] = input.lines.map((l) => {
    const lineSubtotal = round2(l.unitPrice * l.quantity);
    return { ...l, lineSubtotal, bulkPercent: 0, discount: 0, taxable: 0, taxAmount: 0, lineTotal: lineSubtotal };
  });
  const subtotal = round2(lines.reduce((s, l) => s + l.lineSubtotal, 0));

  // ── Bulk tiers, then bundles, then coupon ─────────────────────────────────
  // Bulk tiers act like a lower unit price: bundles and coupons work on the price after them.
  const bulk = bulkAllocation(lines);
  for (const l of lines) l.bulkPercent = bulk.percent.get(l.key) ?? 0;
  let bundle = bundleAllocation(
    lines.map((l) => ({ ...l, unitPrice: round2(l.unitPrice * (1 - l.bulkPercent / 100)) })),
    input.bundles ?? [],
  );
  const stack = !!input.bundlesStackWithCoupons;
  let couponResult: Totals["coupon"] = null;
  let couponFreeShipping = false;
  let couponLines = new Map<string, number>();
  const c = input.coupon;
  if (c) {
    const already = new Map(bulk.perLine);
    if (stack) for (const [k, v] of bundle.perLine) already.set(k, round2((already.get(k) ?? 0) + v));
    const r = couponAllocation(lines, c, already);
    couponResult = r.result;
    if (r.result.applied) {
      if (!stack && bundle.total > 0 && r.discount > 0) {
        // No stacking: keep whichever saves the customer more on the items.
        if (r.discount > bundle.total) bundle = { perLine: new Map(), applied: [], total: 0 };
        else {
          couponResult = { code: c.code, applied: false, superseded: true, message: `Your bundle saving (${formatINR(bundle.total)}) is the better deal, so this code isn't used (bundles and codes don't combine).` };
          r.perLine.clear();
          r.freeShipping = false;
        }
      }
      couponLines = r.perLine;
      couponFreeShipping = r.freeShipping;
    }
  }
  for (const l of lines) l.discount = round2(Math.min(l.lineSubtotal, (bulk.perLine.get(l.key) ?? 0) + (bundle.perLine.get(l.key) ?? 0) + (couponLines.get(l.key) ?? 0)));

  // ── Referral (friend's first order) ──────────────────────────────────────
  // A fixed ₹ amount on the items coupons can discount. Without stacking, the bigger of the
  // coupon and the referral discount is used.
  let referralResult: Totals["referral"] = null;
  let referralDiscount = 0;
  const ref = input.referral;
  if (ref && ref.amount > 0 && lines.length) {
    const couponItems = round2([...couponLines.values()].reduce((s, v) => s + v, 0));
    const open = lines.filter((l) => !l.noCoupon && l.lineSubtotal - l.discount > 0);
    const room = round2(open.reduce((s, l) => s + l.lineSubtotal - l.discount + (input.referralStacksWithCoupons ? 0 : (couponLines.get(l.key) ?? 0)), 0));
    const amount = round2(Math.min(ref.amount, room));
    if (!input.referralStacksWithCoupons && couponItems > 0 && amount > 0) {
      if (amount > couponItems) {
        // The referral saves more: drop the coupon's item discount (free shipping from it goes too).
        for (const l of lines) l.discount = round2(Math.max(0, l.discount - (couponLines.get(l.key) ?? 0)));
        couponLines = new Map();
        couponFreeShipping = false;
        if (couponResult) couponResult = { code: couponResult.code, applied: false, superseded: true, message: `Your referral discount (${formatINR(amount)}) is the better deal, so this code isn't used (they don't combine).` };
      } else {
        referralResult = { code: ref.code, applied: false, message: "Your coupon saves more than the referral discount, so the coupon is used (they don't combine)." };
      }
    }
    if (!referralResult) {
      const per = spread(lines.filter((l) => !l.noCoupon), amount);
      for (const l of lines) l.discount = round2(Math.min(l.lineSubtotal, l.discount + (per.get(l.key) ?? 0)));
      referralDiscount = round2([...per.values()].reduce((s, v) => s + v, 0));
      referralResult = { code: ref.code, applied: referralDiscount > 0, message: referralDiscount > 0 ? null : "The referral discount doesn't apply to the items in your cart." };
    }
  }
  // Online-payment discount last, on what the items cost after every other discount.
  const prepaid = input.paymentMethod === "razorpay" ? prepaidAllocation(lines, input.prepaidDiscount ?? null) : new Map<string, number>();
  for (const l of lines) l.discount = round2(Math.min(l.lineSubtotal, l.discount + (prepaid.get(l.key) ?? 0)));
  const prepaidDiscount = round2([...prepaid.values()].reduce((s, v) => s + v, 0));

  // ── Loyalty points, after every discount (they work like store credit) ─────
  let loyaltyPoints = 0;
  let loyaltyDiscount = 0;
  let loyaltyAvailable: Totals["loyaltyAvailable"] = null;
  const lo = input.loyalty;
  if (lo && lines.length) {
    const itemsNet = round2(lines.reduce((s, l) => s + l.lineSubtotal - l.discount, 0));
    const r = redeemablePoints(lo.balance, itemsNet, lo);
    loyaltyAvailable = r.points > 0 ? r : null;
    if (lo.redeem && r.points > 0) {
      const per = spread(lines, r.value);
      for (const l of lines) l.discount = round2(Math.min(l.lineSubtotal, l.discount + (per.get(l.key) ?? 0)));
      loyaltyDiscount = round2([...per.values()].reduce((s, v) => s + v, 0));
      loyaltyPoints = loyaltyDiscount >= r.value - 0.001 ? r.points : Math.floor(loyaltyDiscount / lo.pointValue + 1e-9);
    }
  }
  const discountTotal = round2(lines.reduce((s, l) => s + l.discount, 0));
  const afterDiscount = round2(subtotal - discountTotal);
  // Paying online or with points must never cost free shipping: the threshold ignores both.
  const forShipping = round2(afterDiscount + prepaidDiscount + loyaltyDiscount);

  // ── Shipping ──────────────────────────────────────────────────────────────
  let shippingTotal = 0;
  let shippingFreeReason: Totals["shippingFreeReason"] = null;
  let amountForFreeShipping: number | null = null;
  if (input.shipping && lines.length) {
    const s = input.shipping;
    if (couponFreeShipping) shippingFreeReason = "coupon";
    else if (s.freeAbove != null && forShipping >= s.freeAbove) shippingFreeReason = "threshold";
    else {
      shippingTotal = round2(s.rate);
      if (s.freeAbove != null) amountForFreeShipping = round2(s.freeAbove - forShipping);
    }
  }
  // Charged whenever the courier collects cash, including the balance of a partial-COD order.
  const codFee = input.paymentMethod && collectsCash(input.paymentMethod) && lines.length ? round2(input.codFee) : 0;

  // ── GST ───────────────────────────────────────────────────────────────────
  const inclusive = input.pricesIncludeTax;
  const byRate = new Map<number, { taxable: number; tax: number }>();
  const addRate = (rate: number, taxable: number, tax: number) => {
    const r = byRate.get(rate) ?? { taxable: 0, tax: 0 };
    r.taxable += taxable;
    r.tax += tax;
    byRate.set(rate, r);
  };
  for (const l of lines) {
    const net = round2(l.lineSubtotal - l.discount);
    l.taxAmount = round2(taxOf(net, l.gstRate, inclusive));
    l.taxable = round2(inclusive ? net - l.taxAmount : net);
    l.lineTotal = round2(inclusive ? net : net + l.taxAmount);
    addRate(l.gstRate, l.taxable, l.taxAmount);
  }
  const giftWrapFee = lines.length && (input.giftWrapFee ?? 0) > 0 ? round2(input.giftWrapFee!) : 0;
  const fees = round2(shippingTotal + codFee + giftWrapFee);
  const feeTax = round2(taxOf(fees, input.shippingGstRate, inclusive));
  if (fees > 0) addRate(input.shippingGstRate, round2(inclusive ? fees - feeTax : fees), feeTax);

  const taxTotal = round2(lines.reduce((s, l) => s + l.taxAmount, 0) + (fees > 0 ? feeTax : 0));
  const taxableValue = round2([...byRate.values()].reduce((s, r) => s + r.taxable, 0));
  const intra = !input.destinationStateCode || !input.storeStateCode || input.destinationStateCode === input.storeStateCode;
  const cgst = intra ? round2(taxTotal / 2) : 0;
  const sgst = intra ? round2(taxTotal - cgst) : 0;
  const igst = intra ? 0 : taxTotal;

  const grandTotal = inclusive ? round2(afterDiscount + fees) : round2(afterDiscount + fees + taxTotal);

  return {
    lines,
    subtotal,
    discountTotal,
    shippingTotal,
    shippingFreeReason,
    amountForFreeShipping,
    codFee,
    taxTotal,
    grandTotal,
    taxBreakdown: {
      type: intra ? "intra" : "inter",
      cgst,
      sgst,
      igst,
      taxableValue,
      byRate: [...byRate.entries()].sort((a, b) => a[0] - b[0]).map(([rate, v]) => ({ rate, taxable: round2(v.taxable), tax: round2(v.tax) })),
    },
    coupon: couponResult,
    bundleDiscount: bundle.total,
    bundles: bundle.applied,
    bulkDiscount: bulk.total,
    prepaidDiscount,
    referralDiscount,
    referral: referralResult,
    loyaltyPoints,
    loyaltyDiscount,
    loyaltyAvailable,
    giftWrapFee,
  };
}

/** Spreads a ₹ amount over lines in proportion to what each still costs (last line takes the rounding). */
function spread(lines: PricedLine[], amount: number) {
  const perLine = new Map<string, number>();
  const net = (l: PricedLine) => round2(l.lineSubtotal - l.discount);
  const open = lines.filter((l) => net(l) > 0);
  const value = round2(open.reduce((s, l) => s + net(l), 0));
  const total = round2(Math.max(0, Math.min(amount, value)));
  if (total <= 0) return perLine;
  let left = total;
  open.forEach((l, i) => {
    const share = i === open.length - 1 ? left : round2((total * net(l)) / value);
    const d = round2(Math.max(0, Math.min(share, net(l), left)));
    if (d > 0) perLine.set(l.key, d);
    left = round2(left - d);
  });
  return perLine;
}

/** Clean prepaid-discount setting: null when switched off or worth nothing. */
export function normalisePrepaid(p: PrepaidDiscount | null | undefined): PrepaidDiscount | null {
  if (!p) return null;
  const value = round2(Number(p.value));
  if (!Number.isFinite(value) || value <= 0) return null;
  if (p.type === "percent" && value > 50) return null; // the settings form caps it; never trust a bigger %
  const cap = p.maxDiscount == null ? null : round2(Number(p.maxDiscount));
  return { type: p.type, value, maxDiscount: cap != null && Number.isFinite(cap) && cap > 0 ? cap : null };
}

/** Amount the online-payment discount is worth on a given items value (after other discounts). */
export function prepaidDiscountFor(itemsValue: number, p: PrepaidDiscount | null | undefined): number {
  const d = normalisePrepaid(p);
  if (!d || itemsValue <= 0) return 0;
  let v = d.type === "percent" ? (itemsValue * d.value) / 100 : d.value;
  if (d.maxDiscount != null) v = Math.min(v, d.maxDiscount);
  return round2(Math.max(0, Math.min(v, itemsValue)));
}

/** Spreads the prepaid discount over lines in proportion to what each still costs (last line takes the rounding). */
function prepaidAllocation(lines: PricedLine[], p: PrepaidDiscount | null) {
  const perLine = new Map<string, number>();
  const net = (l: PricedLine) => round2(l.lineSubtotal - l.discount);
  const value = round2(lines.reduce((s, l) => s + net(l), 0));
  const total = prepaidDiscountFor(value, p);
  if (total <= 0) return perLine;
  const open = lines.filter((l) => net(l) > 0);
  let left = total;
  open.forEach((l, i) => {
    const share = i === open.length - 1 ? left : round2((total * net(l)) / value);
    const d = round2(Math.max(0, Math.min(share, net(l), left)));
    if (d > 0) perLine.set(l.key, d);
    left = round2(left - d);
  });
  return perLine;
}
