import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { OrderReviewForm } from "@/shop/components/OrderReviewForm";
import { shopHref } from "@/shop/config";
import { reviewPageData } from "@/shop/server/reviews";

export const dynamic = "force-dynamic";
// The secret is in the URL: never index it or leak it to other sites.
export const metadata: Metadata = { title: "Review your order", robots: { index: false, follow: false }, referrer: "no-referrer" };

/** Link from the review-request message: review each product on the order (verified buyer). */
export default async function ReviewPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const d = await reviewPageData(token);
  if (!d) notFound();
  return (
    <div className="mx-auto max-w-2xl px-4 py-10 sm:py-14">
      <p className="text-sm text-muted">Order {d.orderNumber}</p>
      <h1 className="h-section mt-1">How did we do, {d.customerName.trim().split(/\s+/)[0]}?</h1>
      <p className="mt-2 text-muted">Your review helps other customers choose{d.rewardPercent > 0 ? <> — add a photo and get <strong className="text-text">{d.rewardPercent}% off</strong> your next order once it&apos;s approved</> : null}.</p>
      <div className="mt-8 space-y-5">
        {d.products.map((p) => <OrderReviewForm key={p.id} token={token} product={p} />)}
        {!d.products.length && <p className="card p-6 text-muted">There&apos;s nothing to review on this order.</p>}
      </div>
      <Link href={shopHref("/products")} className="mt-8 inline-block text-sm font-semibold text-accent-ink underline">Continue shopping</Link>
    </div>
  );
}
