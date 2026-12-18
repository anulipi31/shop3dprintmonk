import Link from "next/link";
import { PageTitle } from "@/shop/components/admin/kit";
import { CampaignManager, type CampaignAdminRow } from "@/shop/components/admin/MarketingAdmin";
import { shopHref } from "@/shop/config";
import { can, requireAdminPage } from "@/shop/server/auth/admin";
import { isoToIst, listCampaigns } from "@/shop/server/campaigns";
import { db } from "@/shop/server/db";
import { getSettings } from "@/shop/server/settings";

export const metadata = { title: "Campaigns" };

/** Festival campaigns: banners + coupon + collection between two dates, live and ended automatically. */
export default async function CampaignsAdmin() {
  const admin = await requireAdminPage("discounts");
  const [{ campaigns, banners }, { data: coupons }, { data: collections }, settings] = await Promise.all([
    listCampaigns(),
    db().from("shop_coupons").select("id, code").not("code", "like", "REF-%").order("created_at", { ascending: false }).limit(300),
    db().from("shop_collections").select("id, name").order("sort_order"),
    getSettings(),
  ]);
  const rows: CampaignAdminRow[] = campaigns.map((c) => ({
    id: c.id, name: c.name, slug: c.slug, theme: c.theme, headline: c.headline ?? "", description: c.description ?? "",
    startsAt: isoToIst(c.starts_at), endsAt: isoToIst(c.ends_at), isEnabled: c.is_enabled, couponId: c.coupon_id, collectionId: c.collection_id,
    bannerIds: c.bannerIds, state: c.state,
  }));
  return (
    <>
      <PageTitle title="Campaigns" subtitle="Group banners, a coupon and a collection for a festival. They go live at the start date and end on their own." />
      {!settings.marketing.campaignsEnabled && (
        <p className="mb-6 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-950">
          Campaigns are switched off in Store settings, so no campaign goes live: their banners stay hidden and their coupons don&apos;t work.
          {can(admin.role, "settings") && <> <Link href={shopHref("/admin/settings")} className="font-semibold underline">Store settings → Loyalty & marketing</Link></>}
        </p>
      )}
      <CampaignManager
        campaigns={rows}
        coupons={(coupons ?? []).map((c) => ({ id: c.id, label: c.code }))}
        collections={(collections ?? []).map((c) => ({ id: c.id, label: c.name }))}
        banners={banners.map((b) => ({ id: b.id, label: `${b.title} · ${b.placement}`, campaignId: b.campaign_id }))}
      />
    </>
  );
}
