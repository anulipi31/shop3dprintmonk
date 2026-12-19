import { registerCustomer, startCustomerSession } from "@/shop/server/auth/customer";
import { mergeGuestIntoCustomer } from "@/shop/server/cart";
import { body, json, route } from "@/shop/server/http";
import { checkSignupCode, requestSignupCode } from "@/shop/server/signup";
import { maskIdentifier } from "@/shop/lib/otp";
import { registerSchema } from "@/shop/lib/validation";

/**
 * Two steps: without `code`, the form is checked and a 6-digit code is emailed; with the code,
 * the account is created with a verified email (and a mobile number) and signed in.
 */
export const POST = route(
  async (req, { ip }) => {
    const input = registerSchema.parse(await body(req));
    if (input.website) return json({ ok: true }, 201);
    if (!input.code) {
      await requestSignupCode(input.email, ip);
      return json({ ok: true, codeSent: true, sentTo: maskIdentifier({ kind: "email", value: input.email }) });
    }
    await checkSignupCode(input.email, input.code);
    const { customer } = await registerCustomer(input, { emailVerified: true });
    await startCustomerSession(customer.id);
    await mergeGuestIntoCustomer(customer.id);
    return json({ ok: true }, 201);
  },
  { rate: ["register", 20, 60 * 60_000] },
);
