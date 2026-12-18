import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { CircleCheck, Info } from "lucide-react";
import { CodConfirmButton } from "@/shop/components/checkout/CodConfirmButton";
import { shopHref } from "@/shop/config";
import { confirmPageData } from "@/shop/server/cod-confirm";

export const dynamic = "force-dynamic";
// The secret is in the URL: never index it or leak it to other sites.
export const metadata: Metadata = { title: "Confirm your order", robots: { index: false, follow: false }, referrer: "no-referrer" };

/** Link from the COD confirmation message. Opening it changes nothing; the button confirms (POST). */
export default async function ConfirmPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const d = await confirmPageData(token);
  if (!d) notFound();
  return (
    <div className="mx-auto max-w-lg px-4 py-10 sm:py-16">
      <div className="card space-y-5 p-6 sm:p-8">
        <p className="text-sm text-muted">Order {d.orderNumber}</p>
        {d.state === "pending" && (
          <>
            <h1 className="text-2xl font-bold">Confirm your cash-on-delivery order</h1>
            <p className="text-ink-700">Please confirm you placed this order. You&apos;ll pay <strong>{d.amount}</strong> in cash or UPI when it arrives.</p>
            <CodConfirmButton token={token} />
            <p className="text-xs text-muted">Didn&apos;t place this order? Ignore this page — it won&apos;t be sent without confirmation.</p>
          </>
        )}
        {d.state === "confirmed" && (
          <p className="flex items-center gap-2 text-lg font-semibold text-success"><CircleCheck className="h-6 w-6" /> This order is already confirmed. Thank you!</p>
        )}
        {d.state === "closed" && (
          <p className="flex items-center gap-2 text-ink-700"><Info className="h-5 w-5 text-muted" /> This order can no longer be confirmed here. Please contact us if you still want it.</p>
        )}
        <Link href={shopHref("/products")} className="inline-block text-sm font-semibold text-accent-ink underline">Continue shopping</Link>
      </div>
    </div>
  );
}
