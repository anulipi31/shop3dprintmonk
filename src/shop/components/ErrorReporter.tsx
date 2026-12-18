"use client";

import { useEffect } from "react";
import { shopHref } from "@/shop/config";

let sent = 0;
const seen = new Set<string>();

/** Sends a browser error to the shop (which forwards it to Sentry, scrubbed). At most 5 per page view. */
export function reportClientError(err: unknown, kind: "error" | "unhandledrejection" | "boundary" = "error") {
  try {
    const e = err instanceof Error ? err : new Error(typeof err === "string" ? err : "Unknown error");
    const key = `${e.name}:${e.message}`;
    if (sent >= 5 || seen.has(key)) return;
    // Noise from browser extensions and cancelled requests.
    if (/ResizeObserver loop|Script error\.?$|AbortError|chrome-extension:|moz-extension:/i.test(`${key} ${e.stack ?? ""}`)) return;
    seen.add(key);
    sent++;
    void fetch(shopHref("/api/errors"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: e.name.slice(0, 100), message: e.message.slice(0, 2000), stack: (e.stack ?? "").slice(0, 8000), path: window.location.pathname, kind }),
      keepalive: true,
    }).catch(() => {});
  } catch {
    // Reporting must never cause another error.
  }
}

export function ErrorReporter() {
  useEffect(() => {
    const onError = (ev: ErrorEvent) => reportClientError(ev.error ?? ev.message, "error");
    const onRejection = (ev: PromiseRejectionEvent) => reportClientError(ev.reason, "unhandledrejection");
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, []);
  return null;
}
