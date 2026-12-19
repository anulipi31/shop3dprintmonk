import { describe, expect, it } from "vitest";
import { authorizeUrl, endpointsFor, facebookProfile, googleProfile, isSocialProvider, jwtClaims, microsoftProfile, MS_CONSUMER_TENANT, usesPkce } from "./social";

const jwt = (claims: object) => `x.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.sig`;

describe("social sign-in URLs", () => {
  it("knows only the three providers", () => {
    expect(["google", "facebook", "microsoft"].every(isSocialProvider)).toBe(true);
    expect(isSocialProvider("apple")).toBe(false);
    expect(isSocialProvider("__proto__")).toBe(false);
  });
  it("uses each provider's real endpoints, Microsoft personal accounts by default", () => {
    expect(endpointsFor("google").authorize).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(endpointsFor("facebook").token).toMatch(/^https:\/\/graph\.facebook\.com\//);
    expect(endpointsFor("microsoft").token).toBe("https://login.microsoftonline.com/consumers/oauth2/v2.0/token");
    expect(endpointsFor("microsoft", { msTenant: "common" }).authorize).toContain("/common/");
  });
  it("can point at a mock server for tests", () => {
    expect(endpointsFor("google", { testBase: "https://127.0.0.1:9/" })).toEqual({ authorize: "https://127.0.0.1:9/google/authorize", token: "https://127.0.0.1:9/google/token", userinfo: "https://127.0.0.1:9/google/userinfo" });
  });
  it("builds the authorize URL with state, PKCE and nonce (OpenID providers)", () => {
    const u = new URL(authorizeUrl("google", endpointsFor("google"), { clientId: "cid", redirectUri: "https://shop.example/api/auth/google/callback", state: "st", challenge: "ch", nonce: "no" }));
    expect(Object.fromEntries(u.searchParams)).toMatchObject({ client_id: "cid", response_type: "code", state: "st", scope: "openid email profile", code_challenge: "ch", code_challenge_method: "S256", nonce: "no" });
  });
  it("asks Facebook for the email, without PKCE", () => {
    expect(usesPkce("facebook")).toBe(false);
    const u = new URL(authorizeUrl("facebook", endpointsFor("facebook"), { clientId: "app", redirectUri: "https://s/cb", state: "st", challenge: null, nonce: "n" }));
    expect(u.searchParams.get("scope")).toBe("email,public_profile");
    expect(u.searchParams.has("code_challenge")).toBe(false);
  });
});

describe("social profiles", () => {
  it("Google: email counts only when verified", () => {
    expect(googleProfile({ sub: "1", email: "A@Gmail.com", email_verified: true, name: "Asha" })).toEqual({ subject: "1", email: "a@gmail.com", emailVerified: true, name: "Asha" });
    expect(googleProfile({ sub: "1", email: "a@gmail.com", email_verified: false })?.emailVerified).toBe(false);
    expect(googleProfile({ email: "a@gmail.com" })).toBeNull();
  });
  it("Facebook: an email is confirmed by Facebook; none means none", () => {
    expect(facebookProfile({ id: "9", email: "x@y.com", name: "X" })?.emailVerified).toBe(true);
    expect(facebookProfile({ id: "9", name: "X" })).toEqual({ subject: "9", email: null, emailVerified: false, name: "X" });
    expect(facebookProfile({ id: "9", email: "not-an-email" })?.email).toBeNull();
  });
  it("Microsoft: trusts emails of personal accounts or verified domains, checks the nonce", () => {
    expect(microsoftProfile({ sub: "s", email: "a@outlook.com", tid: MS_CONSUMER_TENANT, nonce: "n" }, "n")?.emailVerified).toBe(true);
    expect(microsoftProfile({ sub: "s", email: "ceo@bank.com", tid: "some-work-tenant", nonce: "n" }, "n")?.emailVerified).toBe(false);
    expect(microsoftProfile({ sub: "s", email: "a@corp.com", tid: "t", xms_edov: true, nonce: "n" }, "n")?.emailVerified).toBe(true);
    expect(microsoftProfile({ sub: "s", email: "a@outlook.com", tid: MS_CONSUMER_TENANT, nonce: "other" }, "n")).toBeNull();
  });
  it("reads JWT claims and rejects junk", () => {
    expect(jwtClaims(jwt({ sub: "s", nonce: "n" }))).toEqual({ sub: "s", nonce: "n" });
    expect(jwtClaims("nope")).toBeNull();
    expect(jwtClaims(undefined)).toBeNull();
    expect(jwtClaims("a.!!!.c")).toBeNull();
  });
});
