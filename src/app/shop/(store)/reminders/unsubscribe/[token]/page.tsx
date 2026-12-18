import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { CircleCheck } from "lucide-react";
import { ReminderUnsubscribe } from "@/shop/components/account/ReminderActions";
import { shopHref } from "@/shop/config";
import { unsubscribePageData } from "@/shop/server/reminders";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Reminders", robots: { index: false, follow: false }, referrer: "no-referrer" };

/** Unsubscribe link in every reminder email. Opening it changes nothing; the button opts out (POST). */
export default async function ReminderUnsubscribePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const info = await unsubscribePageData(token);
  if (!info) notFound();
  return (
    <div className="mx-auto max-w-lg px-4 py-10 sm:py-16">
      <div className="card space-y-5 p-6 sm:p-8">
        <h1 className="text-2xl font-bold">Reminders</h1>
        {info.unsubscribed ? (
          <p className="flex items-center gap-2 font-semibold text-success"><CircleCheck className="h-5 w-5" /> {info.masked} won&apos;t get reminders from us.</p>
        ) : (
          <>
            <p className="text-ink-700">Stop festival and &ldquo;order again&rdquo; reminders to <strong>{info.masked}</strong>?</p>
            <ReminderUnsubscribe token={token} />
            <p className="text-xs text-muted">This doesn&apos;t affect order updates.</p>
          </>
        )}
        <Link href={shopHref("/products")} className="inline-block text-sm font-semibold text-accent-ink underline">Continue shopping</Link>
      </div>
    </div>
  );
}
