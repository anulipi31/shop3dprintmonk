import { describe, expect, it } from "vitest";
import { trustBadges } from "./support";
import { profileSchema, registerSchema } from "./validation";

describe("Sign-up", () => {
  const base = { fullName: "Asha Rao", email: "Asha@Example.com", password: "secret123" };
  it("needs a mobile number", () => {
    const r = registerSchema.safeParse(base);
    expect(r.success).toBe(false);
    expect(r.success ? [] : r.error.issues.map((i) => i.path.join("."))).toContain("phone");
  });
  it("rejects a mobile number that isn't a valid Indian mobile", () => {
    expect(registerSchema.safeParse({ ...base, phone: "12345" }).success).toBe(false);
  });
  it("accepts the form with a mobile, without a code (step 1) and with one (step 2)", () => {
    const step1 = registerSchema.safeParse({ ...base, phone: "98765 43210" });
    expect(step1.success && step1.data.code).toBeUndefined();
    expect(step1.success && step1.data.email).toBe("asha@example.com");
    const step2 = registerSchema.safeParse({ ...base, phone: "9876543210", code: "123456" });
    expect(step2.success && step2.data.code).toBe("123456");
  });
  it("profile changes keep a mobile number", () => {
    expect(profileSchema.safeParse({ fullName: "Asha" }).success).toBe(false);
    expect(profileSchema.safeParse({ fullName: "Asha", phone: "9876543210" }).success).toBe(true);
  });
});

describe("Trust badges without online payment", () => {
  const s = { trustBadgesEnabled: true, badgeMadeIn: "Made in Delhi", badgeSecure: "Secure payment: UPI, cards, net banking", badgeReturns: "Easy returns", badgeInvoice: "GST invoice" };
  it("drop the secure-payment badge when online payment is off", () => {
    expect(trustBadges(s, { onlinePay: false }).map((b) => b.key)).toEqual(["made", "returns", "invoice"]);
  });
  it("keep it when online payment is on (and by default)", () => {
    expect(trustBadges(s, { onlinePay: true }).map((b) => b.key)).toContain("secure");
    expect(trustBadges(s).map((b) => b.key)).toContain("secure");
  });
});
