import type { OrderUpdateKind } from "./after-sales";

/** Phase 8: push notification text and the web app manifest (pure, testable). */

export function pushMessage(kind: OrderUpdateKind, orderNumber: string, extra: { courier?: string | null } = {}): { title: string; body: string } {
  const n = orderNumber;
  switch (kind) {
    case "order_confirmed": return { title: "Order confirmed", body: `We've got order ${n} and our print farm is on it.` };
    case "order_printing": return { title: "Now printing", body: `Order ${n} is on the printer.` };
    case "order_photo": return { title: "Your item is ready", body: `See the photo of order ${n} before we pack it.` };
    case "order_shipped": return { title: "Shipped", body: `Order ${n} is on its way${extra.courier ? ` with ${extra.courier.slice(0, 40)}` : ""}.` };
    case "order_out_for_delivery": return { title: "Out for delivery", body: `Order ${n} should reach you today.` };
    case "order_delivered": return { title: "Delivered", body: `Order ${n} has been delivered. We hope you love it!` };
  }
}

/** A push subscription as the browser gives it (PushSubscription.toJSON()). */
export function validSubscription(s: unknown): { endpoint: string; p256dh: string; auth: string } | null {
  const v = s as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } } | null;
  const endpoint = typeof v?.endpoint === "string" ? v.endpoint : "";
  const p256dh = typeof v?.keys?.p256dh === "string" ? v.keys.p256dh : "";
  const auth = typeof v?.keys?.auth === "string" ? v.keys.auth : "";
  if (!/^https:\/\/[^\s]+$/.test(endpoint) || endpoint.length > 1000) return null;
  if (!/^[A-Za-z0-9_-]{20,200}={0,2}$/.test(p256dh) || !/^[A-Za-z0-9_-]{8,100}={0,2}$/.test(auth)) return null;
  // Only real browser push services (no internal hosts): the server POSTs to this URL.
  try {
    const h = new URL(endpoint).hostname;
    if (/^(localhost|[\d.]+|\[.*\])$/.test(h) || !h.includes(".")) return null;
  } catch {
    return null;
  }
  return { endpoint, p256dh, auth };
}

export function webManifest(o: { name: string; shortName: string; startUrl: string; scope: string; iconBase: string }) {
  return {
    name: o.name,
    short_name: o.shortName,
    description: "3D printed products, printed to order in Delhi.",
    start_url: `${o.startUrl}?source=pwa`,
    scope: o.scope,
    display: "standalone",
    orientation: "portrait",
    background_color: "#f7f2ec",
    theme_color: "#0c0806",
    lang: "en-IN",
    categories: ["shopping"],
    icons: [
      { src: `${o.iconBase}/icon-192.png`, sizes: "192x192", type: "image/png", purpose: "any" },
      { src: `${o.iconBase}/icon-512.png`, sizes: "512x512", type: "image/png", purpose: "any" },
      { src: `${o.iconBase}/maskable-512.png`, sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
