"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { SHOP_ROUTE } from "@/shop/config";
import { CAMPAIGN_PRESETS, type CampaignPresetId } from "@/shop/lib/marketing";
import { campaignSchema, createCampaignFromPreset, deleteCampaign, saveCampaign } from "../campaigns";
import { db, must } from "../db";
import { adjustPoints } from "../loyalty";
import { deleteLook, saveLook } from "../looks";
import { voidReferral } from "../referrals";
import { adminAction, revalidateStore } from "./action";

/** Phase 5 admin actions: festival campaigns, Shop the look, loyalty points and referrals. */

const uuid = z.uuid();
const presetIds = CAMPAIGN_PRESETS.map((p) => p.id) as [CampaignPresetId, ...CampaignPresetId[]];
const refreshCampaigns = () => {
  revalidatePath(`${SHOP_ROUTE}/admin/campaigns`);
  revalidateStore();
};

// ── Campaigns (Discounts permission: a campaign switches a coupon on and off) ──
export async function saveCampaignAction(input: z.input<typeof campaignSchema>) {
  return adminAction("discounts", "campaign.save", async () => {
    const id = await saveCampaign(campaignSchema.parse(input));
    refreshCampaigns();
    return { message: "Campaign saved.", entity: "campaign", entityId: id, data: id };
  });
}

export async function createCampaignFromPresetAction(preset: string) {
  return adminAction("discounts", "campaign.create_preset", async () => {
    const id = await createCampaignFromPreset(z.enum(presetIds).parse(preset));
    refreshCampaigns();
    return { message: "Campaign created as a draft. Fill it in and switch it on.", entity: "campaign", entityId: id, data: id };
  });
}

export async function deleteCampaignAction(id: string) {
  return adminAction("discounts", "campaign.delete", async () => {
    const cid = uuid.parse(id);
    await deleteCampaign(cid);
    refreshCampaigns();
    return { message: "Campaign deleted. Its banners were switched off.", entity: "campaign", entityId: cid };
  });
}

// ── Shop the look (Content permission) ──
export async function saveLookAction(form: FormData) {
  return adminAction("content", "look.save", async () => {
    const id = await saveLook(form);
    revalidatePath(`${SHOP_ROUTE}/admin/content`);
    revalidateStore();
    return { message: "Look saved.", entity: "look", entityId: id };
  });
}

export async function toggleLookAction(id: string, active: boolean) {
  return adminAction("content", "look.toggle", async () => {
    const lid = uuid.parse(id);
    must(await db().from("shop_looks").update({ is_active: !!active }).eq("id", lid), "toggle look");
    revalidatePath(`${SHOP_ROUTE}/admin/content`);
    revalidateStore();
    return { message: active ? "Look shown." : "Look hidden.", entity: "look", entityId: lid };
  });
}

export async function deleteLookAction(id: string) {
  return adminAction("content", "look.delete", async () => {
    const lid = uuid.parse(id);
    await deleteLook(lid);
    revalidatePath(`${SHOP_ROUTE}/admin/content`);
    revalidateStore();
    return { message: "Look deleted.", entity: "look", entityId: lid };
  });
}

// ── Loyalty points and referrals (Customers permission) ──
const adjustSchema = z.object({ customerId: z.uuid(), points: z.coerce.number().int().refine((n) => n !== 0, "Enter points to add or remove"), note: z.string().trim().min(3, "Say why (shown in the customer's history)").max(300) });

export async function adjustPointsAction(input: z.input<typeof adjustSchema>) {
  return adminAction("customers", "loyalty.adjust", async (admin) => {
    const a = adjustSchema.parse(input);
    const balance = await adjustPoints(a.customerId, a.points, a.note, admin.id);
    revalidatePath(`${SHOP_ROUTE}/admin/customers/${a.customerId}`);
    return { message: `Done. New balance: ${balance} points.`, entity: "customer", entityId: a.customerId, details: { points: a.points, note: a.note } };
  });
}

export async function voidReferralAction(id: string, reason: string) {
  return adminAction("customers", "referral.void", async () => {
    const rid = uuid.parse(id);
    await voidReferral(rid, z.string().trim().max(200).parse(reason ?? ""));
    revalidatePath(`${SHOP_ROUTE}/admin/marketing`);
    return { message: "Referral voided. No reward will be given.", entity: "referral", entityId: rid };
  });
}
