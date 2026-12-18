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
};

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
  pricesIncludeTax: boolean;
  shippingGstRate: number;
  /** GST state codes. Same state → CGST + SGST, otherwise IGST. Unknown destination → intra-state estimate. */
  storeStateCode: string | null;
  destinationStateCode: string | null;
};

export type PricedLine = PricingLine & {
  lineSubtotal: number;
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
};

const taxOf = (amount: number, rate: number, inclusive: boolean) => (inclusive ? (amount * rate) / (100 + rate) : (amount * rate) / 100);

export function couponEligible(line: PricingLine, c: CouponRule) {
  if (c.appliesTo === "products") return c.productIds.includes(line.productId);
  if (c.appliesTo === "categories") return line.categoryIds.some((id) => c.categoryIds.includes(id));
  return true;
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
    return { ...l, lineSubtotal, discount: 0, taxable: 0, taxAmount: 0, lineTotal: lineSubtotal };
  });
  const subtotal = round2(lines.reduce((s, l) => s + l.lineSubtotal, 0));

  // ── Bundles, then coupon ──────────────────────────────────────────────────
  let bundle = bundleAllocation(lines, input.bundles ?? []);
  const stack = !!input.bundlesStackWithCoupons;
  let couponResult: Totals["coupon"] = null;
  let couponFreeShipping = false;
  let couponLines = new Map<string, number>();
  const c = input.coupon;
  if (c) {
    const r = couponAllocation(lines, c, stack ? bundle.perLine : new Map());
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
  for (const l of lines) l.discount = round2(Math.min(l.lineSubtotal, (bundle.perLine.get(l.key) ?? 0) + (couponLines.get(l.key) ?? 0)));
  const discountTotal = round2(lines.reduce((s, l) => s + l.discount, 0));
  const afterDiscount = round2(subtotal - discountTotal);

  // ── Shipping ──────────────────────────────────────────────────────────────
  let shippingTotal = 0;
  let shippingFreeReason: Totals["shippingFreeReason"] = null;
  let amountForFreeShipping: number | null = null;
  if (input.shipping && lines.length) {
    const s = input.shipping;
    if (couponFreeShipping) shippingFreeReason = "coupon";
    else if (s.freeAbove != null && afterDiscount >= s.freeAbove) shippingFreeReason = "threshold";
    else {
      shippingTotal = round2(s.rate);
      if (s.freeAbove != null) amountForFreeShipping = round2(s.freeAbove - afterDiscount);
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
  const fees = round2(shippingTotal + codFee);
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
  };
}
