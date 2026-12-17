import { describe, expect, it } from "vitest";
import { normaliseHost, resolveShopRoute } from "./routing";

const SHOP = "shop3dprintmonk.netlify.app";
const r = (path: string, host = SHOP, shopHost: string | undefined = SHOP) => resolveShopRoute(path, host, shopHost);

describe("shop host routing (src/proxy.ts)", () => {
  it("serves storefront paths from the /shop route tree on SHOP_HOST", () => {
    expect(r("/")).toEqual({ onShopHost: true, internal: "/shop", rewrite: true });
    expect(r("/products/abc").internal).toBe("/shop/products/abc");
    expect(r("/admin/login").internal).toBe("/shop/admin/login");
    expect(r("/api/checkout").internal).toBe("/shop/api/checkout");
    expect(r("/admin/api/orders").internal).toBe("/shop/admin/api/orders");
  });

  it("routes /api/cron to the SHOP cron but keeps the main-site upload cleanup reachable", () => {
    expect(r("/api/cron").internal).toBe("/shop/api/cron");
    expect(r("/api/cron/cleanup-uploads")).toEqual({ onShopHost: true, internal: "/api/cron/cleanup-uploads", rewrite: false });
  });

  it("keeps the other main-site operational routes reachable on SHOP_HOST", () => {
    expect(r("/api/health").rewrite).toBe(false);
    expect(r("/api/revalidate").rewrite).toBe(false);
  });

  it("does not expose unrelated main-site routes on SHOP_HOST", () => {
    expect(r("/api/quote").internal).toBe("/shop/api/quote");
    expect(r("/api/uploads").internal).toBe("/shop/api/uploads");
    expect(r("/api/healthcheck").internal).toBe("/shop/api/healthcheck"); // prefix match is segment-exact
    expect(r("/api/cron/cleanup-uploads-evil").internal).toBe("/shop/api/cron/cleanup-uploads-evil");
  });

  it("does not double-prefix paths that already start with /shop", () => {
    expect(r("/shop/products").rewrite).toBe(false);
  });

  it("leaves every other host untouched", () => {
    expect(r("/products", "www.3dprintmonk.com")).toEqual({ onShopHost: false, internal: "/products", rewrite: false });
    expect(r("/api/cron", "www.3dprintmonk.com").internal).toBe("/api/cron");
    expect(resolveShopRoute("/", SHOP, undefined).onShopHost).toBe(false); // SHOP_HOST not set
  });

  it("matches hosts case-insensitively and ignores ports / proxy lists", () => {
    expect(r("/cart", "SHOP3DPRINTMONK.netlify.app:443").internal).toBe("/shop/cart");
    expect(normaliseHost("Shop.3DPrintMonk.com:8080, proxy.local")).toBe("shop.3dprintmonk.com");
  });
});
