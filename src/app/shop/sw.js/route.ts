import { shopHref } from "@/shop/config";

/**
 * Phase 8 service worker. Deliberately small:
 * - page navigations go to the network; only when that fails is the cached offline page shown
 *   (nothing else is cached, so prices, stock and carts are never stale);
 * - push messages show a notification; tapping it opens the order page (same site only).
 */
export function GET() {
  const offline = shopHref("/offline");
  const js = `const CACHE = "pm-shop-v1";
const OFFLINE = ${JSON.stringify(offline)};
self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll([OFFLINE, "/shop-icons/icon-192.png", "/shop-icons/badge-96.png"])).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  if (e.request.mode !== "navigate" || e.request.method !== "GET") return;
  e.respondWith(fetch(e.request).catch(() => caches.match(OFFLINE)));
});
self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { d = {}; }
  const title = String(d.title || "Order update").slice(0, 80);
  e.waitUntil(self.registration.showNotification(title, {
    body: String(d.body || "").slice(0, 200),
    icon: "/shop-icons/icon-192.png",
    badge: "/shop-icons/badge-96.png",
    tag: String(d.tag || "order"),
    data: { url: typeof d.url === "string" ? d.url : null },
  }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  let url = null;
  try { const u = new URL(e.notification.data && e.notification.data.url, self.location.origin); if (u.origin === self.location.origin) url = u.href; } catch (err) {}
  e.waitUntil(self.clients.openWindow(url || self.registration.scope));
});
`;
  return new Response(js, { headers: { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-cache", "Service-Worker-Allowed": shopHref("/") } });
}
