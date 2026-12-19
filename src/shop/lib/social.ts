/**
 * Sign in with Google, Facebook or Microsoft (OAuth 2.0 authorization code flow, PKCE where the
 * provider supports it). Pure helpers — URLs and profile parsing — so they can be unit-tested; the
 * server part (keys, cookies, accounts) is src/shop/server/social.ts.
 */

export const SOCIAL_PROVIDERS = ["google", "facebook", "microsoft"] as const;
export type SocialProvider = (typeof SOCIAL_PROVIDERS)[number];
export const isSocialProvider = (p: string): p is SocialProvider => (SOCIAL_PROVIDERS as readonly string[]).includes(p);

export const SOCIAL_LABELS: Record<SocialProvider, string> = { google: "Google", facebook: "Facebook", microsoft: "Microsoft" };

/** Microsoft personal accounts (outlook.com, hotmail.com, live.com …) all sign in through this tenant. */
export const MS_CONSUMER_TENANT = "9188040d-6c67-4c5b-b112-36a304b66dad";

export type Endpoints = { authorize: string; token: string; userinfo: string | null };

/** Provider endpoints. `testBase` (testing only) points all three at a mock server. */
export function endpointsFor(p: SocialProvider, opts: { msTenant?: string; testBase?: string } = {}): Endpoints {
  if (opts.testBase) {
    const b = opts.testBase.replace(/\/$/, "");
    return { authorize: `${b}/${p}/authorize`, token: `${b}/${p}/token`, userinfo: p === "microsoft" ? null : `${b}/${p}/userinfo` };
  }
  if (p === "google") return { authorize: "https://accounts.google.com/o/oauth2/v2/auth", token: "https://oauth2.googleapis.com/token", userinfo: "https://openidconnect.googleapis.com/v1/userinfo" };
  if (p === "facebook") return { authorize: "https://www.facebook.com/v21.0/dialog/oauth", token: "https://graph.facebook.com/v21.0/oauth/access_token", userinfo: "https://graph.facebook.com/v21.0/me" };
  const t = encodeURIComponent(opts.msTenant || "consumers");
  return { authorize: `https://login.microsoftonline.com/${t}/oauth2/v2.0/authorize`, token: `https://login.microsoftonline.com/${t}/oauth2/v2.0/token`, userinfo: null };
}

/** Facebook's Login dialog doesn't take PKCE for web apps; the app secret and `state` protect it instead. */
export const usesPkce = (p: SocialProvider) => p !== "facebook";

export function authorizeUrl(p: SocialProvider, e: Endpoints, a: { clientId: string; redirectUri: string; state: string; challenge: string | null; nonce: string }): string {
  const q = new URLSearchParams({ client_id: a.clientId, redirect_uri: a.redirectUri, response_type: "code", state: a.state });
  if (p === "facebook") q.set("scope", "email,public_profile");
  else {
    q.set("scope", "openid email profile");
    q.set("nonce", a.nonce);
    q.set("prompt", "select_account");
  }
  if (a.challenge) {
    q.set("code_challenge", a.challenge);
    q.set("code_challenge_method", "S256");
  }
  return `${e.authorize}?${q.toString()}`;
}

/** The claims of a JWT, without checking its signature — only for tokens received directly from the provider's token endpoint over TLS (OpenID Connect Core 3.1.3.7). */
export function jwtClaims(token: unknown): Record<string, unknown> | null {
  if (typeof token !== "string") return null;
  const part = token.split(".")[1];
  if (!part) return null;
  try {
    const json = Buffer.from(part.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
    const v = JSON.parse(json);
    return v && typeof v === "object" ? v : null;
  } catch {
    return null;
  }
}

export type SocialProfile = { subject: string; email: string | null; emailVerified: boolean; name: string | null };

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const cleanEmail = (v: unknown) => {
  const e = str(v)?.toLowerCase() ?? null;
  return e && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && e.length <= 200 ? e : null;
};

/** Google: OpenID userinfo. The email counts only when Google says it's verified. */
export function googleProfile(u: Record<string, unknown>): SocialProfile | null {
  const subject = str(u.sub);
  if (!subject) return null;
  return { subject, email: cleanEmail(u.email), emailVerified: u.email_verified === true || u.email_verified === "true", name: str(u.name) };
}

/** Facebook: Graph /me. Facebook only returns an email the person has confirmed with Facebook. */
export function facebookProfile(u: Record<string, unknown>): SocialProfile | null {
  const subject = str(u.id);
  if (!subject) return null;
  const email = cleanEmail(u.email);
  return { subject, email, emailVerified: !!email, name: str(u.name) };
}

/**
 * Microsoft: the ID token. An email is trusted only for personal Microsoft accounts (consumer tenant)
 * or when Microsoft marks the domain as verified (xms_edov), because work tenants can set any email.
 */
export function microsoftProfile(c: Record<string, unknown>, expectedNonce: string): SocialProfile | null {
  const subject = str(c.sub);
  if (!subject || c.nonce !== expectedNonce) return null;
  const email = cleanEmail(c.email);
  const trusted = c.tid === MS_CONSUMER_TENANT || c.xms_edov === true || c.xms_edov === 1 || c.xms_edov === "1";
  return { subject, email, emailVerified: !!email && trusted, name: str(c.name) };
}

/** Messages for ?social_error= on the sign-in page. */
export const SOCIAL_ERRORS: Record<string, string> = {
  cancelled: "Sign-in was cancelled. You can try again or use your email.",
  expired: "That sign-in took too long or was started in another tab. Please try again.",
  no_email: "We couldn't get a confirmed email address from that account. Please allow email access, or sign in with your email.",
  inactive: "This account is not active. Please contact support.",
  unavailable: "That sign-in option isn't available right now. Please use your email.",
  failed: "We couldn't sign you in with that account. Please try again or use your email.",
};
