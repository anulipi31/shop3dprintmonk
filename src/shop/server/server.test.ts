import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({ cookies: vi.fn(), headers: vi.fn() }));
process.env.RAZORPAY_KEY_SECRET = "test_secret";
process.env.RAZORPAY_WEBHOOK_SECRET = "whsec_test";

const { hashPassword, verifyPassword, DUMMY_HASH, safeEqual } = await import("./auth/crypto");
const rzp = await import("./payments/razorpay");
const { amountInWords } = await import("./invoice");
const { deliveryEstimate, trackingUrl } = await import("./shipping");
const { defaultSettings } = await import("@/shop/lib/settings-schema");
const { can } = await import("./auth/admin");

describe("password hashing", () => {
  it("hashes with scrypt and verifies", async () => {
    const h = await hashPassword("s3cret-pass");
    expect(h.startsWith("scrypt$16384$8$1$")).toBe(true);
    expect(await verifyPassword("s3cret-pass", h)).toBe(true);
    expect(await verifyPassword("wrong", h)).toBe(false);
    expect(await hashPassword("s3cret-pass")).not.toBe(h); // salted
  });
  it("dummy hash never matches and malformed hashes fail closed", async () => {
    expect(await verifyPassword("", DUMMY_HASH)).toBe(false);
    expect(await verifyPassword("x", "plain-text")).toBe(false);
    expect(safeEqual("abc", "abcd")).toBe(false);
  });
});

describe("Razorpay verification", () => {
  it("accepts only the correct checkout signature", () => {
    const sig = createHmac("sha256", "test_secret").update("order_1|pay_1").digest("hex");
    expect(rzp.verifyCheckoutSignature("order_1", "pay_1", sig)).toBe(true);
    expect(rzp.verifyCheckoutSignature("order_1", "pay_2", sig)).toBe(false);
    expect(rzp.verifyCheckoutSignature("order_1", "pay_1", "")).toBe(false);
  });
  it("verifies webhook bodies byte-for-byte", () => {
    const body = JSON.stringify({ event: "payment.captured" });
    const sig = createHmac("sha256", "whsec_test").update(body).digest("hex");
    expect(rzp.verifyWebhookSignature(body, sig)).toBe(true);
    expect(rzp.verifyWebhookSignature(body + " ", sig)).toBe(false);
    expect(rzp.verifyWebhookSignature(body, null)).toBe(false);
  });
});

describe("invoice", () => {
  it("writes amounts in the Indian numbering system", () => {
    expect(amountInWords(1299)).toBe("Rupees One Thousand Two Hundred Ninety Nine Only");
    expect(amountInWords(125000.5)).toBe("Rupees One Lakh Twenty Five Thousand and Fifty Paise Only");
  });
});

describe("shipping", () => {
  it("estimates business days, skipping Sundays", () => {
    const s = defaultSettings();
    const m = s.shipping.methods[0]; // 4–7 days + 1 processing
    const e = deliveryEstimate(m, s, { now: new Date("2026-11-27T10:00:00+05:30") }); // Friday
    expect(new Date(`${e.from}T12:00:00Z`).getUTCDay()).not.toBe(0);
    expect(e.to > e.from).toBe(true);
    const local = deliveryEstimate(m, s, { local: true, now: new Date("2026-11-27T10:00:00+05:30") });
    expect(local.to <= e.to).toBe(true);
  });
  it("builds courier tracking links", () => {
    expect(trackingUrl("Delhivery", "123")).toContain("delhivery.com");
    expect(trackingUrl("Unknown", "123")).toBeNull();
  });
});

describe("admin roles", () => {
  it("restricts permissions by role", () => {
    expect(can("owner", "team")).toBe(true);
    expect(can("manager", "settings")).toBe(false);
    expect(can("manager", "refunds")).toBe(true);
    expect(can("staff", "refunds")).toBe(false);
    expect(can("staff", "orders")).toBe(true);
  });
  it("lets only owners and managers create quote pay links", () => {
    expect(can("owner", "quotes")).toBe(true);
    expect(can("manager", "quotes")).toBe(true);
    expect(can("staff", "quotes")).toBe(false);
  });
  it("lets staff handle returns and the photo before dispatch, but not refund them (Phase 4)", () => {
    // Returns, printing photos: "orders". Refunding a return also needs "refunds".
    expect(can("staff", "orders")).toBe(true);
    expect(can("staff", "refunds")).toBe(false);
    expect(can("manager", "refunds")).toBe(true);
  });
  it("keeps reminder campaigns to owners and managers (Phase 4)", () => {
    expect(can("owner", "discounts")).toBe(true);
    expect(can("manager", "discounts")).toBe(true);
    expect(can("staff", "discounts")).toBe(false);
  });
  it("lets every role moderate reviews (photo rewards are sent on approval)", () => {
    for (const r of ["owner", "manager", "staff"] as const) expect(can(r, "reviews")).toBe(true);
  });
  it("limits Phase 5 marketing tools: campaigns (discounts), looks (content), points and referrals (customers)", () => {
    for (const p of ["discounts", "content", "customers"] as const) {
      expect(can("owner", p)).toBe(true);
      expect(can("manager", p)).toBe(true);
      expect(can("staff", p)).toBe(false);
    }
    // The loyalty and referral amounts are store settings: owner only.
    expect(can("manager", "settings")).toBe(false);
  });
  it("gives the production role the print farm only (no prices, orders or customers)", () => {
    for (const p of ["production", "filament"] as const) for (const r of ["owner", "manager", "staff", "production"] as const) expect(can(r, p)).toBe(true);
    for (const p of ["dashboard", "orders", "refunds", "customers", "products", "inventory", "discounts", "content", "reviews", "settings", "team", "quotes", "analytics", "templates"] as const) expect(can("production", p)).toBe(false);
    expect(can("manager", "analytics")).toBe(true);
    expect(can("manager", "templates")).toBe(true);
    expect(can("staff", "analytics")).toBe(false);
    expect(can("staff", "templates")).toBe(false);
  });
});
