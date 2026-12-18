import "server-only";
import { cache } from "react";
import { z } from "zod";
import { mergeFaqs, type Faq } from "@/shop/lib/support";
import { db, must, ShopError, shopConfigured } from "./db";

/** Product FAQs (Phase 7): per product, or for every product in a category and its sub-categories. */

export const getProductFaqs = cache(async (productId: string, categoryId: string | null): Promise<Faq[]> => {
  if (!shopConfigured()) return [];
  let cats: string[] = [];
  if (categoryId) {
    const { data } = await db().from("shop_categories").select("id, parent_id").eq("id", categoryId).maybeSingle();
    cats = [data?.id, data?.parent_id].filter((x): x is string => !!x);
  }
  const [{ data: prod }, { data: cat }] = await Promise.all([
    db().from("shop_faqs").select("id, question, answer").eq("product_id", productId).eq("is_active", true).order("sort_order").order("created_at"),
    cats.length ? db().from("shop_faqs").select("id, question, answer, category_id").in("category_id", cats).eq("is_active", true).order("sort_order").order("created_at") : Promise.resolve({ data: [] }),
  ]);
  // The product's own category first, then its parent's.
  const catRows = ((cat ?? []) as { id: string; question: string; answer: string; category_id: string }[]).sort((a, b) => cats.indexOf(a.category_id) - cats.indexOf(b.category_id));
  return mergeFaqs(
    ((prod ?? []) as { id: string; question: string; answer: string }[]).map((f) => ({ ...f, scope: "product" as const })),
    catRows.map((f) => ({ id: f.id, question: f.question, answer: f.answer, scope: "category" as const })),
  );
});

export type FaqRow = { id: string; product_id: string | null; category_id: string | null; topic: string | null; question: string; answer: string; sort_order: number; is_active: boolean };

export async function listFaqs(f: { productId?: string; categoryId?: string } = {}) {
  let q = db().from("shop_faqs").select("id, product_id, category_id, topic, question, answer, sort_order, is_active").order("sort_order").order("created_at").limit(500);
  if (f.productId) q = q.eq("product_id", f.productId);
  if (f.categoryId) q = q.eq("category_id", f.categoryId);
  return ((await q).data ?? []) as FaqRow[];
}

export const faqSchema = z
  .object({
    id: z.uuid().nullable().optional(),
    scope: z.enum(["product", "category"]),
    productId: z.uuid().nullable().optional(),
    categoryId: z.uuid().nullable().optional(),
    topic: z.enum(["print_time", "durability", "outdoor", "care", "other"]).nullable().optional(),
    question: z.string().trim().min(3, "Write the question").max(200),
    answer: z.string().trim().min(1, "Write the answer").max(2000),
    sortOrder: z.coerce.number().int().min(0).max(10000).default(100),
    isActive: z.boolean().default(true),
  })
  .superRefine((f, ctx) => {
    if (f.scope === "product" && !f.productId) ctx.addIssue({ code: "custom", path: ["productId"], message: "Pick the product" });
    if (f.scope === "category" && !f.categoryId) ctx.addIssue({ code: "custom", path: ["categoryId"], message: "Pick the category" });
  });

export async function saveFaq(input: z.input<typeof faqSchema>) {
  const f = faqSchema.parse(input);
  const row = {
    product_id: f.scope === "product" ? f.productId : null, category_id: f.scope === "category" ? f.categoryId : null,
    topic: f.topic ?? null, question: f.question, answer: f.answer, sort_order: f.sortOrder, is_active: f.isActive,
  };
  const res = f.id ? await db().from("shop_faqs").update(row).eq("id", f.id).select("id").single() : await db().from("shop_faqs").insert(row).select("id").single();
  if (res.error) throw new ShopError("Couldn't save the question.", 500);
  return res.data.id as string;
}

export async function deleteFaq(id: string) {
  must(await db().from("shop_faqs").delete().eq("id", id), "delete faq");
}
