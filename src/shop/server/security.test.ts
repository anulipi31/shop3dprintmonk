import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sameOrigin } from "./origin";

// ── CSRF same-origin check ──────────────────────────────────────────────────
const req = (headers: Record<string, string>) => new Request("http://localhost:3000/api/cart", { method: "POST", headers });
const ENV = { SHOP_HOST: "shop3dprintmonk.netlify.app", NEXT_PUBLIC_SHOP_URL: "https://shop3dprintmonk.netlify.app", NEXT_PUBLIC_SITE_URL: "https://www.3dprintmonk.com" };

describe("shop CSRF same-origin check", () => {
  it("accepts the shop host with an empty base path, even when the proxy reports an internal host", () => {
    expect(sameOrigin(req({ origin: "https://shop3dprintmonk.netlify.app", host: "localhost:3000" }), ENV)).toBe(true);
    expect(sameOrigin(req({ origin: "https://shop3dprintmonk.netlify.app", host: "x", "x-forwarded-host": "shop3dprintmonk.netlify.app" }), {})).toBe(true);
  });
  it("accepts the main site (shop under /shop) on www and bare domain", () => {
    expect(sameOrigin(req({ origin: "https://www.3dprintmonk.com", host: "localhost:3000" }), ENV)).toBe(true);
    expect(sameOrigin(req({ origin: "https://3dprintmonk.com", host: "localhost:3000" }), ENV)).toBe(true);
  });
  it("rejects other origins and cross-site fetch metadata", () => {
    expect(sameOrigin(req({ origin: "https://evil.example", host: "shop3dprintmonk.netlify.app" }), ENV)).toBe(false);
    expect(sameOrigin(req({ origin: "null", host: "shop3dprintmonk.netlify.app" }), ENV)).toBe(false);
    expect(sameOrigin(req({ "sec-fetch-site": "cross-site", host: "shop3dprintmonk.netlify.app" }), ENV)).toBe(false);
    expect(sameOrigin(req({ origin: "https://shop3dprintmonk.netlify.app", "sec-fetch-site": "cross-site" }), ENV)).toBe(false);
  });
  it("allows same-origin requests without an Origin header", () => {
    expect(sameOrigin(req({ "sec-fetch-site": "same-origin" }), ENV)).toBe(true);
  });
});

// ── Every mutating shop route is CSRF-protected ────────────────────────────
const ROOT = path.resolve(import.meta.dirname, "../../app");
const SIGNED_EXEMPT = new Set([
  // Server-to-server, authenticated by HMAC / bearer secrets instead of browser cookies.
  "shop/api/payments/razorpay/webhook/route.ts",
  "shop/api/shipping/delhivery/webhook/route.ts",
  "shop/api/messaging/whatsapp/route.ts",
]);
function routeFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    return statSync(p).isDirectory() ? routeFiles(p) : n === "route.ts" ? [p] : [];
  });
}

describe("CSRF coverage of src/app/shop/api/** and src/app/shop/admin/api/**", () => {
  const files = [...routeFiles(path.join(ROOT, "shop/api")), ...routeFiles(path.join(ROOT, "shop/admin/api"))];
  it("finds the shop API routes", () => expect(files.length).toBeGreaterThan(20));
  for (const file of files) {
    const rel = path.relative(ROOT, file).split(path.sep).join("/");
    const src = readFileSync(file, "utf8");
    const mutating = [...src.matchAll(/export\s+(?:const|async function|function)\s+(POST|PUT|PATCH|DELETE)\b/g)].map((m) => m[1]);
    if (!mutating.length) continue;
    it(`${rel} (${mutating.join(", ")})`, () => {
      if (SIGNED_EXEMPT.has(rel)) {
        expect(src).toMatch(/verify\w*Signature|authorised\(|secretMatches|safeEqual/);
        return;
      }
      expect(src).not.toMatch(/csrf:\s*false/);
      for (const m of mutating) {
        const wrapped = new RegExp(`export\\s+const\\s+${m}\\s*=\\s*route\\(`).test(src);
        const manual = /\bsameOrigin\(/.test(src);
        expect(wrapped || manual, `${m} must use route() or call sameOrigin()`).toBe(true);
      }
    });
  }
});

// ── Razorpay webhook rejects bad signatures before touching the database ────
const dbCalls = vi.fn();
vi.mock("@/shop/server/db", () => ({
  db: () => {
    dbCalls();
    const chain = { insert: async () => ({ error: null }), select: () => chain, eq: () => chain, maybeSingle: async () => ({ data: null }), update: () => chain, delete: () => chain };
    return { from: () => chain };
  },
  ShopError: class extends Error {},
  shopConfigured: () => true,
  must: (r: { data: unknown }) => r.data,
}));
vi.mock("@/shop/server/orders", () => ({ finalizePaidOrder: vi.fn(), recordPaymentFailure: vi.fn() }));

describe("Razorpay webhook", () => {
  const SECRET = "whsec_test_123";
  const body = JSON.stringify({ event: "payment.captured", payload: { payment: { entity: { id: "pay_1", order_id: "order_1", status: "captured", amount: 100, method: "upi" } } } });
  const post = (sig?: string) =>
    new Request("http://x/api/payments/razorpay/webhook", { method: "POST", body, headers: sig === undefined ? {} : { "x-razorpay-signature": sig } });
  let POST: (r: Request) => Promise<Response>;

  beforeEach(async () => {
    vi.resetModules();
    vi.stubEnv("RAZORPAY_WEBHOOK_SECRET", SECRET);
    dbCalls.mockClear();
    ({ POST } = await import("@/app/shop/api/payments/razorpay/webhook/route"));
  });
  afterEach(() => vi.unstubAllEnvs());

  it("rejects a missing signature without touching the database", async () => {
    expect((await POST(post())).status).toBe(400);
    expect(dbCalls).not.toHaveBeenCalled();
  });
  it("rejects an invalid signature without touching the database", async () => {
    expect((await POST(post("deadbeef"))).status).toBe(400);
    expect((await POST(post(createHmac("sha256", "wrong-secret").update(body).digest("hex")))).status).toBe(400);
    expect(dbCalls).not.toHaveBeenCalled();
  });
  it("accepts a correctly signed event", async () => {
    const res = await POST(post(createHmac("sha256", SECRET).update(body).digest("hex")));
    expect(res.status).toBe(200);
    expect(dbCalls).toHaveBeenCalled();
  });
  it("rejects everything when no webhook secret is configured", async () => {
    vi.resetModules();
    vi.stubEnv("RAZORPAY_WEBHOOK_SECRET", "");
    ({ POST } = await import("@/app/shop/api/payments/razorpay/webhook/route"));
    expect((await POST(post(createHmac("sha256", "").update(body).digest("hex")))).status).toBe(400);
    expect(dbCalls).not.toHaveBeenCalled();
  });
});
