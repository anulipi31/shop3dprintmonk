import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { CircleCheck } from "lucide-react";
import { UnsubscribeButton } from "@/shop/components/cart/CartLinkActions";
import { shopHref } from "@/shop/config";
import { unsubscribeInfo } from "@/shop/server/cart-recovery";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Cart reminders", robots: { index: false, follow: false }, referrer: "no-referrer" };

/** Opening the link changes nothing; the button opts out (POST). */
export default async function UnsubscribePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const info = await unsubscribeInfo(token);
  if (!info) notFound();
  return (
    <div className="mx-auto max-w-lg px-4 py-10 sm:py-16">
      <div className="card space-y-5 p-6 sm:p-8">
        <h1 className="text-2xl font-bold">Cart reminders</h1>
        {info.optedOut ? (
          <p className="flex items-center gap-2 font-semibold text-success"><CircleCheck className="h-5 w-5" /> You won&apos;t get cart reminders from us.</p>
        ) : (
          <>
            <p className="text-ink-700">We sometimes send one reminder when items are left in your cart. Stop these reminders for this email and mobile number?</p>
            <UnsubscribeButton token={token} />
            <p className="text-xs text-muted">This doesn&apos;t affect order updates.</p>
          </>
        )}
        <Link href={shopHref("/products")} className="inline-block text-sm font-semibold text-accent-ink underline">Continue shopping</Link>
      </div>
    </div>
  );
}
