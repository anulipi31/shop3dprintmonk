import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { CircleCheck, Clock } from "lucide-react";
import { PayLinkForm } from "@/shop/components/PayLinkForm";
import { Notice } from "@/shop/components/ui";
import { shopHref } from "@/shop/config";
import { formatINR } from "@/shop/lib/money";
import { onlinePaymentsAvailable } from "@/shop/server/env";
import { payLinkPreview } from "@/shop/server/pay-links";
import { getSettings } from "@/shop/server/settings";

export const dynamic = "force-dynamic";
// The secret is in the URL: never index it or leak it to other sites.
export const metadata: Metadata = { title: "Pay for your order", robots: { index: false, follow: false }, referrer: "no-referrer" };

const date = (s: string) => new Date(s).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" });

export default async function PayPage({ params }: { params: Promise<{ secret: string }> }) {
  const { secret } = await params;
  const settings = await getSettings();
  if (!settings.storefront.payLinksEnabled) notFound();
  const p = await payLinkPreview(secret, null);
  if (!p) notFound();
  const { link: l, state, order, totals: t } = p;
  const contact = settings.store.supportEmail || settings.store.email || settings.store.phone;

  return (
    <div className="mx-auto max-w-3xl px-4 py-8 sm:py-12">
      <p className="text-sm text-muted">Quote {l.reference}</p>
      <h1 className="text-2xl font-bold sm:text-3xl">Your order, {l.customer_name.split(" ")[0]}</h1>

      <section className="card mt-6 p-5" aria-label="Items">
        <ul className="divide-y divide-line">
          {l.items.map((i, n) => (
            <li key={n} className="flex justify-between gap-3 py-3 text-sm">
              <span className="min-w-0"><span className="font-semibold">{i.description}</span><span className="block text-muted">{i.quantity} × {formatINR(i.unitPrice)}</span></span>
              <span className="shrink-0 font-semibold">{formatINR(t.lines[n]?.lineTotal ?? i.unitPrice * i.quantity)}</span>
            </li>
          ))}
        </ul>
        <dl className="mt-3 space-y-1 border-t border-line pt-3 text-sm">
          <div className="flex justify-between"><dt className="text-muted">Delivery</dt><dd>{t.shippingTotal ? formatINR(t.shippingTotal) : "Free"}</dd></div>
          <div className="flex justify-between text-base font-extrabold"><dt>Total</dt><dd>{formatINR(t.grandTotal)}</dd></div>
          <div className="flex justify-between text-xs text-muted"><dt>{settings.tax.pricesIncludeTax ? "Includes GST" : "GST"}</dt><dd>{formatINR(t.taxTotal)}</dd></div>
        </dl>
        {l.note && <p className="mt-3 whitespace-pre-line rounded-xl bg-paper p-3 text-sm">{l.note}</p>}
      </section>

      <div className="mt-6">
        {state === "used" ? (
          <Notice tone="success">
            <span className="flex items-center gap-2"><CircleCheck className="h-4 w-4" /> This order has been paid.</span>
            {order && <Link className="mt-2 inline-block font-semibold underline" href={shopHref(`/order/${order.order_number}?key=${encodeURIComponent(order.access_key)}`)}>View order {order.order_number}</Link>}
          </Notice>
        ) : state !== "active" ? (
          <Notice tone="warning">
            <span className="flex items-center gap-2"><Clock className="h-4 w-4" /> {state === "expired" ? `This link expired on ${date(l.valid_until)}.` : "This link has been cancelled."}</span>
            {contact && <span className="mt-1 block">Please contact us at {contact} for a new one.</span>}
          </Notice>
        ) : !onlinePaymentsAvailable(settings) ? (
          <Notice tone="warning">Online payment is unavailable right now.{contact ? ` Please contact us at ${contact} to complete your order.` : ""}</Notice>
        ) : (
          <>
            <p className="mb-4 text-sm text-muted">Valid until {date(l.valid_until)}. Enter the delivery address and pay securely online.</p>
            <PayLinkForm token={secret} name={l.customer_name} phone={l.phone} gstInvoice={settings.tax.enableGstInvoice} />
          </>
        )}
      </div>
    </div>
  );
}
