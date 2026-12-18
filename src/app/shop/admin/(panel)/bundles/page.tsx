import Link from "next/link";
import { PageTitle } from "@/shop/components/admin/kit";
import { BundleManager } from "@/shop/components/admin/BundleManager";
import { Notice } from "@/shop/components/ui";
import { shopHref } from "@/shop/config";
import { requireAdminPage } from "@/shop/server/auth/admin";
import { listBundlesAdmin, variantOptionsAdmin } from "@/shop/server/bundles";
import { getSettings } from "@/shop/server/settings";

export const metadata = { title: "Bundles" };

export default async function BundlesAdmin() {
  await requireAdminPage("discounts");
  const [rows, variants, settings] = await Promise.all([listBundlesAdmin(), variantOptionsAdmin(), getSettings()]);
  const sf = settings.storefront;
  return (
    <>
      <PageTitle title="Bundles" subtitle="“Frequently bought together” offers: 2–5 items with a saving when all of them are in the cart." />
      {!sf.bundlesEnabled && (
        <div className="mb-6"><Notice tone="info">
          Bundles are switched off, so shoppers don&apos;t see them and no bundle saving is applied. Turn them on in{" "}
          <Link href={shopHref("/admin/settings")} className="font-semibold underline">Store settings → Storefront features</Link>.
        </Notice></div>
      )}
      <BundleManager rows={rows} variants={variants} stacks={sf.bundlesStackWithCoupons} />
    </>
  );
}
