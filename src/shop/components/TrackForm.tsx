"use client";

import Link from "next/link";
import { useState } from "react";
import { Check, ExternalLink, LoaderCircle, PackageSearch, Truck } from "lucide-react";
import { shopHref } from "@/shop/config";
import type { TrackResult } from "@/shop/server/track";
import { api, ApiError } from "./api";
import { ChatTopic } from "./ChatButton";
import { Notice } from "./ui";

const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

export function TrackForm() {
  const [orderNumber, setOrderNumber] = useState("");
  const [mobile, setMobile] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [order, setOrder] = useState<TrackResult | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setOrder(null);
    try {
      setOrder((await api<{ order: TrackResult }>("/track", { body: { orderNumber, mobile } })).order);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-6">
      <form onSubmit={submit} className="card space-y-4 p-5 sm:p-6" noValidate>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block">
            <span className="field-label">Order number</span>
            <input className="input font-mono uppercase" autoComplete="off" required maxLength={40} value={orderNumber} onChange={(e) => setOrderNumber(e.target.value)} placeholder="SO-261218-AB12C" />
            <span className="field-hint block">From your order confirmation email.</span>
          </label>
          <label className="block">
            <span className="field-label">Mobile number</span>
            <input className="input" type="tel" inputMode="tel" autoComplete="tel-national" required maxLength={20} value={mobile} onChange={(e) => setMobile(e.target.value)} placeholder="98765 43210" />
            <span className="field-hint block">The one you used at checkout.</span>
          </label>
        </div>
        <button type="submit" disabled={busy || !orderNumber.trim() || !mobile.trim()} className="btn-primary inline-flex h-12 items-center gap-2 rounded-full bg-ink-900 px-6 font-semibold text-white disabled:opacity-50">
          {busy ? <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" /> : <PackageSearch className="h-4 w-4" aria-hidden="true" />} Track order
        </button>
        {error && <Notice tone="danger">{error}</Notice>}
      </form>

      {order && (
        <section aria-labelledby="track-h" className="card space-y-5 p-5 sm:p-6" aria-live="polite">
          <ChatTopic order={order.orderNumber} />
          <div>
            <p className="font-mono text-sm text-muted">Order {order.orderNumber} · placed {when(order.placedAt)}</p>
            <h2 id="track-h" className="mt-1 text-2xl font-extrabold">{order.statusLabel}</h2>
            {order.eta && <p className="mt-1 text-sm">Estimated delivery: <strong>{order.eta}</strong></p>}
          </div>
          {order.steps.length > 0 && (
            <ol className="space-y-2">
              {order.steps.map((s) => (
                <li key={s.label} className={`flex items-center gap-3 text-sm ${s.done ? "" : "text-muted"}`} aria-current={s.current ? "step" : undefined}>
                  <span className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border ${s.done ? "border-success bg-success text-white" : "border-line"}`}>{s.done && <Check className="h-3.5 w-3.5" aria-hidden="true" />}</span>
                  <span className={s.current ? "font-bold" : ""}>{s.label}</span>
                </li>
              ))}
            </ol>
          )}
          {order.shipment && (
            <div className="rounded-xl bg-paper p-4 text-sm">
              <p className="flex items-center gap-2 font-semibold"><Truck className="h-4 w-4" aria-hidden="true" /> {order.shipment.carrier ?? "Courier"}{order.shipment.trackingNumber ? ` · ${order.shipment.trackingNumber}` : ""}</p>
              {order.shipment.lastStatus && <p className="mt-1">{order.shipment.lastStatus}{order.shipment.lastLocation ? ` — ${order.shipment.lastLocation}` : ""}{order.shipment.lastEventAt ? ` · ${when(order.shipment.lastEventAt)}` : ""}</p>}
              {order.shipment.trackingUrl && <a href={order.shipment.trackingUrl} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex items-center gap-1 font-semibold text-accent-ink underline">Track with the courier <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" /></a>}
            </div>
          )}
          <div>
            <h3 className="text-sm font-bold">Items</h3>
            <ul className="mt-1 text-sm">{order.items.map((i, n) => <li key={n}>{i.quantity} × {i.name}</li>)}</ul>
          </div>
          <p className="text-xs text-muted">For your address, invoice, returns and changes, open the link in your order email or <Link href={shopHref("/account/orders")} className="underline">sign in</Link>.</p>
        </section>
      )}
    </div>
  );
}
