import { describe, expect, it } from "vitest";
import { SETTINGS_SECTIONS } from "./settings-fields";
import { settingsSchemas } from "./settings-schema";
import { checkoutSchema } from "./validation";

describe("Require an account to check out", () => {
  it("is off by default, so guest checkout keeps working", () => {
    expect(settingsSchemas.storefront.parse({}).requireAccount).toBe(false);
  });
  it("is a yes/no field in Store settings → Storefront features", () => {
    const field = SETTINGS_SECTIONS.find((s) => s.section === "storefront")?.fields.find((f) => f.key === "requireAccount");
    expect(field?.type).toBe("bool");
  });
  it("still needs a real password when the account is created at checkout", () => {
    const base = {
      idempotencyKey: "6f1c2a43-8d2e-4a59-9b7e-1f0e1d2c3b4a",
      contact: { email: "A@Example.com", phone: "9876543210", fullName: "Asha" },
      shippingAddress: { fullName: "Asha", phone: "9876543210", line1: "12 MG Road", city: "Pune", state: "Maharashtra", pincode: "411001" },
      shippingMethod: "standard", paymentMethod: "cod", acceptTerms: true,
    };
    expect(checkoutSchema.safeParse({ ...base, createAccount: true, password: "short" }).success).toBe(false);
    const ok = checkoutSchema.safeParse({ ...base, createAccount: true, password: "long enough" });
    expect(ok.success).toBe(true);
    // Emails are stored lower-case, which is what links guest orders to the account later.
    expect(ok.success && ok.data.contact.email).toBe("a@example.com");
  });
});
