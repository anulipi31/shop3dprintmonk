import "server-only";
import { z } from "zod";
import { generateReference } from "@/lib/reference";
import { hashIp } from "@/lib/rate-limit";
import { shopUrl } from "@/shop/config";
import { bulkQuoteThreshold } from "@/shop/lib/bulk";
import { emailSchema, mobileSchema } from "@/shop/lib/validation";
import { db, ShopError } from "./db";
import { sendBulkQuoteEmails } from "./notifications";
import { getSettings } from "./settings";

const optional = (max: number) => z.string().trim().max(max).optional().nullable().transform((v) => v || null);

export const bulkQuoteSchema = z.object({
  productId: z.uuid(),
  variantId: z.uuid().optional().nullable(),
  quantity: z.number().int().min(2).max(1_000_000),
  name: z.string().trim().min(2, "Enter your name").max(120),
  email: emailSchema,
  phone: mobileSchema,
  company: optional(160),
  city: z.string().trim().min(2, "Enter your city").max(80),
  notes: optional(1500),
  website: z.string().max(200).optional(), // honeypot
});

/**
 * "Request bulk quote" from a product page: stored in the main site's enquiries table
 * (enquiry_type 'bulk') so it lands in the same quote workflow, then emailed to the team.
 */
export async function requestBulkQuote(raw: unknown, ip: string, userAgent: string | null) {
  const q = bulkQuoteSchema.parse(raw);
  if (q.website) throw new ShopError("Request rejected.", 400);
  const settings = await getSettings();
  const { data: p } = await db().from("shop_products").select("id, slug, name, status, print_technology, material, bulk_quote_min_qty").eq("id", q.productId).maybeSingle();
  if (!p || p.status !== "active") throw new ShopError("This product is no longer available.", 404);
  const min = bulkQuoteThreshold(p.bulk_quote_min_qty, settings.storefront.bulkQuoteMinQty);
  if (!min) throw new ShopError("Bulk quotes aren't available for this product.", 404);
  if (q.quantity < min) throw new ShopError(`Bulk quotes start at ${min} pieces.`, 422, "quantity", { quantity: `At least ${min}` });
  let variant: string | null = null;
  if (q.variantId) {
    const { data: v } = await db().from("shop_variants").select("title, sku").eq("id", q.variantId).eq("product_id", p.id).maybeSingle();
    if (v && v.title !== "Default") variant = `${v.title} (${v.sku})`;
  }
  const ipHash = hashIp(ip);
  const { count } = await db().from("enquiries").select("id", { count: "exact", head: true }).eq("ip_hash", ipHash).gte("created_at", new Date(Date.now() - 3_600_000).toISOString());
  if ((count ?? 0) >= 8) throw new ShopError("We've received several requests from your network recently. Please contact us directly.", 429);

  const product = variant ? `${p.name} — ${variant}` : p.name;
  const tech = p.print_technology === "sla" ? "sla" : "fdm";
  let reference = "";
  for (let attempt = 0; attempt < 4 && !reference; attempt++) {
    const ref = generateReference();
    const { error } = await db().from("enquiries").insert({
      reference: ref, enquiry_type: "bulk", full_name: q.name, company: q.company, email: q.email, phone: q.phone, city: q.city,
      customer_type: q.company ? "business" : "individual", project_title: `Bulk order: ${product}`.slice(0, 200), technology: tech, material: p.material ?? null,
      quantity: q.quantity, notes: [`Shop product: ${shopUrl(`/products/${p.slug}`)}`, q.notes].filter(Boolean).join("\n\n"), permission_confirmed: true,
      quote_mode: "manual", ip_hash: ipHash, user_agent: userAgent?.slice(0, 300) ?? null,
    });
    if (!error) reference = ref;
    else if (error.code !== "23505") {
      console.error("[shop] bulk quote insert failed:", error.code, error.message);
      throw new ShopError("We couldn't send your request. Please try again or contact us.", 500);
    }
  }
  if (!reference) throw new ShopError("We couldn't send your request. Please try again.", 500);
  await sendBulkQuoteEmails({ reference, product, quantity: q.quantity, name: q.name, email: q.email, phone: q.phone, company: q.company, city: q.city, notes: q.notes, productUrl: shopUrl(`/products/${p.slug}`) })
    .catch((e) => console.error("[shop] bulk quote email failed:", e));
  return { reference };
}
