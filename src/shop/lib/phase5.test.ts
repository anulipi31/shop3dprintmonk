import { describe, expect, it } from "vitest";
import {
  campaignFromPreset, campaignState, cleanGiftMessage, emailKey, giftMessageTooLong, instagramPostUrl, isPrivateAddress, loyaltyBalance, normaliseCode,
  orderItemsPaid, phoneKey, pointsEarned, pointsExpiringSoon, pointsToExpire, redeemablePoints, referralCode, REFERRAL_CODE_RE, referralEligibility,
  referralRewardState, refundedFraction, sameAddress, type ReferralParty,
} from "./marketing";
import { discountRows } from "./order-totals";
import { computeTotals, type CouponRule, type PricingInput } from "./pricing";
import { settingsSchemas } from "./settings-schema";

const line = (key: string, unitPrice: number, quantity = 1, extra: Record<string, unknown> = {}) => ({ key, productId: `p-${key}`, variantId: `v-${key}`, categoryIds: [], unitPrice, quantity, gstRate: 18, ...extra });
const base = (over: Partial<PricingInput> = {}): PricingInput => ({
  lines: [line("a", 600), line("b", 400)],
  coupon: null,
  shipping: { id: "std", label: "Standard", rate: 79, freeAbove: 999 },
  paymentMethod: "cod",
  codFee: 0,
  prepaidDiscount: null,
  pricesIncludeTax: true,
  shippingGstRate: 18,
  storeStateCode: "07",
  destinationStateCode: "07",
  ...over,
});
const coupon = (c: Partial<CouponRule>): CouponRule => ({ id: "c", code: "SAVE", type: "percent", value: 10, maxDiscount: null, minOrderValue: 0, appliesTo: "all", productIds: [], categoryIds: [], freeShipping: false, ...c });
const loyalty = (balance: number, redeem = true) => ({ balance, pointValue: 1, maxRedeemPercent: 20, minRedeemPoints: 50, redeem });
const T0 = new Date("2026-06-01T00:00:00Z");
const days = (n: number) => new Date(T0.getTime() + n * 86_400_000).toISOString();

describe("Phase 5 settings", () => {
  it("are off by default where they change checkout or prices", () => {
    const m = settingsSchemas.marketing.parse({});
    expect(m.loyaltyEnabled).toBe(false);
    expect(m.referralsEnabled).toBe(false);
    expect(m.giftOptionsEnabled).toBe(false);
    expect(m.giftWrapEnabled).toBe(false);
    expect(m.shopTheLookEnabled).toBe(false);
    expect(m.referralStacksWithCoupons).toBe(false);
    expect(m.loyaltyMaxRedeemPercent).toBeLessThanOrEqual(50);
  });
  it("rejects an out-of-range redemption cap", () => {
    expect(() => settingsSchemas.marketing.parse({ loyaltyMaxRedeemPercent: 90 })).toThrow();
  });
});

describe("loyalty points", () => {
  it("earns whole points per ₹100 on what the items cost", () => {
    expect(pointsEarned(999, { earnPer100: 2 })).toBe(19);
    expect(pointsEarned(1000, { earnPer100: 2 })).toBe(20);
    expect(pointsEarned(0, { earnPer100: 2 })).toBe(0);
    expect(pointsEarned(500, { earnPer100: 0 })).toBe(0);
  });
  it("excludes shipping, COD and gift-wrap fees from what was paid for items", () => {
    expect(orderItemsPaid({ grand_total: 1177, shipping_total: 79, cod_fee: 49, gift_wrap_fee: 49 })).toBe(1000);
    expect(orderItemsPaid({ grand_total: 50, shipping_total: 79, cod_fee: 0 })).toBe(0);
  });
  it("caps redemption at the % of the order, the balance and the minimum", () => {
    expect(redeemablePoints(500, 1000, { pointValue: 1, maxRedeemPercent: 20, minRedeemPoints: 50 })).toEqual({ points: 200, value: 200 });
    expect(redeemablePoints(120, 1000, { pointValue: 1, maxRedeemPercent: 20, minRedeemPoints: 50 })).toEqual({ points: 120, value: 120 });
    expect(redeemablePoints(40, 1000, { pointValue: 1, maxRedeemPercent: 20, minRedeemPoints: 50 })).toEqual({ points: 0, value: 0 });
    expect(redeemablePoints(500, 1000, { pointValue: 0.5, maxRedeemPercent: 20, minRedeemPoints: 50 })).toEqual({ points: 400, value: 200 });
    expect(redeemablePoints(500, 0, { pointValue: 1, maxRedeemPercent: 20, minRedeemPoints: 50 })).toEqual({ points: 0, value: 0 });
  });
  it("expires the oldest points first (FIFO), like the database", () => {
    const ledger = [
      { points: 30, expires_at: days(-1) },
      { points: 25, expires_at: days(100) },
      { points: -20, expires_at: null },
    ];
    expect(pointsToExpire(ledger, T0)).toBe(10);
    expect(loyaltyBalance(ledger, T0)).toBe(25);
    // Once the expiry row is written nothing more is due.
    expect(pointsToExpire([...ledger, { points: -10, expires_at: null }], T0)).toBe(0);
  });
  it("warns about points expiring soon", () => {
    const ledger = [{ points: 40, expires_at: days(10) }, { points: 60, expires_at: days(200) }];
    expect(pointsExpiringSoon(ledger, 30, T0)).toEqual({ points: 40, by: days(10) });
    expect(pointsExpiringSoon(ledger, 5, T0).points).toBe(0);
  });
  it("computes the refunded share of an order", () => {
    expect(refundedFraction(250, 1000)).toBe(0.25);
    expect(refundedFraction(2000, 1000)).toBe(1);
    expect(refundedFraction(100, 0)).toBe(0);
  });
});

describe("computeTotals with points, referral and gift wrap", () => {
  it("leaves totals unchanged when nothing new is used", () => {
    const t = computeTotals(base());
    expect(t.grandTotal).toBe(1000);
    expect(t.loyaltyDiscount).toBe(0);
    expect(t.referralDiscount).toBe(0);
    expect(t.giftWrapFee).toBe(0);
    expect(t.referral).toBeNull();
  });
  it("redeems points after other discounts, capped at the %", () => {
    const t = computeTotals(base({ loyalty: loyalty(500) }));
    expect(t.loyaltyPoints).toBe(200);
    expect(t.loyaltyDiscount).toBe(200);
    expect(t.grandTotal).toBe(800);
    expect(t.discountTotal).toBe(200);
  });
  it("shows the offer without applying it when not ticked", () => {
    const t = computeTotals(base({ loyalty: loyalty(500, false) }));
    expect(t.loyaltyAvailable).toEqual({ points: 200, value: 200 });
    expect(t.loyaltyDiscount).toBe(0);
    expect(t.grandTotal).toBe(1000);
  });
  it("does not let points cost the customer free shipping", () => {
    const t = computeTotals(base({ loyalty: loyalty(500) }));
    expect(t.shippingTotal).toBe(0);
    expect(t.shippingFreeReason).toBe("threshold");
  });
  it("applies the points cap to the price after a coupon", () => {
    const t = computeTotals(base({ coupon: coupon({ value: 10 }), loyalty: loyalty(500) }));
    // 1000 − 100 coupon = 900; 20 % of 900 = 180 points.
    expect(t.loyaltyPoints).toBe(180);
    expect(t.grandTotal).toBe(720 + t.shippingTotal);
  });
  it("gives the friend the referral amount", () => {
    const t = computeTotals(base({ referral: { code: "ASHA2345", amount: 100 } }));
    expect(t.referralDiscount).toBe(100);
    expect(t.referral).toMatchObject({ code: "ASHA2345", applied: true });
    // ₹900 is under the ₹999 free-shipping threshold, so shipping is charged.
    expect(t.grandTotal).toBe(979);
  });
  it("uses the better of coupon and referral when they don't stack", () => {
    const small = computeTotals(base({ coupon: coupon({ value: 5 }), referral: { code: "R", amount: 100 } }));
    expect(small.referralDiscount).toBe(100);
    expect(small.coupon).toMatchObject({ applied: false, superseded: true });
    expect(small.discountTotal).toBe(100);
    const big = computeTotals(base({ coupon: coupon({ value: 20 }), referral: { code: "R", amount: 100 } }));
    expect(big.referralDiscount).toBe(0);
    expect(big.referral).toMatchObject({ applied: false });
    expect(big.discountTotal).toBe(200);
  });
  it("adds both when the store lets them stack", () => {
    const t = computeTotals(base({ coupon: coupon({ value: 10 }), referral: { code: "R", amount: 100 }, referralStacksWithCoupons: true }));
    expect(t.discountTotal).toBe(200);
    expect(t.referralDiscount).toBe(100);
  });
  it("never discounts below zero and skips no-coupon items", () => {
    const t = computeTotals(base({ lines: [line("a", 60), line("x", 500, 1, { noCoupon: true })], referral: { code: "R", amount: 100 } }));
    expect(t.referralDiscount).toBe(60);
    expect(t.lines.find((l) => l.key === "x")!.discount).toBe(0);
  });
  it("charges gift wrap as a taxed fee", () => {
    const t = computeTotals(base({ giftWrapFee: 49 }));
    expect(t.giftWrapFee).toBe(49);
    expect(t.grandTotal).toBe(1049);
    expect(t.taxTotal).toBeCloseTo(152.54 + 7.47, 1);
  });
  it("charges no gift wrap on an empty cart", () => {
    expect(computeTotals(base({ lines: [], giftWrapFee: 49 })).giftWrapFee).toBe(0);
  });
  it("keeps line discounts consistent with the total", () => {
    const t = computeTotals(base({ coupon: coupon({ value: 5 }), referral: { code: "R", amount: 100 }, loyalty: loyalty(300), paymentMethod: "razorpay", prepaidDiscount: { type: "percent", value: 5, maxDiscount: 100 } }));
    const sum = t.lines.reduce((s, l) => s + l.discount, 0);
    expect(Math.abs(sum - t.discountTotal)).toBeLessThan(0.011);
    expect(t.grandTotal).toBeGreaterThan(0);
  });
});

describe("order summary discount rows", () => {
  it("lists each discount separately", () => {
    expect(discountRows({ discount_total: 350, coupon_code: "SAVE", prepaid_discount: 50, loyalty_discount: 100, loyalty_points_redeemed: 100, referral_discount: 100 })).toEqual([
      { label: "Discount (SAVE)", amount: 100 },
      { label: "Referral discount", amount: 100 },
      { label: "Online payment discount", amount: 50 },
      { label: "Loyalty points (100)", amount: 100 },
    ]);
    expect(discountRows({ discount_total: 0 })).toEqual([]);
  });
});

describe("referrals", () => {
  const referrer: ReferralParty = { customerId: "r1", email: "asha.k+shop@gmail.com", phone: "+91 98765 43210", addresses: [{ line1: "12, MG Road", pincode: "110001" }], ipHashes: ["ip-r"], deviceKeys: ["dev-r"] };
  const friend = { customerId: "f1", email: "ravi@example.com", phone: "9123456789", address: { line1: "4 Park St", pincode: "700016" }, ipHash: "ip-f", deviceKey: "dev-f" };
  const ok = { referrer, friend, friendHasOrders: false, friendAlreadyReferred: false, itemsValue: 800, minOrder: 499 };
  it("makes readable codes", () => {
    const c = referralCode("Asha Kumar", "x7k2");
    expect(c).toMatch(REFERRAL_CODE_RE);
    expect(c.startsWith("ASHA")).toBe(true);
    expect(referralCode("", "abcd")).toMatch(REFERRAL_CODE_RE);
    expect(referralCode("Ñandú", "0O1I")).toMatch(REFERRAL_CODE_RE);
    expect(normaliseCode(" asha-x7k2 ")).toBe("ASHAX7K2");
  });
  it("normalises phone and email", () => {
    expect(phoneKey("+91 98765-43210")).toBe("9876543210");
    expect(emailKey("A.Sha.K+promo@GMAIL.com")).toBe("ashak@gmail.com");
    expect(emailKey("a.b+x@example.com")).toBe("a.b@example.com");
  });
  it("matches the same address loosely", () => {
    expect(sameAddress({ line1: "12 MG road", pincode: "110 001" }, { line1: "12, M.G. Road", pincode: "110001" })).toBe(true);
    expect(sameAddress({ line1: "12 MG road", pincode: "110001" }, { line1: "12 MG Road", pincode: "110002" })).toBe(false);
    expect(sameAddress({ line1: "12 MG road", pincode: "110001" }, { line1: "12, MG Road", pincode: "110001" })).toBe(true);
    expect(sameAddress({ line1: "1", pincode: "110001" }, { line1: "1", pincode: "110001" })).toBe(false);
  });
  it("accepts a genuine friend", () => {
    expect(referralEligibility(ok)).toEqual({ ok: true });
  });
  it.each([
    ["same account", { customerId: "r1" }],
    ["same Gmail inbox", { email: "ashak@gmail.com" }],
    ["same phone", { phone: "09876543210" }],
    ["same address", { address: { line1: "12 MG Road", pincode: "110001" } }],
    ["same network", { ipHash: "ip-r" }],
    ["same device", { deviceKey: "dev-r" }],
  ])("blocks self-referral: %s", (_n, over) => {
    expect(referralEligibility({ ...ok, friend: { ...friend, ...over } })).toEqual({ ok: false, reason: "self" });
  });
  it("is for a first order only, once, above the minimum", () => {
    expect(referralEligibility({ ...ok, friendHasOrders: true })).toEqual({ ok: false, reason: "not_first_order" });
    expect(referralEligibility({ ...ok, friendAlreadyReferred: true })).toEqual({ ok: false, reason: "used" });
    expect(referralEligibility({ ...ok, itemsValue: 400 })).toEqual({ ok: false, reason: "min_order" });
  });
  it("rewards only after delivery plus the return window", () => {
    const now = new Date("2026-06-20T00:00:00Z");
    const s = { orderStatus: "delivered", paymentStatus: "paid", deliveredAt: "2026-06-10T00:00:00Z", returnWindowDays: 7, hasReturn: false, now };
    expect(referralRewardState(s)).toBe("reward");
    expect(referralRewardState({ ...s, returnWindowDays: 14 })).toBe("wait");
    expect(referralRewardState({ ...s, orderStatus: "shipped", deliveredAt: null })).toBe("wait");
    expect(referralRewardState({ ...s, hasReturn: true })).toBe("void");
    expect(referralRewardState({ ...s, orderStatus: "cancelled" })).toBe("void");
    expect(referralRewardState({ ...s, paymentStatus: "partially_refunded" })).toBe("void");
  });
});

describe("festival campaigns", () => {
  const c = (over: Partial<{ is_enabled: boolean; starts_at: string | null; ends_at: string | null }>) => ({ is_enabled: true, starts_at: days(-1), ends_at: days(5), ...over });
  it("goes live and ends on its own", () => {
    expect(campaignState(c({}), T0)).toBe("live");
    expect(campaignState(c({ starts_at: days(2) }), T0)).toBe("scheduled");
    expect(campaignState(c({ ends_at: days(0) }), T0)).toBe("ended");
    expect(campaignState(c({ is_enabled: false }), T0)).toBe("draft");
    expect(campaignState(c({ starts_at: null }), T0)).toBe("draft");
  });
  it("creates empty presets", () => {
    const d = campaignFromPreset("diwali", T0);
    expect(d).toMatchObject({ name: "Diwali 2026", slug: "diwali-2026", is_enabled: false, starts_at: null, headline: "" });
    expect(campaignFromPreset("holi", new Date("2026-10-01T00:00:00Z")).slug).toBe("holi-2027");
  });
});

describe("gift options", () => {
  it("cleans the card message and enforces the limit", () => {
    expect(cleanGiftMessage("  Happy   Diwali!\r\n\r\n\r\nLove, A  ", 200)).toBe("Happy Diwali!\n\nLove, A");
    expect(cleanGiftMessage("hi\u0007there", 200)).toBe("hithere");
    expect(cleanGiftMessage("   ", 200)).toBeNull();
    expect(cleanGiftMessage("x".repeat(201), 200)).toBeNull();
    expect(giftMessageTooLong("🎉".repeat(200), 200)).toBe(false);
    expect(giftMessageTooLong("🎉".repeat(201), 200)).toBe(true);
  });
});

describe("shop the look", () => {
  it("accepts only Instagram post and reel links", () => {
    expect(instagramPostUrl("https://instagram.com/p/AbC_1-2")).toBe("https://www.instagram.com/p/AbC_1-2/");
    expect(instagramPostUrl("https://www.instagram.com/reel/XYZ/")).toBe("https://www.instagram.com/reel/XYZ/");
    expect(instagramPostUrl("http://instagram.com/p/AbC")).toBeNull();
    expect(instagramPostUrl("https://evil.com/p/AbC")).toBeNull();
    expect(instagramPostUrl("https://instagram.com.evil.com/p/AbC")).toBeNull();
    expect(instagramPostUrl("https://www.instagram.com/someone")).toBeNull();
    expect(instagramPostUrl("javascript:alert(1)")).toBeNull();
  });
  it("refuses private and internal addresses for image imports", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1", "not-an-ip"]) expect(isPrivateAddress(ip), ip).toBe(true);
    for (const ip of ["8.8.8.8", "157.240.1.35", "2a03:2880:f12f:83:face:b00c::25de"]) expect(isPrivateAddress(ip), ip).toBe(false);
  });
});
