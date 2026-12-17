/**
 * Pure routing rules for the Shop subdomain (used by src/proxy.ts; unit-tested).
 *
 * On SHOP_HOST every path is served from the /shop route tree, e.g.
 *   shop.3dprintmonk.com/products  →  /shop/products
 *   shop.3dprintmonk.com/api/cron  →  /shop/api/cron   (the shop's 15-minute job)
 * except the main site's operational API routes below, which must stay reachable on
 * whichever deployment serves them (they are protected by their own secrets).
 */
export const MAIN_SITE_ROUTES_ON_SHOP_HOST = [
  "/api/cron/cleanup-uploads", // daily cleanup of abandoned quote uploads (CRON_SECRET)
  "/api/health", //               setup diagnostics (CRON_SECRET)
  "/api/revalidate", //           refresh cached materials/portfolio (REVALIDATE_SECRET)
] as const;

export const under = (path: string, prefix: string) => path === prefix || path.startsWith(`${prefix}/`);

/** Normalises a host header value: lower-case, no port. */
export function normaliseHost(value: string | null | undefined): string {
  return (value ?? "").split(",")[0].trim().split(":")[0].toLowerCase();
}

export type ShopRoute = {
  /** True when the request arrived on SHOP_HOST. */
  onShopHost: boolean;
  /** Path of the route that should handle the request. */
  internal: string;
  /** True when `internal` differs from the requested path (rewrite needed). */
  rewrite: boolean;
};

export function resolveShopRoute(pathname: string, host: string, shopHost: string | undefined): ShopRoute {
  const onShopHost = !!shopHost && normaliseHost(host) === normaliseHost(shopHost);
  if (!onShopHost) return { onShopHost, internal: pathname, rewrite: false };
  if (under(pathname, "/shop") || MAIN_SITE_ROUTES_ON_SHOP_HOST.some((p) => under(pathname, p))) {
    return { onShopHost, internal: pathname, rewrite: false };
  }
  const internal = `/shop${pathname === "/" ? "" : pathname}`;
  return { onShopHost, internal, rewrite: true };
}
