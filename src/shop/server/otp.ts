import "server-only";
import { randomInt } from "node:crypto";
import { cleanCode, maskIdentifier, nameFromEmail, OTP_MAX_ATTEMPTS, OTP_MAX_SENDS, OTP_RESEND_SECONDS, OTP_SEND_WINDOW_MS, OTP_TTL_MINUTES, parseIdentifier, type OtpIdentifier } from "@/shop/lib/otp";
import { hashIp } from "@/lib/rate-limit";
import { hashPassword, randomToken, sha256 } from "./auth/crypto";
import { startCustomerSession } from "./auth/customer";
import { mergeGuestIntoCustomer } from "./cart";
import { db, must, ShopError } from "./db";
import { shopRateLimit } from "./limits";
import { canMessage, sendMessage } from "./messaging";
import { sendLoginCode } from "./notifications";
import { getSettings } from "./settings";

/**
 * Sign in with a one-time code (email, or mobile when WhatsApp/SMS is set up).
 * Only a salted hash of each code is stored; the attempt counter and the single use are enforced
 * atomically in SQL (shop_login_code_check). Password sign-in is unchanged.
 */

const idHash = (id: OtpIdentifier) => sha256(`otp|${id.kind}|${id.value}`);
const codeHash = (salt: string, code: string) => sha256(`${salt}|${code}`);

async function assertEnabled() {
  const s = await getSettings();
  if (!s.storefront.otpLoginEnabled) throw new ShopError("Sign-in with a code isn't available.", 404, "otp_disabled");
}

/** Can codes go to mobiles right now? (Shown on the sign-in form.) */
export const otpPhoneAvailable = () => canMessage("otp");

export async function requestLoginCode(raw: string, ip: string) {
  await assertEnabled();
  const id = parseIdentifier(raw);
  if (!id) throw new ShopError("Enter your email address or 10-digit mobile number.", 422, "identifier", { identifier: "Enter a valid email or mobile number" });
  if (id.kind === "phone" && !otpPhoneAvailable()) throw new ShopError("Codes can only be sent by email right now. Please enter your email address.", 422, "identifier", { identifier: "Use your email address" });

  const h = idHash(id);
  await assertCanSend(h, ip);

  const result = { ok: true as const, channel: id.kind === "email" ? "email" : "phone", sentTo: maskIdentifier(id) };
  // Mobile codes only go to numbers that belong to an account (no account is created from a phone number).
  // The answer is the same either way, so the form doesn't reveal which numbers have accounts.
  if (id.kind === "phone") {
    const { data } = await db().from("shop_customers").select("id").eq("phone", id.value).eq("status", "active").limit(1);
    if (!data?.length) return result;
  }

  const code = await storeCode(h, id.kind, ip);
  if (id.kind === "email") {
    const r = await sendLoginCode(id.value, code, OTP_TTL_MINUTES);
    if (!r.ok) throw new ShopError("We couldn't send the email right now. Please try again or sign in with your password.", 503, "send_failed");
  } else {
    const r = await sendMessage(id.value, "otp", [code]);
    if (!r.ok) throw new ShopError("We couldn't send the code to your mobile right now. Please use your email instead.", 503, "send_failed");
  }
  return result;
}

/**
 * Creates a new 6-digit code for this identifier hash (only the newest one works) and returns it
 * for sending. Only a salted hash is stored. Shared by sign-in and sign-up codes.
 */
export async function storeCode(h: string, channel: "email" | "phone", ip: string): Promise<string> {
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const salt = randomToken(12);
  await db().from("shop_login_codes").update({ consumed_at: new Date().toISOString() }).eq("identifier_hash", h).is("consumed_at", null);
  must(
    await db().from("shop_login_codes").insert({
      identifier_hash: h,
      channel,
      salt,
      code_hash: codeHash(salt, code),
      expires_at: new Date(Date.now() + OTP_TTL_MINUTES * 60_000).toISOString(),
      ip_hash: hashIp(ip),
    }),
    "store code",
  );
  return code;
}

/** Send limits for one identifier: per-IP cap, 30 s cooldown, 3 codes per 15 minutes. */
export async function assertCanSend(h: string, ip: string) {
  if (!(await shopRateLimit("otp-send-ip", hashIp(ip), 6, 10 * 60_000)).ok) throw new ShopError("Too many codes requested. Please wait a few minutes.", 429);
  const { data: last } = await db().from("shop_login_codes").select("created_at").eq("identifier_hash", h).order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (last && Date.now() - new Date(last.created_at).getTime() < OTP_RESEND_SECONDS * 1000) throw new ShopError(`Please wait ${OTP_RESEND_SECONDS} seconds before asking for a new code.`, 429, "cooldown");
  if (!(await shopRateLimit("otp-send-id", h, OTP_MAX_SENDS, OTP_SEND_WINDOW_MS)).ok) throw new ShopError("Too many codes for this account. Please wait 15 minutes.", 429);
}

/**
 * Checks a code against the newest unused one for this identifier hash, using up an attempt;
 * on success the code is consumed (atomically in SQL). Throws a ShopError otherwise.
 */
export async function consumeCode(h: string, rawCode: string) {
  const code = cleanCode(rawCode);
  if (!code) throw new ShopError("Enter the 6-digit code.", 422, "code", { code: "Enter the 6-digit code" });
  if (!(await shopRateLimit("otp-verify-id", h, 10, OTP_SEND_WINDOW_MS)).ok) throw new ShopError("Too many attempts. Please wait 15 minutes and request a new code.", 429);
  const { data: row } = await db()
    .from("shop_login_codes")
    .select("id, salt")
    .eq("identifier_hash", h)
    .is("consumed_at", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!row) throw new ShopError("This code has expired or was already used. Please request a new one.", 400, "expired");
  const { data: verdict, error } = await db().rpc("shop_login_code_check", { p_id: row.id, p_code_hash: codeHash(row.salt, code), p_max_attempts: OTP_MAX_ATTEMPTS });
  if (error) throw new ShopError("Something went wrong. Please try again.", 500);
  if (verdict === "expired") throw new ShopError("This code has expired or was already used. Please request a new one.", 400, "expired");
  if (verdict === "locked") throw new ShopError("Too many wrong codes. Please request a new one.", 429, "locked");
  if (verdict !== "ok") throw new ShopError("That code isn't right. Please check it and try again.", 400, "wrong_code", { code: "Incorrect code" });
}

export async function verifyLoginCode(raw: string, rawCode: string) {
  await assertEnabled();
  const id = parseIdentifier(raw);
  if (!id) throw new ShopError("Enter your email address or mobile number.", 422, "identifier");
  await consumeCode(idHash(id), rawCode);

  const customerId = id.kind === "email" ? await customerForEmail(id.value) : await customerForPhone(id.value);
  await startCustomerSession(customerId);
  await mergeGuestIntoCustomer(customerId);
  return { ok: true as const };
}

/** Signs in the account with this email, creating it (email already proven) if it doesn't exist yet. */
async function customerForEmail(email: string): Promise<string> {
  const { data: existing } = await db().from("shop_customers").select("id, status, email_verified_at").eq("email", email).maybeSingle();
  if (existing) {
    if (existing.status !== "active") throw new ShopError("This account is not active. Please contact support.", 403, "inactive");
    if (!existing.email_verified_at) await db().from("shop_customers").update({ email_verified_at: new Date().toISOString() }).eq("id", existing.id);
    return existing.id;
  }
  const { data, error } = await db()
    .from("shop_customers")
    // No password yet (an unguessable one is stored); the customer can set one with "Forgot password".
    .insert({ email, full_name: nameFromEmail(email), password_hash: await hashPassword(randomToken(32)), email_verified_at: new Date().toISOString() })
    .select("id")
    .single();
  if (error?.code === "23505") return customerForEmail(email);
  return (must({ data, error }, "create account") as { id: string }).id;
}

async function customerForPhone(phone: string): Promise<string> {
  const { data } = await db().from("shop_customers").select("id").eq("phone", phone).eq("status", "active").order("last_login_at", { ascending: false, nullsFirst: false }).limit(1);
  if (!data?.length) throw new ShopError("No account uses this mobile number. Please sign in with your email.", 404, "no_account");
  return data[0].id;
}
