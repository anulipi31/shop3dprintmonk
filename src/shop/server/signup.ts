import "server-only";
import { OTP_TTL_MINUTES } from "@/shop/lib/otp";
import { sha256 } from "./auth/crypto";
import { findCustomerByEmail } from "./auth/customer";
import { ShopError } from "./db";
import { sendSignupCode } from "./notifications";
import { assertCanSend, consumeCode, storeCode } from "./otp";

/**
 * Email confirmation for new accounts: a 6-digit code is emailed first, and the account is only
 * created once the code is right (so every account created on the sign-up page has a verified email).
 * Uses the same hashed, rate-limited, single-use codes as one-time sign-in, kept apart from them by
 * a different identifier hash (a sign-up code can't sign anyone in, and the other way round).
 */
const signupHash = (email: string) => sha256(`signup|email|${email}`);

const alreadyRegistered = () =>
  new ShopError("An account with this email already exists. Sign in or reset your password.", 409, "exists", { email: "Already registered" });

export async function requestSignupCode(email: string, ip: string) {
  if (await findCustomerByEmail(email)) throw alreadyRegistered();
  const h = signupHash(email);
  await assertCanSend(h, ip);
  const code = await storeCode(h, "email", ip);
  const r = await sendSignupCode(email, code, OTP_TTL_MINUTES);
  if (!r.ok) throw new ShopError("We couldn't send the email right now. Please try again in a minute.", 503, "send_failed");
}

/** Throws unless `code` is the newest unused sign-up code for this email (it is then used up). */
export async function checkSignupCode(email: string, code: string) {
  if (await findCustomerByEmail(email)) throw alreadyRegistered();
  await consumeCode(signupHash(email), code);
}
