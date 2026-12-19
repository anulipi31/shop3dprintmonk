import "server-only";
import { createHash, createHmac } from "node:crypto";
import { cookies } from "next/headers";
import { shopUrl } from "@/shop/config";
import { nameFromEmail } from "@/shop/lib/otp";
import { safeNext } from "@/shop/lib/redirect";
import {
  authorizeUrl, endpointsFor, facebookProfile, googleProfile, jwtClaims, microsoftProfile, usesPkce,
  type SocialProfile, type SocialProvider,
} from "@/shop/lib/social";
import { hashPassword, randomToken, safeEqual } from "./auth/crypto";
import { startCustomerSession } from "./auth/customer";
import { mergeGuestIntoCustomer } from "./cart";
import { db, must, ShopError } from "./db";
import { shopEnv } from "./env";
import { getSettings } from "./settings";

/**
 * Server side of social sign-in. Keys come only from environment variables; a provider without
 * its keys is switched off (and shows "not configured" in Integrations). See docs/SHOP.md §3.19.
 */
const OAUTH_COOKIE = "pm_shop_oauth";
const COOKIE_MINUTES = 10;

const keys = (p: SocialProvider) => shopEnv.social[p];
export const socialConfigured = (p: SocialProvider) => Boolean(keys(p).clientId && keys(p).clientSecret);

/** Providers to show on the sign-in and sign-up pages. */
export async function enabledSocialProviders(): Promise<SocialProvider[]> {
  if (!(await getSettings()).storefront.socialLoginEnabled) return [];
  return (["google", "facebook", "microsoft"] as const).filter(socialConfigured);
}

const endpoints = (p: SocialProvider) => endpointsFor(p, { msTenant: shopEnv.social.microsoft.tenant, testBase: shopEnv.social.testBase || undefined });
const redirectUri = (p: SocialProvider) => shopUrl(`/api/auth/${p}/callback`);
const b64url = (b: Buffer) => b.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

type Pending = { p: SocialProvider; s: string; v: string; n: string; next: string };

/** Step 1: remember state / PKCE verifier / nonce in a short-lived cookie and send the shopper to the provider. */
export async function startSocialLogin(p: SocialProvider, next: string | null): Promise<string> {
  if (!(await enabledSocialProviders()).includes(p)) throw new ShopError("unavailable", 404, "unavailable");
  const pending: Pending = { p, s: randomToken(24), v: randomToken(48), n: randomToken(16), next: next ?? "/account" };
  (await cookies()).set(OAUTH_COOKIE, Buffer.from(JSON.stringify(pending)).toString("base64url"), {
    httpOnly: true, secure: shopEnv.isProd, sameSite: "lax", path: "/", maxAge: COOKIE_MINUTES * 60, domain: shopEnv.cookieDomain,
  });
  const challenge = usesPkce(p) ? b64url(createHash("sha256").update(pending.v).digest()) : null;
  return authorizeUrl(p, endpoints(p), { clientId: keys(p).clientId, redirectUri: redirectUri(p), state: pending.s, challenge, nonce: pending.n });
}

async function takePending(): Promise<Pending | null> {
  const store = await cookies();
  const raw = store.get(OAUTH_COOKIE)?.value;
  store.set(OAUTH_COOKIE, "", { httpOnly: true, secure: shopEnv.isProd, sameSite: "lax", path: "/", maxAge: 0, domain: shopEnv.cookieDomain });
  if (!raw || raw.length > 2000) return null;
  try {
    const v = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
    return v && typeof v.s === "string" && typeof v.v === "string" && typeof v.n === "string" && typeof v.p === "string" ? v : null;
  } catch {
    return null;
  }
}

async function postForm(url: string, form: Record<string, string>) {
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" }, body: new URLSearchParams(form), signal: AbortSignal.timeout(10_000) });
  const j = (await r.json().catch(() => null)) as Record<string, unknown> | null;
  if (!r.ok || !j) throw new Error(`token endpoint ${r.status}`);
  return j;
}

async function getJson(url: string, token?: string) {
  const r = await fetch(url, { headers: { Accept: "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, signal: AbortSignal.timeout(10_000) });
  const j = (await r.json().catch(() => null)) as Record<string, unknown> | null;
  if (!r.ok || !j) throw new Error(`profile endpoint ${r.status}`);
  return j;
}

/** Exchanges the code and reads who the person is, according to the provider. */
async function fetchProfile(p: SocialProvider, code: string, pending: Pending): Promise<SocialProfile | null> {
  const e = endpoints(p);
  const k = keys(p);
  const form: Record<string, string> = { grant_type: "authorization_code", code, redirect_uri: redirectUri(p), client_id: k.clientId, client_secret: k.clientSecret };
  if (usesPkce(p)) form.code_verifier = pending.v;
  const tok = await postForm(e.token, form);
  const access = typeof tok.access_token === "string" ? tok.access_token : null;
  if (p === "microsoft") {
    const claims = jwtClaims(tok.id_token);
    return claims ? microsoftProfile(claims, pending.n) : null;
  }
  if (!access || !e.userinfo) return null;
  if (p === "google") return googleProfile(await getJson(e.userinfo, access));
  // Facebook: appsecret_proof proves the call comes from this app's server.
  const proof = createHmac("sha256", k.clientSecret).update(access).digest("hex");
  const u = await getJson(`${e.userinfo}?fields=id,name,email&access_token=${encodeURIComponent(access)}&appsecret_proof=${proof}`);
  return facebookProfile(u);
}

type Customer = { id: string; status: string; email_verified_at: string | null };

/**
 * Finds the account for this social identity:
 * 1. an identity already linked → that account;
 * 2. otherwise an account with the same (provider-verified) email → link it. If that account's email
 *    was never verified, its password is replaced and its sessions ended, so whoever created it with
 *    someone else's email can't keep using it;
 * 3. otherwise a new account (email verified, no password yet; "Forgot password" sets one).
 */
async function accountFor(p: SocialProvider, prof: SocialProfile): Promise<string> {
  const { data: linked } = await db().from("shop_customer_identities").select("customer_id, customer:shop_customers (id, status, email_verified_at)").eq("provider", p).eq("subject", prof.subject).maybeSingle();
  const lc = (linked as unknown as { customer: Customer | null } | null)?.customer;
  if (lc) {
    if (lc.status !== "active") throw new ShopError("inactive", 403, "inactive");
    await db().from("shop_customer_identities").update({ last_login_at: new Date().toISOString() }).eq("provider", p).eq("subject", prof.subject);
    return lc.id;
  }
  if (!prof.email || !prof.emailVerified) throw new ShopError("no_email", 400, "no_email");
  const now = new Date().toISOString();
  const { data: existing } = await db().from("shop_customers").select("id, status, email_verified_at").eq("email", prof.email).maybeSingle();
  let customerId: string;
  if (existing) {
    const c = existing as Customer;
    if (c.status !== "active") throw new ShopError("inactive", 403, "inactive");
    if (!c.email_verified_at) {
      await db().from("shop_customers").update({ email_verified_at: now, password_hash: await hashPassword(randomToken(32)), failed_logins: 0, locked_until: null }).eq("id", c.id);
      await db().from("shop_customer_sessions").delete().eq("customer_id", c.id);
    }
    customerId = c.id;
  } else {
    const { data, error } = await db()
      .from("shop_customers")
      .insert({ email: prof.email, full_name: (prof.name ?? nameFromEmail(prof.email)).slice(0, 120), password_hash: await hashPassword(randomToken(32)), email_verified_at: now })
      .select("id")
      .single();
    if (error?.code === "23505") return accountFor(p, prof); // created at the same moment by another tab
    customerId = (must({ data, error }, "create account") as { id: string }).id;
  }
  const { error: linkErr } = await db().from("shop_customer_identities").insert({ customer_id: customerId, provider: p, subject: prof.subject, email: prof.email, last_login_at: now });
  if (linkErr && linkErr.code !== "23505") throw new Error(linkErr.message);
  return customerId;
}

/** Step 2: the provider sent the shopper back. Returns where to send them next. */
export async function finishSocialLogin(p: SocialProvider, params: URLSearchParams): Promise<string> {
  const pending = await takePending();
  if (params.get("error")) throw new ShopError("cancelled", 400, "cancelled");
  const state = params.get("state") ?? "";
  const code = params.get("code") ?? "";
  if (!pending || pending.p !== p || !state || !safeEqual(state, pending.s) || !code || code.length > 2000) throw new ShopError("expired", 400, "expired");
  if (!socialConfigured(p)) throw new ShopError("unavailable", 404, "unavailable");
  let prof: SocialProfile | null;
  try {
    prof = await fetchProfile(p, code, pending);
  } catch (e) {
    console.error(`[shop] ${p} sign-in failed:`, e instanceof Error ? e.message : e);
    throw new ShopError("failed", 502, "failed");
  }
  if (!prof) throw new ShopError("failed", 400, "failed");
  const customerId = await accountFor(p, prof);
  await startCustomerSession(customerId); // also adds earlier guest orders with this (verified) email
  await mergeGuestIntoCustomer(customerId);
  return safeNext(pending.next);
}
