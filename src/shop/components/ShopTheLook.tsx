"use client";

import dynamic from "next/dynamic";
import Image from "next/image";
import { useState } from "react";
import { ShoppingBag } from "lucide-react";
import type { Look } from "./ShopTheLookDialog";

// The dialog (and its product list) loads only when a photo is tapped.
const LookDialog = dynamic(() => import("./ShopTheLookDialog").then((m) => m.ShopTheLookDialog), { ssr: false });

/** Homepage "Shop the look": Instagram photos uploaded by the team, each linked to products. */
export function ShopTheLook({ looks }: { looks: Look[] }) {
  const [open, setOpen] = useState<Look | null>(null);
  return (
    <>
      <ul className="mt-8 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {looks.map((l) => (
          <li key={l.id}>
            <button type="button" onClick={() => setOpen(l)} className="group relative block aspect-square w-full overflow-hidden rounded-[var(--radius-card)] bg-paper-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent" aria-label={`Shop this look${l.caption ? `: ${l.caption}` : ""} (${l.products.length} product${l.products.length === 1 ? "" : "s"})`}>
              <Image src={l.imageUrl} alt={l.caption ?? ""} fill sizes="(min-width:1024px) 25vw, (min-width:640px) 33vw, 50vw" className="object-cover transition duration-500 group-hover:scale-105" />
              <span className="absolute bottom-2 left-2 inline-flex items-center gap-1 rounded-full bg-white/90 px-2.5 py-1 text-xs font-semibold text-ink-950 shadow">
                <ShoppingBag className="h-3.5 w-3.5" aria-hidden="true" /> {l.products.length}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {open && <LookDialog look={open} onClose={() => setOpen(null)} />}
    </>
  );
}
