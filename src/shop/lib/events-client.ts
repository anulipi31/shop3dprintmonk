"use client";

import { hasConsent } from "@/lib/analytics";
import { shopHref } from "@/shop/config";
import type { EventName } from "./events";

/** Sends a first-party event, only when the shop has analytics on and the visitor accepted analytics cookies. */
export function shopEvent(name: EventName, data: { productId?: string; q?: string; results?: number } = {}) {
  try {
    if (typeof window === "undefined" || !hasConsent()) return;
    if (!document.querySelector('meta[name="pm-first-party-analytics"]')) return;
    let sid = sessionStorage.getItem("pm-sid");
    if (!sid) {
      sid = crypto.randomUUID().replace(/-/g, "");
      sessionStorage.setItem("pm-sid", sid);
    }
    void fetch(shopHref("/api/events"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, sid, ...data }), keepalive: true }).catch(() => {});
  } catch {
    // Analytics must never break the page.
  }
}
