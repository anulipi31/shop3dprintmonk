"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef } from "react";
import { ExternalLink, X } from "lucide-react";
import { shopHref } from "@/shop/config";
import { formatINR } from "@/shop/lib/money";
import type { ProductCardData } from "@/shop/lib/types";
import { ProductPlaceholder } from "./ui";

export type Look = { id: string; imageUrl: string; caption: string | null; instagramUrl: string | null; products: ProductCardData[] };

export function ShopTheLookDialog({ look, onClose }: { look: Look; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    ref.current?.focus();
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center sm:items-center sm:p-6" role="dialog" aria-modal="true" aria-label="Shop the look">
      <button type="button" className="absolute inset-0 bg-ink-950/60 backdrop-blur-sm" onClick={onClose} aria-label="Close" />
      <div ref={ref} tabIndex={-1} className="relative grid max-h-[92dvh] w-full max-w-3xl animate-rise overflow-y-auto rounded-t-3xl bg-white shadow-2xl focus:outline-none sm:grid-cols-2 sm:rounded-3xl">
        <button type="button" onClick={onClose} className="absolute right-3 top-3 z-10 rounded-full bg-white p-2 shadow hover:bg-paper" aria-label="Close">
          <X className="h-5 w-5" />
        </button>
        <div className="relative aspect-square bg-paper-2 sm:self-start">
          <Image src={look.imageUrl} alt={look.caption ?? ""} fill sizes="(min-width:640px) 384px, 100vw" className="object-cover" />
        </div>
        <div className="p-5">
          <p className="eyebrow">Shop the look</p>
          {look.caption && <p className="mt-2 text-sm">{look.caption}</p>}
          <ul className="mt-4 space-y-3">
            {look.products.map((p) => (
              <li key={p.id}>
                <Link href={shopHref(`/products/${p.slug}`)} className="flex items-center gap-3 rounded-xl border border-line p-2 transition hover:border-accent">
                  <span className="relative h-16 w-16 shrink-0 overflow-hidden rounded-lg bg-paper-2">
                    {p.imageUrl ? <Image src={p.imageUrl} alt={p.imageAlt ?? ""} fill sizes="64px" className="object-cover" /> : <ProductPlaceholder name={p.name} className="h-full w-full" />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{p.name}</span>
                    <span className="text-sm">
                      {p.salePrice != null && p.salePrice < p.price ? <><strong>{formatINR(p.salePrice)}</strong> <s className="text-muted">{formatINR(p.price)}</s></> : <strong>{p.variantCount > 1 && p.maxPrice > p.price ? "From " : ""}{formatINR(p.price)}</strong>}
                      {!p.inStock && <span className="ml-2 text-xs text-muted">Made to order</span>}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          {look.instagramUrl && (
            <a href={look.instagramUrl} target="_blank" rel="noopener noreferrer nofollow" className="mt-4 inline-flex items-center gap-1 text-sm font-semibold text-accent-ink underline underline-offset-4">
              See the post on Instagram <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          )}
        </div>
      </div>
    </div>
  );
}
