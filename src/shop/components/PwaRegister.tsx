"use client";

import { useEffect } from "react";
import { shopHref } from "@/shop/config";

/** Phase 8: registers the service worker (offline page + notifications). Production only. */
export function PwaRegister() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register(shopHref("/sw.js"), { scope: shopHref("/") }).catch(() => {});
  }, []);
  return null;
}
