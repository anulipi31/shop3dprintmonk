import "server-only";
import { cache } from "react";
import { z } from "zod";
import { campaignFromPreset, campaignState, CAMPAIGN_PRESETS, type CampaignPresetId, type CampaignState } from "@/shop/lib/marketing";
import { db, must, ShopError, shopConfigured } from "./db";
import { getSettings } from "./settings";

/**
 * Festival campaigns (Phase 5). A campaign groups banners (shop_banners.campaign_id), a coupon
 * and a collection between a start and an end date. Nothing is copied or scheduled: while the
 * campaign is live its banners show and its coupon works; before and after, they don't. So it
 * goes live and ends on its own (the homepage refreshes every minute).
 */

export type CampaignRow = {
  id: string; name: string; slug: string; preset: string | null; theme: "dark" | "light" | "accent";
  headline: string | null; description: string | null; starts_at: string | null; ends_at: string | null; is_enabled: boolean;
  coupon_id: string | null; collection_id: string | null; created_at: string;
};

export type LiveCampaign = {
  id: string; name: string; theme: CampaignRow["theme"]; headline: string; description: string | null; endsAt: string;
  coupon: { code: string; description: string | null } | null;
  collection: { id: string; slug: string; name: string } | null;
};

const COLS = "id, name, slug, preset, theme, headline, description, starts_at, ends_at, is_enabled, coupon_id, collection_id, created_at";

/** Campaigns that are switched on and inside their dates right now (none when the feature is off). */
export const liveCampaignIds = cache(async (): Promise<Set<string>> => {
  if (!shopConfigured()) return new Set();
  const { data } = await db().from("shop_campaigns").select("id, is_enabled, starts_at, ends_at").eq("is_enabled", true);
  if (!(await getSettings()).marketing.campaignsEnabled) return new Set();
  const now = new Date();
  return new Set((data ?? []).filter((c) => campaignState(c, now) === "live").map((c) => c.id));
});

/** The live campaign for the homepage (the one that ends first when several overlap). */
export const getLiveCampaign = cache(async (): Promise<LiveCampaign | null> => {
  const ids = await liveCampaignIds();
  if (!ids.size) return null;
  const { data } = await db()
    .from("shop_campaigns")
    .select(`${COLS}, coupon:shop_coupons (code, description, is_active), collection:shop_collections (id, slug, name, is_active)`)
    .in("id", [...ids])
    .order("ends_at");
  const c = (data ?? [])[0] as unknown as (CampaignRow & { coupon: { code: string; description: string | null; is_active: boolean } | null; collection: { id: string; slug: string; name: string; is_active: boolean } | null }) | undefined;
  if (!c) return null;
  return {
    id: c.id, name: c.name, theme: c.theme, headline: c.headline || c.name, description: c.description, endsAt: c.ends_at!,
    coupon: c.coupon?.is_active ? { code: c.coupon.code, description: c.coupon.description } : null,
    collection: c.collection?.is_active ? { id: c.collection.id, slug: c.collection.slug, name: c.collection.name } : null,
  };
});

/**
 * A coupon tied to campaigns works only while one of them is live. Returns an error message,
 * or null when the coupon isn't tied to a campaign or a campaign is live.
 */
export async function campaignCouponBlock(couponId: string): Promise<string | null> {
  const { data } = await db().from("shop_campaigns").select("id, is_enabled, starts_at, ends_at").eq("coupon_id", couponId);
  if (!data?.length) return null;
  const live = await liveCampaignIds();
  if (data.some((c) => live.has(c.id))) return null;
  const now = new Date();
  return data.some((c) => campaignState(c, now) === "scheduled") ? "This code isn't active yet." : "This offer has ended.";
}

// ── Admin ──────────────────────────────────────────────────────────────────

export async function listCampaigns() {
  const [{ data }, { data: banners }] = await Promise.all([
    db().from("shop_campaigns").select(COLS).order("created_at", { ascending: false }),
    db().from("shop_banners").select("id, title, placement, campaign_id").order("placement").order("sort_order"),
  ]);
  const now = new Date();
  const live = await liveCampaignIds();
  return {
    campaigns: ((data ?? []) as CampaignRow[]).map((c) => ({
      ...c,
      state: (campaignState(c, now) === "live" && !live.has(c.id) ? "draft" : campaignState(c, now)) as CampaignState,
      bannerIds: (banners ?? []).filter((b) => b.campaign_id === c.id).map((b) => b.id as string),
    })),
    banners: (banners ?? []) as { id: string; title: string; placement: string; campaign_id: string | null }[],
  };
}

const istLocal = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "Pick a date and time");
export const campaignSchema = z
  .object({
    id: z.uuid().nullable().optional(),
    name: z.string().trim().min(1, "Give the campaign a name").max(120),
    slug: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{0,79}$/, "Use lowercase letters, numbers and dashes"),
    theme: z.enum(["dark", "light", "accent"]).default("accent"),
    headline: z.string().trim().max(150).default(""),
    description: z.string().trim().max(600).default(""),
    /** Date-times as typed in the admin, India time. */
    startsAt: istLocal.nullable().optional(),
    endsAt: istLocal.nullable().optional(),
    isEnabled: z.boolean().default(false),
    couponId: z.uuid().nullable().optional(),
    collectionId: z.uuid().nullable().optional(),
    bannerIds: z.array(z.uuid()).max(20).default([]),
  })
  .superRefine((c, ctx) => {
    if (c.isEnabled && (!c.startsAt || !c.endsAt)) ctx.addIssue({ code: "custom", path: ["endsAt"], message: "Set a start and an end date to switch the campaign on" });
    if (c.startsAt && c.endsAt && istToIso(c.endsAt) <= istToIso(c.startsAt)) ctx.addIssue({ code: "custom", path: ["endsAt"], message: "The end must be after the start" });
  });

/** "2026-10-20T00:00" typed in India time → ISO timestamp. */
export const istToIso = (v: string) => new Date(`${v}:00+05:30`).toISOString();
/** ISO timestamp → "2026-10-20T00:00" in India time (for the form). */
export const isoToIst = (v: string | null) => (v ? new Date(Date.parse(v) + 330 * 60_000).toISOString().slice(0, 16) : "");

export async function saveCampaign(input: z.infer<typeof campaignSchema>) {
  const c = campaignSchema.parse(input);
  const row = {
    name: c.name, slug: c.slug, theme: c.theme, headline: c.headline || null, description: c.description || null,
    starts_at: c.startsAt ? istToIso(c.startsAt) : null, ends_at: c.endsAt ? istToIso(c.endsAt) : null,
    is_enabled: c.isEnabled, coupon_id: c.couponId ?? null, collection_id: c.collectionId ?? null,
  };
  const res = c.id
    ? await db().from("shop_campaigns").update(row).eq("id", c.id).select("id").single()
    : await db().from("shop_campaigns").insert(row).select("id").single();
  if (res.error) {
    if (res.error.code === "23505") throw new ShopError("Another campaign already uses this web address (slug).", 422, "slug", { slug: "Already used" });
    throw new ShopError("Couldn't save the campaign.", 500);
  }
  const id = res.data.id as string;
  // Banners: exactly the ones ticked belong to this campaign.
  must(await db().from("shop_banners").update({ campaign_id: null }).eq("campaign_id", id).not("id", "in", `(${c.bannerIds.join(",") || "00000000-0000-0000-0000-000000000000"})`), "unlink banners");
  if (c.bannerIds.length) must(await db().from("shop_banners").update({ campaign_id: id }).in("id", c.bannerIds), "link banners");
  return id;
}

export async function createCampaignFromPreset(preset: CampaignPresetId) {
  if (!CAMPAIGN_PRESETS.some((p) => p.id === preset)) throw new ShopError("Unknown preset.", 422);
  const base = campaignFromPreset(preset);
  for (let i = 0; i < 5; i++) {
    const slug = i ? `${base.slug}-${i + 1}` : base.slug;
    const { data, error } = await db().from("shop_campaigns").insert({ ...base, slug, headline: null, description: null }).select("id").single();
    if (!error) return data.id as string;
    if (error.code !== "23505") break;
  }
  throw new ShopError("Couldn't create the campaign.", 500);
}

/** Deleting a campaign also switches off its banners (so a festival banner can't stay up forever). */
export async function deleteCampaign(id: string) {
  must(await db().from("shop_banners").update({ is_active: false, campaign_id: null }).eq("campaign_id", id), "switch off banners");
  must(await db().from("shop_campaigns").delete().eq("id", id), "delete campaign");
}
