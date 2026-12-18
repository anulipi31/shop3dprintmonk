"use client";

import { useEffect } from "react";
import type { EventName } from "@/shop/lib/events";
import { shopEvent } from "@/shop/lib/events-client";

/** Records one first-party analytics event when the page opens (consent-gated in shopEvent). */
export function TrackEvent({ name, productId, q, results }: { name: EventName; productId?: string; q?: string; results?: number }) {
  useEffect(() => {
    shopEvent(name, { productId, q, results });
  }, [name, productId, q, results]);
  return null;
}
