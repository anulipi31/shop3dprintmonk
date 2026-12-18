import Link from "next/link";
import { WifiOff } from "lucide-react";
import { shopHref } from "@/shop/config";

export const metadata = { title: "You're offline", robots: { index: false, follow: false } };

/** Phase 8: shown by the service worker when a page can't be loaded. */
export default function OfflinePage() {
  return (
    <div className="container-x max-w-xl py-16 text-center">
      <WifiOff className="mx-auto h-12 w-12 text-accent-ink" aria-hidden="true" />
      <h1 className="mt-4 text-3xl font-extrabold">You&apos;re offline</h1>
      <p className="mt-2 text-muted">We couldn&apos;t reach the shop. Check your internet connection and try again — your cart is saved.</p>
      <Link href={shopHref("/")} className="mt-6 inline-flex h-12 items-center rounded-full bg-ink-900 px-6 font-semibold text-white">Try again</Link>
    </div>
  );
}
