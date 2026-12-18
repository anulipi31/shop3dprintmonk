"use client";

import { usePathname } from "next/navigation";
import { useEffect, useSyncExternalStore } from "react";
import { WhatsAppIcon } from "@/components/ui/BrandIcons";
import { shopHref } from "@/shop/config";
import { chatText, waLink } from "@/shop/lib/support";

/**
 * Phase 7: floating WhatsApp button. Pages tell it what the customer is looking at with
 * <ChatTopic product=… /> or <ChatTopic order=… />, and the message is pre-filled with it.
 */
type Topic = { product?: string; path?: string; order?: string } | null;
let topic: Topic = null;
const listeners = new Set<() => void>();
const setTopic = (t: Topic) => { topic = t; listeners.forEach((l) => l()); };
const subscribe = (l: () => void) => { listeners.add(l); return () => listeners.delete(l); };

export function ChatTopic({ product, path, order }: { product?: string; path?: string; order?: string }) {
  useEffect(() => {
    setTopic({ product, path, order });
    return () => setTopic(null);
  }, [product, path, order]);
  return null;
}

/** Pages where a floating button would cover form controls. */
const HIDDEN = ["/checkout", "/pay/", "/admin"];

export function ChatButton({ number, messages }: { number: string; messages: { general: string; product: string; order: string } }) {
  const t = useSyncExternalStore(subscribe, () => topic, () => null);
  const pathname = usePathname() ?? "";
  if (HIDDEN.some((h) => pathname.includes(h))) return null;
  const text = t?.order
    ? chatText(messages.order, { order_number: t.order }, messages.general)
    : t?.product
      ? chatText(messages.product, { product: t.product, link: typeof window === "undefined" ? "" : `${window.location.origin}${shopHref(t.path ?? "/")}` }, messages.general)
      : messages.general;
  const href = waLink(number, text);
  if (!href) return null;
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      data-wa-context={t?.order ? "order" : t?.product ? "product" : "shop"}
      aria-label={t?.order ? `Ask about order ${t.order} on WhatsApp` : t?.product ? `Ask about ${t.product} on WhatsApp` : "Chat with us on WhatsApp"}
      className="fixed bottom-[max(1rem,env(safe-area-inset-bottom))] right-4 z-30 inline-flex h-13 w-13 items-center justify-center rounded-full bg-[#1fae5b] text-white shadow-lg shadow-black/25 transition hover:scale-105 hover:bg-[#178a48] sm:bottom-6 sm:right-6"
    >
      <WhatsAppIcon className="h-7 w-7" />
    </a>
  );
}
