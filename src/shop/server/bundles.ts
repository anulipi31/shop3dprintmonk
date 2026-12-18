import "server-only";
import { z } from "zod";
import { parseCustomizationOptions } from "@/shop/lib/customization";
import type { BundleRule } from "@/shop/lib/pricing";
import { db, must, ShopError, shopConfigured } from "./db";

/**
 * "Frequently bought together" bundles: 2–5 variants with a discount (₹ per complete bundle or
 * % of the bundle's value). The discount itself is applied only in computeTotals(), when every
 * item is in the cart, so prices can't be influenced from the browser.
 */

type BundleRow = {
  id: string; name: string; description: string | null; discount_type: "percent" | "fixed"; discount_value: number; is_active: boolean; sort_order: number;
  items: { variant_id: string; quantity: number; sort_order: number }[];
};

const toRule = (b: BundleRow): BundleRule => ({
  id: b.id,
  name: b.name,
  type: b.discount_type,
  value: Number(b.discount_value),
  items: b.items.slice().sort((x, y) => x.sort_order - y.sort_order).map((i) => ({ variantId: i.variant_id, quantity: i.quantity })),
});

/** Active bundles that contain any of these variants (pricing input for the cart). */
export async function bundlesForVariants(variantIds: string[]): Promise<BundleRule[]> {
  const ids = [...new Set(variantIds.filter(Boolean))];
  if (!ids.length || !shopConfigured()) return [];
  const { data: hits } = await db().from("shop_bundle_items").select("bundle_id").in("variant_id", ids.slice(0, 200));
  const bundleIds = [...new Set((hits ?? []).map((h) => h.bundle_id as string))];
  if (!bundleIds.length) return [];
  const { data } = await db()
    .from("shop_bundles")
    .select("id, name, description, discount_type, discount_value, is_active, sort_order, items:shop_bundle_items (variant_id, quantity, sort_order)")
    .in("id", bundleIds)
    .eq("is_active", true)
    .order("sort_order");
  return ((data ?? []) as BundleRow[]).filter((b) => b.items.length >= 2).map(toRule);
}

export type BundleItemView = {
  variantId: string; productId: string; slug: string; name: string; variantTitle: string; imageUrl: string | null; quantity: number; unitPrice: number; available: boolean;
};
export type BundleView = { id: string; name: string; description: string | null; type: "percent" | "fixed"; value: number; items: BundleItemView[]; total: number; discount: number };

type ItemDetailRow = {
  variant_id: string; quantity: number; sort_order: number;
  variant: { id: string; title: string; price: number; sale_price: number | null; stock: number; track_inventory: boolean; is_active: boolean;
    product: { id: string; slug: string; name: string; status: string; publish_at: string | null; images: { url: string; sort_order: number }[] } | null } | null;
};

/** Bundles shown on a product page (every item must be published and in stock to be offered). */
export async function bundlesForProduct(productId: string): Promise<BundleView[]> {
  if (!shopConfigured()) return [];
  const { data: vs } = await db().from("shop_variants").select("id").eq("product_id", productId);
  const variantIds = (vs ?? []).map((v) => v.id as string);
  if (!variantIds.length) return [];
  const { data: hits } = await db().from("shop_bundle_items").select("bundle_id").in("variant_id", variantIds);
  const bundleIds = [...new Set((hits ?? []).map((h) => h.bundle_id as string))];
  if (!bundleIds.length) return [];
  const { data } = await db()
    .from("shop_bundles")
    .select(`id, name, description, discount_type, discount_value, sort_order,
      items:shop_bundle_items (variant_id, quantity, sort_order,
        variant:shop_variants (id, title, price, sale_price, stock, track_inventory, is_active,
          product:shop_products (id, slug, name, status, publish_at, images:shop_product_images (url, sort_order))))`)
    .in("id", bundleIds)
    .eq("is_active", true)
    .order("sort_order");
  const now = Date.now();
  const out: BundleView[] = [];
  for (const b of (data ?? []) as unknown as (Omit<BundleRow, "items"> & { items: ItemDetailRow[] })[]) {
    const items: BundleItemView[] = [];
    let ok = b.items.length >= 2;
    for (const it of b.items.slice().sort((x, y) => x.sort_order - y.sort_order)) {
      const v = it.variant;
      const p = v?.product;
      const published = !!p && p.status === "active" && (!p.publish_at || Date.parse(p.publish_at) <= now);
      if (!v || !p || !v.is_active || !published) { ok = false; break; }
      const sale = v.sale_price != null && Number(v.sale_price) < Number(v.price) ? Number(v.sale_price) : null;
      items.push({
        variantId: v.id, productId: p.id, slug: p.slug, name: p.name, variantTitle: v.title === "Default" ? "" : v.title,
        imageUrl: p.images?.slice().sort((x, y) => x.sort_order - y.sort_order)[0]?.url ?? null,
        quantity: it.quantity, unitPrice: sale ?? Number(v.price), available: !v.track_inventory || v.stock >= it.quantity,
      });
    }
    if (!ok || !items.every((i) => i.available)) continue;
    const total = Math.round(items.reduce((s, i) => s + i.unitPrice * i.quantity, 0) * 100) / 100;
    const value = Number(b.discount_value);
    const discount = Math.round(Math.min(total, b.discount_type === "percent" ? (total * Math.min(value, 90)) / 100 : value) * 100) / 100;
    out.push({ id: b.id, name: b.name, description: b.description, type: b.discount_type, value, items, total, discount });
  }
  return out;
}

/** The variants to add for "Add all to cart". */
export async function bundleVariants(bundleId: string) {
  const { data } = await db().from("shop_bundles").select("id, is_active, items:shop_bundle_items (variant_id, quantity, sort_order)").eq("id", bundleId).maybeSingle();
  const b = data as { is_active: boolean; items: { variant_id: string; quantity: number; sort_order: number }[] } | null;
  if (!b || !b.is_active || b.items.length < 2) throw new ShopError("This bundle is no longer available.", 404);
  return b.items.slice().sort((x, y) => x.sort_order - y.sort_order).map((i) => ({ variantId: i.variant_id, quantity: i.quantity }));
}

// ── Admin ─────────────────────────────────────────────────────────────────
export const bundleInputSchema = z
  .object({
    id: z.uuid().nullable().optional(),
    name: z.string().trim().min(2, "Enter a name").max(80),
    description: z.string().trim().max(300).nullable().optional().transform((v) => v || null),
    discountType: z.enum(["percent", "fixed"]),
    discountValue: z.coerce.number().min(0).max(100000),
    isActive: z.boolean().default(true),
    sortOrder: z.coerce.number().int().min(0).max(10000).default(100),
    items: z.array(z.object({ variantId: z.uuid(), quantity: z.coerce.number().int().min(1).max(10).default(1) })).min(2, "A bundle needs 2–5 items").max(5, "A bundle needs 2–5 items"),
  })
  .superRefine((b, ctx) => {
    if (b.discountType === "percent" && b.discountValue > 90) ctx.addIssue({ code: "custom", path: ["discountValue"], message: "At most 90%" });
    if (new Set(b.items.map((i) => i.variantId)).size !== b.items.length) ctx.addIssue({ code: "custom", path: ["items"], message: "Each item can be in the bundle once" });
  });

export async function saveBundle(raw: unknown) {
  const b = bundleInputSchema.parse(raw);
  const { data: vs } = await db().from("shop_variants").select("id, product:shop_products (name, customization)").in("id", b.items.map((i) => i.variantId));
  const found = (vs ?? []) as unknown as { id: string; product: { name: string; customization: unknown } | null }[];
  if (found.length !== b.items.length) throw new ShopError("One of the items no longer exists.", 422, "items", { items: "One of the items no longer exists" });
  // "Add all to cart" can't ask for personalisation, so required personalisation can't be bundled.
  const needsInput = found.find((v) => parseCustomizationOptions(v.product?.customization).some((o) => o.required));
  if (needsInput) throw new ShopError(`“${needsInput.product?.name}” needs personalisation, so it can't be in a bundle.`, 422, "items", { items: "Items with required personalisation can't be bundled" });

  const row = { name: b.name, description: b.description, discount_type: b.discountType, discount_value: b.discountValue, is_active: b.isActive, sort_order: b.sortOrder, updated_at: new Date().toISOString() };
  const saved = b.id ? await db().from("shop_bundles").update(row).eq("id", b.id).select("id").single() : await db().from("shop_bundles").insert(row).select("id").single();
  const id = must(saved, "save bundle").id as string;
  must(await db().from("shop_bundle_items").delete().eq("bundle_id", id), "bundle items");
  must(await db().from("shop_bundle_items").insert(b.items.map((i, n) => ({ bundle_id: id, variant_id: i.variantId, quantity: i.quantity, sort_order: n }))), "bundle items");
  return id;
}

export async function deleteBundle(id: string) {
  must(await db().from("shop_bundles").delete().eq("id", id), "delete bundle");
}

export type AdminBundleRow = { id: string; name: string; description: string | null; discountType: "percent" | "fixed"; discountValue: number; isActive: boolean; sortOrder: number; items: { variantId: string; quantity: number; label: string }[] };

export async function listBundlesAdmin(): Promise<AdminBundleRow[]> {
  const { data } = await db()
    .from("shop_bundles")
    .select("id, name, description, discount_type, discount_value, is_active, sort_order, items:shop_bundle_items (variant_id, quantity, sort_order, variant:shop_variants (sku, title, product:shop_products (name)))")
    .order("sort_order");
  return ((data ?? []) as unknown as (Omit<BundleRow, "items"> & { items: { variant_id: string; quantity: number; sort_order: number; variant: { sku: string; title: string; product: { name: string } | null } | null }[] })[]).map((b) => ({
    id: b.id, name: b.name, description: b.description, discountType: b.discount_type, discountValue: Number(b.discount_value), isActive: b.is_active, sortOrder: b.sort_order,
    items: b.items.slice().sort((x, y) => x.sort_order - y.sort_order).map((i) => ({ variantId: i.variant_id, quantity: i.quantity, label: i.variant ? `${i.variant.product?.name ?? "?"}${i.variant.title !== "Default" ? ` — ${i.variant.title}` : ""} (${i.variant.sku})` : "Deleted item" })),
  }));
}

/** Variant picker options for the bundle editor. */
export async function variantOptionsAdmin() {
  const { data } = await db().from("shop_variants").select("id, sku, title, is_active, product:shop_products (name, status)").eq("is_active", true).order("sku").limit(2000);
  return ((data ?? []) as unknown as { id: string; sku: string; title: string; product: { name: string; status: string } | null }[])
    .filter((v) => v.product && v.product.status !== "archived")
    .map((v) => ({ id: v.id, label: `${v.product!.name}${v.title !== "Default" ? ` — ${v.title}` : ""} (${v.sku})` }));
}
