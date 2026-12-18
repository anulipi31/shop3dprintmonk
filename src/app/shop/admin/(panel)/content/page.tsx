import { PageTitle } from "@/shop/components/admin/kit";
import { BannerManager, CollectionManager, SettingsSectionForm, type BannerRow, type CollectionRow } from "@/shop/components/admin/ContentSettings";
import { LookManager, type LookAdminRow } from "@/shop/components/admin/MarketingAdmin";
import { HOMEPAGE_FIELDS } from "@/shop/lib/settings-fields";
import { requireAdminPage } from "@/shop/server/auth/admin";
import { db } from "@/shop/server/db";
import { listLooksAdmin } from "@/shop/server/looks";
import { getSettings } from "@/shop/server/settings";

export const metadata = { title: "Homepage & content" };

export default async function ContentAdmin() {
  await requireAdminPage("content");
  const [{ data: banners }, { data: cols }, { data: products }, settings, lookRows] = await Promise.all([
    db().from("shop_banners").select("*").order("placement").order("sort_order"),
    db().from("shop_collections").select("*, items:shop_collection_products (product_id, sort_order)").order("sort_order"),
    db().from("shop_products").select("id, name").neq("status", "archived").order("name"),
    getSettings(),
    listLooksAdmin(),
  ]);
  const looks: LookAdminRow[] = lookRows.map((l) => ({ id: l.id, imageUrl: l.image_url, caption: l.caption ?? "", instagramUrl: l.instagram_url ?? "", productIds: l.product_ids ?? [], sortOrder: l.sort_order, isActive: l.is_active }));
  const collections: CollectionRow[] = (cols ?? []).map((c) => ({ ...c, productIds: ((c.items ?? []) as { product_id: string; sort_order: number }[]).sort((a, b) => a.sort_order - b.sort_order).map((i) => i.product_id) }));
  return (
    <>
      <PageTitle title="Homepage & content" subtitle="Hero slides, promo banners, collections and which homepage sections are shown. Changes go live immediately." />
      <div className="space-y-10">
        <section><h2 className="mb-3 text-lg font-bold">Banners</h2><BannerManager rows={(banners ?? []) as BannerRow[]} /></section>
        <section><h2 className="mb-3 text-lg font-bold">Collections</h2><CollectionManager rows={collections} products={products ?? []} /></section>
        <section>
          <h2 className="text-lg font-bold">Shop the look</h2>
          <p className="mb-3 text-sm text-muted">
            Your Instagram photos, each linked to the products in it. Upload the photo (or paste an image link) — the shop never loads anything from Instagram itself.
            {!settings.marketing.shopTheLookEnabled && <strong className="text-amber-800"> The section is switched off in Store settings → Loyalty & marketing.</strong>}
          </p>
          <LookManager looks={looks} products={products ?? []} />
        </section>
        <section className="max-w-3xl"><SettingsSectionForm section="homepage" title="Homepage sections" fields={HOMEPAGE_FIELDS} value={settings.homepage} /></section>
      </div>
    </>
  );
}
