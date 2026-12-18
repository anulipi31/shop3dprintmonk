"use client";

import { useEffect, useState } from "react";
import { parseRecent, pushRecent, RECENT_KEY } from "@/shop/lib/recently-viewed";
import type { ProductCardData } from "@/shop/lib/types";
import { api } from "./api";
import { ProductGrid } from "./ProductCard";

const read = () => {
  try {
    return parseRecent(window.localStorage.getItem(RECENT_KEY));
  } catch {
    return [];
  }
};

/**
 * Records this product as viewed (on this device only — nothing is sent to the server except the
 * ids needed to draw the cards) and shows the others the shopper looked at recently.
 */
export function RecentlyViewed({ currentId }: { currentId?: string }) {
  const [items, setItems] = useState<ProductCardData[]>([]);

  useEffect(() => {
    const before = read();
    if (currentId) {
      try {
        window.localStorage.setItem(RECENT_KEY, JSON.stringify(pushRecent(before, currentId)));
      } catch {
        /* private mode / storage full: the list just isn't kept */
      }
    }
    const others = before.filter((id) => id !== currentId).slice(0, 8);
    if (!others.length) return;
    let live = true;
    api<{ items: ProductCardData[] }>(`/products/cards?ids=${others.join(",")}`)
      .then((r) => live && setItems(r.items))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [currentId]);

  if (!items.length) return null;
  return (
    <section aria-labelledby="recent" className="mt-16">
      <h2 id="recent" className="text-2xl font-bold">Recently viewed</h2>
      <div className="mt-6"><ProductGrid products={items.slice(0, 4)} /></div>
    </section>
  );
}
