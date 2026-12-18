import { describe, expect, it } from "vitest";
import { isNoReply, isYesReply, messageParam, msisdn, firstName, lastTen } from "./messaging";
import { cleanCode, maskIdentifier, nameFromEmail, parseIdentifier, OTP_LENGTH, OTP_MAX_ATTEMPTS, OTP_TTL_MINUTES } from "./otp";
import { stateFromPin, tidyPlace } from "./pin-lookup";
import { computeTotals, normalisePrepaid, prepaidDiscountFor, type CouponRule, type PricingInput, type PrepaidDiscount } from "./pricing";
import { settingsSchemas } from "./settings-schema";

const line = (key: string, unitPrice: number, quantity = 1, extra: Record<string, unknown> = {}) => ({ key, productId: `p-${key}`, variantId: `v-${key}`, categoryIds: [], unitPrice, quantity, gstRate: 18, ...extra });
const pct5: PrepaidDiscount = { type: "percent", value: 5, maxDiscount: 100 };
const base = (over: Partial<PricingInput> = {}): PricingInput => ({
  lines: [line("a", 600), line("b", 400)],
  coupon: null,
  shipping: { id: "std", label: "Standard", rate: 79, freeAbove: 999 },
  paymentMethod: "razorpay",
  codFee: 49,
  prepaidDiscount: pct5,
  pricesIncludeTax: true,
  shippingGstRate: 18,
  storeStateCode: "07",
  destinationStateCode: "07",
  ...over,
});
const coupon = (c: Partial<CouponRule>): CouponRule => ({ id: "c", code: "SAVE", type: "percent", value: 10, maxDiscount: null, minOrderValue: 0, appliesTo: "all", productIds: [], categoryIds: [], freeShipping: false, ...c });

describe("prepaid (online payment) discount", () => {
  it("applies a % discount only when paying online", () => {
    const online = computeTotals(base());
    expect(online.prepaidDiscount).toBe(50);
    expect(online.discountTotal).toBe(50);
    expect(online.grandTotal).toBe(950);
    for (const m of ["cod", "cod_advance", null] as const) {
      const t = computeTotals(base({ paymentMethod: m }));
      expect(t.prepaidDiscount).toBe(0);
      expect(t.discountTotal).toBe(0);
    }
  });

  it("respects the cap and fixed amounts", () => {
    expect(computeTotals(base({ lines: [line("a", 5000)] })).prepaidDiscount).toBe(100);
    expect(computeTotals(base({ prepaidDiscount: { type: "fixed", value: 30, maxDiscount: null } })).prepaidDiscount).toBe(30);
    // Never more than the items are worth.
    expect(computeTotals(base({ lines: [line("a", 20)], prepaidDiscount: { type: "fixed", value: 50, maxDiscount: null } })).prepaidDiscount).toBe(20);
  });

  it("is spread over lines and adds up exactly", () => {
    const t = computeTotals(base({ lines: [line("a", 333), line("b", 333), line("c", 334)] }));
    const sum = Math.round(t.lines.reduce((s, l) => s + l.discount, 0) * 100) / 100;
    expect(sum).toBe(t.prepaidDiscount);
    expect(t.prepaidDiscount).toBe(50);
  });

  it("works on the price after coupons and bulk tiers", () => {
    const t = computeTotals(base({ coupon: coupon({ value: 10 }) }));
    // 1000 − 10% = 900, then 5% = 45.
    expect(t.prepaidDiscount).toBe(45);
    expect(t.discountTotal).toBe(145);
    const bulk = computeTotals(base({ lines: [line("a", 100, 10, { bulkTiers: [{ minQty: 10, percent: 10 }], bulkKey: "a" })] }));
    // 1000 − 10% bulk = 900 → 5% = 45.
    expect(bulk.prepaidDiscount).toBe(45);
  });

  it("never costs the customer free shipping", () => {
    // ₹1000 of items with free shipping above ₹999: still free after the 5% online discount.
    const t = computeTotals(base());
    expect(t.shippingTotal).toBe(0);
    expect(t.shippingFreeReason).toBe("threshold");
  });

  it("off when not configured", () => {
    expect(computeTotals(base({ prepaidDiscount: null })).prepaidDiscount).toBe(0);
    expect(computeTotals(base({ prepaidDiscount: undefined })).grandTotal).toBe(1000);
  });

  it("normalises unsafe settings", () => {
    expect(normalisePrepaid({ type: "percent", value: 0, maxDiscount: null })).toBeNull();
    expect(normalisePrepaid({ type: "percent", value: 60, maxDiscount: null })).toBeNull();
    expect(normalisePrepaid({ type: "fixed", value: -5, maxDiscount: null })).toBeNull();
    expect(normalisePrepaid({ type: "percent", value: 5, maxDiscount: 0 })).toEqual({ type: "percent", value: 5, maxDiscount: null });
    expect(prepaidDiscountFor(0, pct5)).toBe(0);
    expect(prepaidDiscountFor(1000, pct5)).toBe(50);
  });

  it("settings refuse a % over 50 and an auto-cancel before the flag", () => {
    const pay = settingsSchemas.payments;
    expect(pay.safeParse({ prepaidDiscountType: "percent", prepaidDiscountValue: 60 }).success).toBe(false);
    expect(pay.safeParse({ prepaidDiscountType: "fixed", prepaidDiscountValue: 60 }).success).toBe(true);
    expect(pay.safeParse({ codConfirmFlagHours: 12, codAutoCancelHours: 6 }).success).toBe(false);
    expect(pay.safeParse({ codConfirmFlagHours: 12, codAutoCancelHours: 0 }).success).toBe(true);
    expect(pay.safeParse({ codConfirmFlagHours: 12, codAutoCancelHours: 24 }).success).toBe(true);
    const d = pay.parse({});
    expect([d.upiFirst, d.prepaidDiscountEnabled, d.codConfirmEnabled, d.codAutoCancelHours]).toEqual([false, false, false, 0]);
    const s = settingsSchemas.storefront.parse({});
    expect([s.pinAutofill, s.otpLoginEnabled, s.abandonedCartEnabled]).toEqual([false, false, false]);
  });
});

describe("message templates", () => {
  it("cleans user text for template variables", () => {
    expect(messageParam("  Asha \n\n Rao\t ", 60)).toBe("Asha Rao");
    expect(messageParam("a\u202Eb\u0000c", 60)).toBe("a b c"); // control/bidi characters never reach the template
    expect(messageParam("", 60)).toBe("-");
    expect(messageParam("x".repeat(80), 10)).toHaveLength(10);
    expect(messageParam("x".repeat(80), 10).endsWith("…")).toBe(true);
    expect(firstName("  Asha Rao ")).toBe("Asha");
    expect(firstName("")).toBe("there");
  });

  it("formats Indian mobiles for providers", () => {
    expect(msisdn("+919876543210")).toBe("919876543210");
    expect(msisdn("98765 43210")).toBe("919876543210");
    expect(msisdn("12345")).toBeNull();
    expect(lastTen("+91 98765-43210")).toBe("9876543210");
  });

  it("reads YES / NO replies", () => {
    for (const y of ["YES", "yes", " Yes! ", "y", "confirm", "Confirmed", "ok"]) expect(isYesReply(y)).toBe(true);
    for (const n of ["no", "NO", "cancel", "Cancel order"]) expect(isNoReply(n)).toBe(true);
    for (const other of ["yes please cancel", "maybe", "", "nope"]) expect(isYesReply(other)).toBe(false);
    expect(isNoReply("yes")).toBe(false);
  });
});

describe("one-time sign-in codes", () => {
  it("are 6 digits, 10 minutes, 5 tries", () => {
    expect([OTP_LENGTH, OTP_TTL_MINUTES, OTP_MAX_ATTEMPTS]).toEqual([6, 10, 5]);
  });

  it("parse an email or Indian mobile", () => {
    expect(parseIdentifier(" Asha@Example.COM ")).toEqual({ kind: "email", value: "asha@example.com" });
    expect(parseIdentifier("98765 43210")).toEqual({ kind: "phone", value: "+919876543210" });
    expect(parseIdentifier("not-an-email@")).toBeNull();
    expect(parseIdentifier("12345")).toBeNull();
  });

  it("accept only a clean 6-digit code", () => {
    expect(cleanCode("123 456")).toBe("123456");
    expect(cleanCode("123-456")).toBe("123456");
    expect(cleanCode("12345")).toBeNull();
    expect(cleanCode("12345a")).toBeNull();
    expect(cleanCode("1234567")).toBeNull();
  });

  it("mask the contact and make a readable name", () => {
    expect(maskIdentifier({ kind: "email", value: "asha@example.com" })).toBe("a•••@example.com");
    expect(maskIdentifier({ kind: "phone", value: "+919876543210" })).toBe("+91 •••••• 3210");
    expect(nameFromEmail("asha.rao92@x.com")).toBe("Asha Rao");
    expect(nameFromEmail("123@x.com")).toBe("Customer");
  });
});

describe("PIN code autofill (offline)", () => {
  it("finds the state from the PIN prefix", () => {
    expect(stateFromPin("110001")).toBe("Delhi");
    expect(stateFromPin("400001")).toBe("Maharashtra");
    expect(stateFromPin("403001")).toBe("Goa");
    expect(stateFromPin("560001")).toBe("Karnataka");
    expect(stateFromPin("160017")).toBe("Chandigarh");
    expect(stateFromPin("737101")).toBe("Sikkim");
    expect(stateFromPin("012345")).toBeNull();
    expect(stateFromPin("11001")).toBeNull();
  });

  it("tidies API place names", () => {
    expect(tidyPlace("NEW DELHI")).toBe("New Delhi");
    expect(tidyPlace("  south   west <b>delhi</b> ")).toBe("South West B Delhi B");
  });
});
