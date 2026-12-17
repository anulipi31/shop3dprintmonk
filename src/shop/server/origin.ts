/**
 * CSRF same-origin check for the Shop's cookie-authenticated, mutating endpoints.
 * Pure (no server-only import) so it can be unit-tested.
 *
 * A request is accepted when the browser's Origin is one of the hosts the shop
 * legitimately runs on: the Host / X-Forwarded-Host the proxy reports, SHOP_HOST,
 * NEXT_PUBLIC_SHOP_URL, NEXT_PUBLIC_SITE_URL (www and bare) and ALLOWED_ORIGINS.
 * This keeps working on SHOP_HOST with an empty base path and behind proxies that
 * hand the app an internal host such as localhost:3000.
 */
const hostOf = (value: string | null | undefined): string | null => {
  if (!value) return null;
  try {
    return new URL(value.includes("://") ? value : `https://${value}`).host.toLowerCase();
  } catch {
    return null;
  }
};

export function allowedHosts(headers: Headers, env: Record<string, string | undefined> = process.env): Set<string> {
  const hosts = new Set<string>();
  const add = (h: string | null) => {
    if (!h) return;
    hosts.add(h);
    hosts.add(h.startsWith("www.") ? h.slice(4) : `www.${h}`);
  };
  add(hostOf(headers.get("host")));
  add(hostOf(headers.get("x-forwarded-host")?.split(",")[0]?.trim()));
  add(hostOf(env.SHOP_HOST));
  add(hostOf(env.NEXT_PUBLIC_SHOP_URL));
  add(hostOf(env.NEXT_PUBLIC_SITE_URL));
  for (const o of (env.ALLOWED_ORIGINS ?? "").split(",")) add(hostOf(o.trim()));
  return hosts;
}

export function sameOrigin(request: Request, env: Record<string, string | undefined> = process.env): boolean {
  const site = request.headers.get("sec-fetch-site");
  if (site === "cross-site") return false;
  const origin = request.headers.get("origin");
  if (origin) {
    const h = hostOf(origin);
    return h !== null && allowedHosts(request.headers, env).has(h);
  }
  // No Origin header: only same-origin / user-initiated navigations, or non-browser clients.
  return !site || site === "same-origin" || site === "none";
}
