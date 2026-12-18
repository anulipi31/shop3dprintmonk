import Link from "next/link";
import { PageTitle } from "@/shop/components/admin/kit";
import { PayLinkManager } from "@/shop/components/admin/PayLinkManager";
import { Notice } from "@/shop/components/ui";
import { shopHref } from "@/shop/config";
import { requireAdminPage } from "@/shop/server/auth/admin";
import { onlinePaymentsAvailable } from "@/shop/server/env";
import { listPayLinks, recentEnquiries } from "@/shop/server/pay-links";
import { getSettings } from "@/shop/server/settings";

export const metadata = { title: "Pay links" };

export default async function PayLinksAdmin() {
  await requireAdminPage("quotes");
  const [rows, enquiries, settings] = await Promise.all([listPayLinks(), recentEnquiries().catch(() => []), getSettings()]);
  return (
    <>
      <PageTitle title="Pay links" subtitle="Turn an approved quote into a payable link with fixed items, price and validity. Paying creates a normal shop order." />
      {!settings.storefront.payLinksEnabled && (
        <div className="mb-6"><Notice tone="info">
          Pay links are switched off. Turn them on in <Link href={shopHref("/admin/settings")} className="font-semibold underline">Store settings → Storefront features</Link>.
        </Notice></div>
      )}
      {!onlinePaymentsAvailable(settings) && <div className="mb-6"><Notice tone="warning">Online payments aren&apos;t configured, so customers can open links but can&apos;t pay them yet.</Notice></div>}
      <PayLinkManager
        rows={rows.map((r) => ({ id: r.id, reference: r.reference, customer: r.customer_name, email: r.email, total: r.total, validUntil: r.valid_until, state: r.state, order: r.order?.order_number ?? null, orderId: r.order_id, items: r.items.length }))}
        enquiries={enquiries.map((e) => ({ reference: e.reference, name: e.full_name, email: e.email, phone: e.phone, title: e.project_title, quantity: e.quantity, quoted: e.quoted_amount_inr == null ? null : Number(e.quoted_amount_inr) }))}
        defaultGst={settings.tax.defaultGstRate}
        pricesIncludeTax={settings.tax.pricesIncludeTax}
      />
    </>
  );
}
