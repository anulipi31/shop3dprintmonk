"use client";

import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import { LoaderCircle, Plus } from "lucide-react";
import { shopHref } from "@/shop/config";
import { formatINR } from "@/shop/lib/money";
import type { PublicCart } from "@/shop/server/serialize";
import type { BundleView } from "@/shop/server/bundles";
import { api, ApiError } from "./api";
import { useShop } from "./ShopProvider";
import { ProductPlaceholder } from "./ui";

/** "Frequently bought together": the items, the bundle saving and one "Add all to cart" button. */
export function BundleOffer({ bundle, stacks = false }: { bundle: BundleView; stacks?: boolean }) {
  const { setCart, refreshCart, setDrawerOpen, toast } = useShop();
  const [busy, setBusy] = useState(false);

  async function addAll() {
    setBusy(true);
    try {
      setCart(await api<PublicCart>("/cart/bundle", { body: { bundleId: bundle.id } }));
      setDrawerOpen(true);
    } catch (e) {
      await refreshCart();
      toast(e instanceof ApiError ? e.message : "Couldn't add the bundle. Please try again.", "error");
    }
    setBusy(false);
  }

  return (
    <div className="rounded-[var(--radius-card)] border border-line bg-white p-4 sm:p-6">
      <p className="font-bold">{bundle.name}</p>
      {bundle.description && <p className="mt-1 text-sm text-muted">{bundle.description}</p>}
      <ul className="mt-4 flex flex-wrap items-center gap-2">
        {bundle.items.map((it, n) => (
          <li key={it.variantId} className="flex items-center gap-2">
            {n > 0 && <Plus className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />}
            <Link href={shopHref(`/products/${it.slug}`)} className="flex w-32 flex-col gap-1 text-xs sm:w-36">
              <span className="relative block aspect-square overflow-hidden rounded-xl border border-line bg-paper-2">
                {it.imageUrl ? <Image src={it.imageUrl} alt="" fill sizes="144px" className="object-cover" /> : <ProductPlaceholder name={it.name} className="h-full w-full" />}
              </span>
              <span className="line-clamp-2 font-semibold">{it.quantity > 1 ? `${it.quantity} × ` : ""}{it.name}</span>
              {it.variantTitle && it.variantTitle !== "Default" && <span className="text-muted">{it.variantTitle}</span>}
              <span>{formatINR(it.unitPrice * it.quantity)}</span>
            </Link>
          </li>
        ))}
      </ul>
      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
        <p className="text-sm">
          Together: <span className="text-muted line-through">{formatINR(bundle.total)}</span>{" "}
          <strong className="text-lg">{formatINR(bundle.total - bundle.discount)}</strong>{" "}
          <span className="rounded-full bg-success/10 px-2 py-0.5 text-xs font-bold text-success">Save {formatINR(bundle.discount)}</span>
        </p>
        <button type="button" onClick={addAll} disabled={busy} className="inline-flex h-11 items-center justify-center gap-2 rounded-full bg-ink-900 px-5 text-sm font-semibold text-white hover:bg-ink-700 disabled:opacity-60 sm:ml-auto">
          {busy && <LoaderCircle className="h-4 w-4 animate-spin" />} Add all to cart
        </button>
      </div>
      <p className="mt-2 text-xs text-muted">
        The saving is applied in your cart while every item is in it.{" "}
        {stacks ? "Coupon codes apply on top." : "It doesn't combine with coupon codes — you get whichever saving is bigger."}
      </p>
    </div>
  );
}
