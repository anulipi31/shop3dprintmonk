"use client";

import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import { ArrowLeft, Bookmark, LoaderCircle, ShieldCheck, ShoppingBag, Tag, Trash2, X } from "lucide-react";
import { shopHref } from "@/shop/config";
import { PERSONALISED_NEEDS_ONLINE_PAYMENT } from "@/shop/lib/customization";
import { formatINR } from "@/shop/lib/money";
import type { PublicCart } from "@/shop/server/serialize";
import { api, ApiError } from "./api";
import { FreeShippingMeter, QuantityStepper, useCartMutations } from "./CartDrawer";
import { useShop } from "./ShopProvider";
import { EmptyState, Notice, ProductPlaceholder, Skeleton } from "./ui";

export function CartPage({ onlinePay = true }: { /** Online payment on and set up. */ onlinePay?: boolean } = {}) {
  const { cart, cartLoading } = useShop();
  const m = useCartMutations();

  if (cartLoading && !cart)
    return (
      <div className="grid gap-8 lg:grid-cols-[1fr_380px]">
        <Skeleton className="h-80" />
        <Skeleton className="h-80" />
      </div>
    );
  if (!cart || (!cart.lines.length && !cart.saved.length))
    return (
      <EmptyState icon={<ShoppingBag className="h-7 w-7" />} title="Your cart is empty" action={<Link href={shopHref("/products")} className="inline-flex h-12 items-center rounded-full bg-ink-900 px-7 font-semibold text-white hover:bg-ink-700">Start shopping</Link>}>
        Browse planters, lamps, desk gear and personalised gifts — all printed to order.
      </EmptyState>
    );


  return (
    <div className="grid items-start gap-8 lg:grid-cols-[1fr_380px]">
      <div>
        {cart.lines.length > 0 ? (
          <section className="card px-5" aria-label="Items in your cart">
            <ul className="divide-y divide-line">{cart.lines.map((l) => <CartLine key={l.id} l={l} m={m} />)}</ul>
          </section>
        ) : (
          <Notice>Your cart is empty — items you saved for later are below.</Notice>
        )}
        {cart.saved.length > 0 && (
          <section className="mt-8" aria-labelledby="saved-h">
            <h2 id="saved-h" className="text-lg font-bold">Saved for later ({cart.saved.length})</h2>
            <div className="card mt-3 px-5"><ul className="divide-y divide-line">{cart.saved.map((l) => <CartLine key={l.id} l={l} saved m={m} />)}</ul></div>
          </section>
        )}
        <Link href={shopHref("/products")} className="mt-6 inline-flex items-center gap-2 font-semibold text-accent-ink hover:underline"><ArrowLeft className="h-4 w-4" /> Continue shopping</Link>
      </div>
      {cart.lines.length > 0 && <CartSummary cart={cart} onlinePay={onlinePay} />}
    </div>
  );
}

type Mutations = ReturnType<typeof useCartMutations>;

/** One cart line (also used on Account → Saved for later). */
export function CartLine({ l, saved = false, m }: { l: PublicCart["lines"][number]; saved?: boolean; m: Mutations }) {
  const { busy, setQty, remove, saveForLater } = m;
  return (
    <li className={`flex gap-4 py-5 ${busy === l.id ? "opacity-60" : ""}`}>
      <Link href={lineHref(l)} className="relative h-24 w-24 shrink-0 overflow-hidden rounded-xl border border-line sm:h-28 sm:w-28">
        {l.imageUrl ? <Image src={l.imageUrl} alt="" fill sizes="112px" className="object-cover" /> : <ProductPlaceholder name={l.name} className="h-full w-full" />}
      </Link>
      <div className="min-w-0 flex-1">
        <div className="flex justify-between gap-3">
          <div className="min-w-0">
            <Link href={lineHref(l)} className="font-semibold hover:text-accent-ink">{l.name}</Link>
            {l.variantTitle && <p className="text-sm text-muted">{l.variantTitle}</p>}
            {l.customizationLabels.map((c) => <p key={c.label} className="text-sm text-muted">{c.label}: <span className="text-text">{c.value}</span></p>)}
            {l.bulkPercent > 0 && <p className="text-sm font-medium text-success">Bulk price: {l.bulkPercent}% off</p>}
          </div>
          <div className="text-right">
            <p className="font-bold">{formatINR(l.lineTotal)}</p>
            <p className="text-xs text-muted">{formatINR(l.unitPrice)} each{l.compareAt && <span className="ml-1 line-through">{formatINR(l.compareAt)}</span>}</p>
          </div>
        </div>
        {l.issue && <p className="mt-2 text-sm font-medium text-danger">{l.issue}</p>}
        <div className="mt-3 flex flex-wrap items-center gap-3">
          {!saved && l.kind !== "custom_print" && <QuantityStepper size="sm" value={l.quantity} max={l.maxQuantity} disabled={busy === l.id} onChange={(q) => setQty(l.id, q)} />}
          {l.kind === "custom_print" ? (
            <span className="text-sm text-muted">Qty {l.quantity} · prepaid</span>
          ) : (
            <button type="button" onClick={() => saveForLater(l.id, !saved)} className="inline-flex items-center gap-1.5 text-sm font-medium text-muted hover:text-text">
              <Bookmark className="h-4 w-4" /> {saved ? "Move to cart" : "Save for later"}
            </button>
          )}
          <button type="button" onClick={() => remove(l.id)} className="inline-flex items-center gap-1.5 text-sm font-medium text-muted hover:text-danger">
            <Trash2 className="h-4 w-4" /> Remove
          </button>
        </div>
      </div>
    </li>
  );
}

/** Product page, or the custom print page for uploaded models. */
export const lineHref = (l: PublicCart["lines"][number]) => shopHref(l.kind === "custom_print" ? "/custom-print" : `/products/${l.slug}`);

export function CouponBox({ cart, onChange }: { cart: PublicCart; onChange?: (c: PublicCart) => void }) {
  const { setCart } = useShop();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const apply = async (remove = false) => {
    setBusy(true);
    setErr(null);
    try {
      const c = await api<PublicCart>("/cart/coupon", remove ? { method: "DELETE" } : { body: { code } });
      setCart(c);
      onChange?.(c);
      setCode("");
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "Couldn't apply this code.");
    } finally {
      setBusy(false);
    }
  };
  if (cart.couponCode)
    return (
      <div className={`flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-sm ${cart.couponApplied ? "bg-emerald-50 text-emerald-900" : "bg-amber-50 text-amber-950"}`}>
        <span className="flex items-center gap-2"><Tag className="h-4 w-4" /> <strong>{cart.couponCode}</strong> {cart.couponApplied ? "applied" : `— ${cart.couponNotice ?? cart.couponError}`}</span>
        <button type="button" onClick={() => apply(true)} disabled={busy} className="rounded-full p-1 hover:bg-black/5" aria-label="Remove coupon"><X className="h-4 w-4" /></button>
      </div>
    );
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (code.trim()) apply(); }}>
      <label htmlFor="coupon" className="sr-only">Coupon code</label>
      <div className="flex gap-2">
        <input id="coupon" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="Coupon code" className="input h-11 py-0 font-mono uppercase" maxLength={40} />
        <button type="submit" disabled={busy || !code.trim()} className="inline-flex h-11 items-center gap-1 rounded-full border border-line px-4 text-sm font-semibold hover:bg-paper disabled:opacity-50">{busy ? <LoaderCircle className="h-4 w-4 animate-spin" /> : "Apply"}</button>
      </div>
      {err && <p className="mt-2 text-sm text-danger" role="alert">{err}</p>}
    </form>
  );
}

export function SummaryRows({ cart, shippingKnown = false }: { cart: PublicCart; shippingKnown?: boolean }) {
  const t = cart.totals;
  // Coupon part = everything not shown on its own row.
  const couponPart = Math.round((t.discountTotal - t.bundleDiscount - t.bulkDiscount - (t.prepaidDiscount ?? 0) - (t.referralDiscount ?? 0) - (t.loyaltyDiscount ?? 0)) * 100) / 100;
  return (
    <dl className="space-y-2 text-sm">
      <div className="flex justify-between"><dt className="text-muted">Subtotal ({cart.itemCount} item{cart.itemCount === 1 ? "" : "s"})</dt><dd>{formatINR(t.subtotal)}</dd></div>
      {cart.bundles.map((b) => <div key={b.name} className="flex justify-between text-success"><dt>Bundle: {b.name}</dt><dd>−{formatINR(b.discount)}</dd></div>)}
      {t.bulkDiscount > 0.004 && <div className="flex justify-between text-success"><dt>Bulk discount</dt><dd>−{formatINR(t.bulkDiscount)}</dd></div>}
      {couponPart > 0.004 && <div className="flex justify-between text-success"><dt>{cart.bundles.length || t.bulkDiscount > 0 || t.prepaidDiscount > 0 || t.referralDiscount > 0 || t.loyaltyDiscount > 0 ? "Coupon discount" : "Discount"}</dt><dd>−{formatINR(couponPart)}</dd></div>}
      {(t.referralDiscount ?? 0) > 0.004 && <div className="flex justify-between text-success"><dt>Referral discount</dt><dd>−{formatINR(t.referralDiscount)}</dd></div>}
      {(t.prepaidDiscount ?? 0) > 0.004 && <div className="flex justify-between text-success"><dt>Online payment discount</dt><dd>−{formatINR(t.prepaidDiscount)}</dd></div>}
      {(t.loyaltyDiscount ?? 0) > 0.004 && <div className="flex justify-between text-success"><dt>Loyalty points ({t.loyaltyPoints})</dt><dd>−{formatINR(t.loyaltyDiscount)}</dd></div>}
      <div className="flex justify-between"><dt className="text-muted">Shipping</dt><dd>{t.shippingTotal === 0 ? <span className="font-semibold text-success">Free</span> : shippingKnown ? formatINR(t.shippingTotal) : `from ${formatINR(t.shippingTotal)}`}</dd></div>
      {t.codFee > 0 && <div className="flex justify-between"><dt className="text-muted">Cash on delivery fee</dt><dd>{formatINR(t.codFee)}</dd></div>}
      {(t.giftWrapFee ?? 0) > 0 && <div className="flex justify-between"><dt className="text-muted">Gift wrap</dt><dd>{formatINR(t.giftWrapFee)}</dd></div>}
      <div className="flex justify-between border-t border-line pt-3 text-base font-extrabold"><dt>Total</dt><dd>{formatINR(t.grandTotal)}</dd></div>
      <div className="flex justify-between text-xs text-muted"><dt>Includes GST</dt><dd>{formatINR(t.taxTotal)}</dd></div>
    </dl>
  );
}

function CartSummary({ cart, onlinePay }: { cart: PublicCart; onlinePay: boolean }) {
  return (
    <aside className="card space-y-5 p-6 lg:sticky lg:top-36" aria-label="Order summary">
      <h2 className="text-lg font-bold">Order summary</h2>
      <FreeShippingMeter cart={cart} />
      <CouponBox cart={cart} />
      <SummaryRows cart={cart} />
      {cart.hasIssues && <Notice tone="warning">Please fix the highlighted items before checking out.</Notice>}
      {cart.personalisedBlocked && <Notice tone="warning">{PERSONALISED_NEEDS_ONLINE_PAYMENT} Remove the personalised items and custom prints to pay cash on delivery, or save them for later.</Notice>}
      {cart.hasIssues ? (
        <span aria-disabled="true" className="flex h-13 w-full cursor-not-allowed items-center justify-center rounded-full bg-accent/50 font-semibold text-ink-950">Proceed to checkout</span>
      ) : (
        <Link href={shopHref("/checkout")} className="flex h-13 w-full items-center justify-center rounded-full bg-accent font-semibold text-ink-950 hover:bg-accent-soft">Proceed to checkout</Link>
      )}
      <p className="flex items-center justify-center gap-2 text-xs text-muted"><ShieldCheck className="h-4 w-4" /> {onlinePay ? "Secure checkout · UPI, cards, net banking" : "Secure checkout · Cash on delivery"}</p>
    </aside>
  );
}

/** Account → Saved for later: the items moved out of the cart, with Move to cart and Remove. */
export function SavedForLater() {
  const { cart, cartLoading } = useShop();
  const m = useCartMutations();
  if (cartLoading && !cart) return <Skeleton className="h-40" />;
  const saved = cart?.saved ?? [];
  if (!saved.length)
    return (
      <EmptyState icon={<Bookmark className="h-7 w-7" />} title="Nothing saved for later" action={<Link href={shopHref("/cart")} className="inline-flex h-12 items-center rounded-full bg-ink-900 px-7 font-semibold text-white hover:bg-ink-700">Go to cart</Link>}>
        In your cart, tap “Save for later” on an item to keep it here without buying it now.
      </EmptyState>
    );
  return (
    <section className="card px-5" aria-label="Saved for later">
      <ul className="divide-y divide-line">{saved.map((l) => <CartLine key={l.id} l={l} saved m={m} />)}</ul>
    </section>
  );
}
