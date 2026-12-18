import "server-only";
import { z } from "zod";
import { colourOf } from "@/shop/lib/production";
import { db, must, ShopError } from "./db";

/** Filament spools, printers and what each variant is printed in (Phase 6). */

export type SpoolRow = {
  id: string; material: string; colour: string; brand: string | null; weight_total_g: number; weight_left_g: number; cost: number | null;
  low_threshold_g: number; low_alert_sent_at: string | null; is_active: boolean; notes: string | null; created_at: string;
};

const num = (v: unknown) => (v == null ? null : Number(v));

export async function listSpools() {
  const { data } = await db().from("shop_filament_spools").select("*").order("is_active", { ascending: false }).order("material").order("colour");
  return ((data ?? []) as SpoolRow[]).map((s) => ({ ...s, weight_total_g: Number(s.weight_total_g), weight_left_g: Number(s.weight_left_g), low_threshold_g: Number(s.low_threshold_g), cost: num(s.cost) }));
}

export async function recentMovements(limit = 30) {
  const { data } = await db()
    .from("shop_filament_movements")
    .select("id, delta_g, weight_after_g, reason, actor, created_at, spool:shop_filament_spools (material, colour), order:shop_orders (order_number)")
    .order("created_at", { ascending: false })
    .limit(limit);
  return (data ?? []) as unknown as { id: string; delta_g: number; weight_after_g: number; reason: string; actor: string; created_at: string; spool: { material: string; colour: string } | null; order: { order_number: string } | null }[];
}

export type VariantUsage = {
  id: string; productId: string; product: string; title: string; sku: string; productMaterial: string | null; optionColour: string | null;
  filament_material: string | null; filament_colour: string | null; filament_grams: number | null;
};

/** Active variants with the material they're printed in (product material / colour option as suggestions). */
export async function variantUsage(): Promise<VariantUsage[]> {
  const { data } = await db()
    .from("shop_variants")
    .select("id, product_id, title, sku, options, filament_material, filament_colour, filament_grams, product:shop_products (name, material, status)")
    .eq("is_active", true)
    .order("product_id")
    .limit(2000);
  return ((data ?? []) as unknown as { id: string; product_id: string; title: string; sku: string; options: Record<string, unknown>; filament_material: string | null; filament_colour: string | null; filament_grams: number | null; product: { name: string; material: string | null; status: string } | null }[])
    .filter((v) => v.product && v.product.status !== "archived")
    .map((v) => ({
      id: v.id, productId: v.product_id, product: v.product!.name, title: v.title, sku: v.sku, productMaterial: v.product!.material, optionColour: colourOf(v.options),
      filament_material: v.filament_material, filament_colour: v.filament_colour, filament_grams: num(v.filament_grams),
    }))
    .sort((a, b) => a.product.localeCompare(b.product) || a.title.localeCompare(b.title));
}

export const spoolSchema = z.object({
  id: z.uuid().nullable().optional(),
  material: z.string().trim().min(1, "Material, e.g. PLA").max(40),
  colour: z.string().trim().min(1, "Colour").max(40),
  brand: z.string().trim().max(60).default(""),
  weightTotalG: z.coerce.number().positive("Spool weight in grams").max(100000),
  weightLeftG: z.coerce.number().min(0).max(100000).nullable().optional(),
  cost: z.coerce.number().min(0).max(1_000_000).nullable().optional(),
  lowThresholdG: z.coerce.number().min(0).max(100000).default(150),
  isActive: z.boolean().default(true),
  notes: z.string().trim().max(300).default(""),
});

/** New spools start full; editing never changes the weight left (use an adjustment, which is logged). */
export async function saveSpool(input: z.input<typeof spoolSchema>, actor: string) {
  const s = spoolSchema.parse(input);
  const row = { material: s.material, colour: s.colour, brand: s.brand || null, weight_total_g: s.weightTotalG, cost: s.cost ?? null, low_threshold_g: s.lowThresholdG, is_active: s.isActive, notes: s.notes || null };
  if (s.id) {
    must(await db().from("shop_filament_spools").update(row).eq("id", s.id), "save spool");
    return s.id;
  }
  const left = Math.min(s.weightLeftG ?? s.weightTotalG, s.weightTotalG);
  const { data, error } = await db().from("shop_filament_spools").insert({ ...row, weight_left_g: left }).select("id").single();
  if (error) throw new ShopError("Couldn't save the spool.", 500);
  must(await db().from("shop_filament_movements").insert({ spool_id: data.id, delta_g: left, weight_after_g: left, reason: "New spool", actor }), "log spool");
  return data.id as string;
}

export async function adjustSpool(spoolId: string, delta: number, reason: string, actor: string) {
  const { data, error } = await db().rpc("shop_filament_adjust", { p_spool: spoolId, p_delta: delta, p_reason: reason, p_actor: actor });
  if (error) {
    if (error.message.includes("SHOP_FILAMENT_NEGATIVE")) throw new ShopError(`Only ${error.message.split(":")[1] ?? 0} g left on this spool.`, 422);
    throw new ShopError("Couldn't adjust the spool.", 500);
  }
  return Number(data);
}

export const usageSchema = z.array(z.object({
  id: z.uuid(),
  material: z.string().trim().max(40).default(""),
  colour: z.string().trim().max(40).default(""),
  grams: z.union([z.literal(""), z.coerce.number().min(0).max(100000)]).nullable().optional(),
})).max(500);

export async function saveVariantUsage(input: z.input<typeof usageSchema>) {
  const rows = usageSchema.parse(input);
  for (const r of rows) {
    must(await db().from("shop_variants").update({ filament_material: r.material || null, filament_colour: r.colour || null, filament_grams: r.grams === "" || r.grams == null ? null : r.grams }).eq("id", r.id), "save usage");
  }
  return rows.length;
}

export const printerSchema = z.object({
  id: z.uuid().nullable().optional(),
  name: z.string().trim().min(1, "Name the printer").max(60),
  model: z.string().trim().max(80).default(""),
  isActive: z.boolean().default(true),
});

export async function savePrinter(input: z.input<typeof printerSchema>) {
  const p = printerSchema.parse(input);
  const row = { name: p.name, model: p.model || null, is_active: p.isActive };
  const res = p.id ? await db().from("shop_printers").update(row).eq("id", p.id).select("id").single() : await db().from("shop_printers").insert(row).select("id").single();
  if (res.error) {
    if (res.error.code === "23505") throw new ShopError("Another printer already has this name.", 422, "name", { name: "Already used" });
    throw new ShopError("Couldn't save the printer.", 500);
  }
  return res.data.id as string;
}
