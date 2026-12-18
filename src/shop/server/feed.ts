import "server-only";
import { feedXml, type FeedProduct } from "@/shop/lib/feed";
import { shopUrl } from "@/shop/config";
import { db } from "./db";
import { enabledMethods } from "./shipping";
import { getSettings } from "./settings";

/** Builds the Google Merchant feed from published products (Phase 8). */
export async function buildGoogleFeed(): Promise<string | null> {
  const settings = await getSettings();
  if (!settings.app.googleFeedEnabled) return null;
  const now = new Date();
  const { data } = await db()
    .from("shop_products")
    .select("id, slug, name, short_description, description, seo_description, material, publish_at, category:shop_categories (name, parent:shop_categories (name)), images:shop_product_images (url, sort_order), variants:shop_variants (id, sku, title, options, price, sale_price, stock, track_inventory, weight_g, gtin, is_active, sort_order)")
    .eq("status", "active")
    .order("created_at")
    .limit(5000);
  type Row = {
    id: string; slug: string; name: string; short_description: string | null; description: string | null; seo_description: string | null; material: string | null; publish_at: string | null;
    category: { name: string; parent: { name: string } | null } | null; images: { url: string; sort_order: number }[];
    variants: { id: string; sku: string; title: string; options: Record<string, string>; price: number; sale_price: number | null; stock: number; track_inventory: boolean; weight_g: number | null; gtin: string | null; is_active: boolean; sort_order: number }[];
  };
  const products: FeedProduct[] = ((data ?? []) as unknown as Row[])
    .filter((p) => !p.publish_at || new Date(p.publish_at) <= now)
    .map((p) => ({
      id: p.id, slug: p.slug, name: p.name, description: p.description || p.short_description || p.seo_description, material: p.material,
      category: p.category ? [p.category.parent?.name, p.category.name].filter(Boolean).join(" > ") : null,
      images: (p.images ?? []).sort((a, b) => a.sort_order - b.sort_order).map((i) => i.url).filter((u) => /^https:\/\//.test(u)),
      variants: (p.variants ?? []).filter((v) => v.is_active).sort((a, b) => a.sort_order - b.sort_order).map((v) => ({
        id: v.id, sku: v.sku, title: v.title, options: v.options ?? {}, price: Number(v.price), salePrice: v.sale_price == null ? null : Number(v.sale_price),
        available: !v.track_inventory || v.stock > 0, weightG: v.weight_g == null ? null : Number(v.weight_g), gtin: v.gtin,
      })),
    }))
    .filter((p) => p.variants.length > 0);
  const method = enabledMethods(settings)[0] ?? null;
  return feedXml(products, {
    shopUrl, brand: settings.app.feedBrand || settings.store.name || "3D PRINTMONK", googleCategory: settings.app.feedGoogleCategory, title: settings.store.name || "3D PRINTMONK Shop",
    shipping: method ? { label: method.label, rate: method.rate, freeAbove: method.freeAbove } : null,
  });
}
