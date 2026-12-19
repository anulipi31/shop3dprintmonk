"use client";

import { useSyncExternalStore } from "react";
import type { TextPreview } from "@/shop/lib/types";

/**
 * The shopper's choices that change the main product photo, shared between the purchase form (which
 * writes them) and the product gallery (which shows them): the colour picked, and the text typed for the
 * live personalisation preview (in the chosen font). One product page at a time.
 */
export type LivePreview = {
  productId: string;
  /** Colour value picked (e.g. "White on Blue"), and the one the main photo shows (the first variant's). */
  colour: string | null;
  defaultColour: string | null;
  /** Text preview: where/how to draw it, and what was typed (empty = nothing typed yet). */
  preview: TextPreview | null;
  text: string;
};

let state: LivePreview | null = null;
const subscribers = new Set<() => void>();
const same = (a: LivePreview, b: LivePreview) =>
  a.productId === b.productId && a.colour === b.colour && a.defaultColour === b.defaultColour && a.preview === b.preview && a.text === b.text;

export function setLivePreview(next: LivePreview | null) {
  if (next === state || (next && state && same(next, state))) return;
  state = next;
  subscribers.forEach((f) => f());
}

const subscribe = (f: () => void) => {
  subscribers.add(f);
  return () => subscribers.delete(f);
};

/** The shopper's choices for this product (null before the form has loaded). */
export function useLivePreview(productId: string | undefined): LivePreview | null {
  const s = useSyncExternalStore(subscribe, () => state, () => null);
  return productId && s?.productId === productId ? s : null;
}
