"use client";

import { useEffect, useState } from "react";
import { BellRing, BellOff, LoaderCircle } from "lucide-react";
import { shopHref } from "@/shop/config";
import { api, ApiError } from "../api";

type State = "loading" | "unsupported" | "blocked" | "off" | "on";

const toKey = (b64: string) => {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
};

async function registration() {
  return navigator.serviceWorker.register(shopHref("/sw.js"), { scope: shopHref("/") }).then(() => navigator.serviceWorker.ready);
}

/** Phase 8: "Get updates on this device" for one order (Web Push, opt-in). */
export function PushOptIn({ orderNumber, accessKey, vapidKey }: { orderNumber: string; accessKey: string | null; vapidKey: string }) {
  const [state, setState] = useState<State>("loading");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return alive && setState("unsupported");
      if (Notification.permission === "denied") return alive && setState("blocked");
      try {
        const sub = await (await registration()).pushManager.getSubscription();
        if (!sub) return alive && setState("off");
        const r = await api<{ subscribed: boolean }>("/push", { body: { action: "status", orderNumber, key: accessKey, subscription: sub.toJSON() } });
        if (alive) setState(r.subscribed ? "on" : "off");
      } catch {
        if (alive) setState("off");
      }
    })();
    return () => { alive = false; };
  }, [orderNumber, accessKey]);

  const turnOn = async () => {
    setBusy(true);
    setError(null);
    try {
      if ((await Notification.requestPermission()) !== "granted") return setState("blocked");
      const reg = await registration();
      const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toKey(vapidKey) }));
      await api("/push", { body: { action: "subscribe", orderNumber, key: accessKey, subscription: sub.toJSON() } });
      setState("on");
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn't turn on notifications on this device.");
    } finally {
      setBusy(false);
    }
  };
  const turnOff = async () => {
    setBusy(true);
    setError(null);
    try {
      const sub = await (await registration()).pushManager.getSubscription();
      if (sub) await api("/push", { body: { action: "unsubscribe", orderNumber, key: accessKey, subscription: sub.toJSON() } });
      setState("off");
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn't turn off notifications.");
    } finally {
      setBusy(false);
    }
  };

  if (state === "loading" || state === "unsupported") return null;
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-line bg-white p-4 text-sm">
      {state === "on" ? <BellRing className="h-5 w-5 text-success" aria-hidden="true" /> : <BellOff className="h-5 w-5 text-muted" aria-hidden="true" />}
      <p className="min-w-0 flex-1">
        {state === "on" ? "Updates for this order will appear as notifications on this device." : state === "blocked" ? "Notifications are blocked for this site in your browser settings." : "Get a notification on this device when your order is printed, shipped and delivered."}
      </p>
      {state === "off" && <button type="button" onClick={turnOn} disabled={busy} className="inline-flex h-10 items-center gap-2 rounded-full bg-ink-900 px-4 font-semibold text-white disabled:opacity-60">{busy && <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />} Turn on</button>}
      {state === "on" && <button type="button" onClick={turnOff} disabled={busy} className="inline-flex h-10 items-center rounded-full border border-line px-4 font-semibold disabled:opacity-60">Turn off</button>}
      {error && <p role="alert" className="w-full text-red-700">{error}</p>}
    </div>
  );
}
