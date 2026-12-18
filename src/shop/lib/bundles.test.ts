import { describe, expect, it } from "vitest";
import { computeTotals, type BundleRule, type CouponRule, type PricingInput } from "./pricing";

const line = (key: string, variantId: string, unitPrice: number, quantity = 1) => ({ key, productId: `p-${variantId}`, variantId, categoryIds: [], unitPrice, quantity, gstRate: 18 });
const base = (over: Partial<PricingInput> = {}): PricingInput => ({
  lines: [line("a", "va", 500), line("b", "vb", 300)],
  coupon: null,
  shipping: null,
  paymentMethod: "razorpay",
  codFee: 49,
  pricesIncludeTax: true,
  shippingGstRate: 18,
  storeStateCode: "07",
  destinationStateCode: "07",
  ...over,
});
const pct: BundleRule = { id: "b1", name: "Desk set", type: "percent", value: 10, items: [{ variantId: "va", quantity: 1 }, { variantId: "vb", quantity: 1 }] };
const fixed: BundleRule = { ...pct, id: "b2", type: "fixed", value: 100 };
const coupon = (c: Partial<CouponRule>): CouponRule => ({ id: "c", code: "SAVE", type: "percent", value: 10, maxDiscount: null, minOrderValue: 0, appliesTo: "all", productIds: [], categoryIds: [], freeShipping: false, ...c });

describe("bundle discounts", () => {
  it("applies a % bundle only when every item is in the cart", () => {
    const t = computeTotals(base({ bundles: [pct] }));
    expect(t.bundleDiscount).toBe(80);
    expect(t.discountTotal).toBe(80);
    expect(t.grandTotal).toBe(720);
    expect(t.bundles).toEqual([{ id: "b1", name: "Desk set", sets: 1, discount: 80 }]);
    // Spread in proportion to value: 50 + 30.
    expect(t.lines.map((l) => l.discount)).toEqual([50, 30]);

    const missing = computeTotals(base({ lines: [line("a", "va", 500)], bundles: [pct] }));
    expect(missing.bundleDiscount).toBe(0);
    expect(missing.grandTotal).toBe(500);
  });

  it("fixed ₹ per complete set, counted once per set", () => {
    const t = computeTotals(base({ lines: [line("a", "va", 500, 3), line("b", "vb", 300, 2)], bundles: [fixed] }));
    expect(t.bundles[0].sets).toBe(2);
    expect(t.bundleDiscount).toBe(200);
  });

  it("pools the same variant across lines (different engravings) and caps at the line value", () => {
    const t = computeTotals(base({ lines: [line("a1", "va", 520), line("a2", "va", 540), line("b", "vb", 300)], bundles: [{ ...fixed, value: 5000 }] }));
    // Discount can't exceed one set's value (cheapest va line 520 + vb 300).
    expect(t.bundleDiscount).toBe(820);
    expect(t.lines.find((l) => l.key === "a2")!.discount).toBe(0);
  });

  it("a cart unit counts towards one bundle only", () => {
    const other: BundleRule = { id: "b3", name: "Other", type: "fixed", value: 50, items: [{ variantId: "va", quantity: 1 }, { variantId: "vc", quantity: 1 }] };
    const t = computeTotals(base({ lines: [line("a", "va", 500), line("b", "vb", 300), line("c", "vc", 200)], bundles: [fixed, other] }));
    expect(t.bundles.map((b) => b.id)).toEqual(["b2"]);
    expect(t.bundleDiscount).toBe(100);
  });

  it("ignores bundles with fewer than 2 items or no value", () => {
    expect(computeTotals(base({ bundles: [{ ...pct, items: [pct.items[0]] }] })).bundleDiscount).toBe(0);
    expect(computeTotals(base({ bundles: [{ ...pct, value: 0 }] })).bundleDiscount).toBe(0);
  });
});

describe("bundles and coupons", () => {
  it("don't stack by default: the bigger item discount wins (bundle here)", () => {
    const t = computeTotals(base({ bundles: [pct], coupon: coupon({ value: 5 }) }));
    expect(t.bundleDiscount).toBe(80);
    expect(t.coupon).toMatchObject({ applied: false, superseded: true });
    expect(t.discountTotal).toBe(80);
  });

  it("don't stack by default: the coupon wins when it saves more", () => {
    const t = computeTotals(base({ bundles: [pct], coupon: coupon({ value: 20 }) }));
    expect(t.bundleDiscount).toBe(0);
    expect(t.bundles).toEqual([]);
    expect(t.coupon).toMatchObject({ applied: true });
    expect(t.discountTotal).toBe(160);
  });

  it("a free-shipping coupon still applies next to a bundle", () => {
    const t = computeTotals(base({ bundles: [pct], coupon: coupon({ type: "free_shipping", value: 0 }), shipping: { id: "s", label: "Std", rate: 79, freeAbove: null } }));
    expect(t.bundleDiscount).toBe(80);
    expect(t.shippingTotal).toBe(0);
    expect(t.shippingFreeReason).toBe("coupon");
  });

  it("stack when enabled: the coupon applies to the price after the bundle discount", () => {
    const t = computeTotals(base({ bundles: [pct], coupon: coupon({ value: 10 }), bundlesStackWithCoupons: true }));
    expect(t.bundleDiscount).toBe(80);
    expect(t.coupon).toMatchObject({ applied: true });
    expect(t.discountTotal).toBe(80 + 72);
    expect(t.grandTotal).toBe(648);
  });

  it("without bundles, coupons behave exactly as before", () => {
    const t = computeTotals(base({ coupon: coupon({ value: 10, maxDiscount: 50 }) }));
    expect(t.discountTotal).toBe(50);
    expect(t.bundleDiscount).toBe(0);
  });
});
