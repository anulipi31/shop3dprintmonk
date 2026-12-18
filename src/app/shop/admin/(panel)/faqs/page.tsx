import { PageTitle } from "@/shop/components/admin/kit";
import { FaqManager } from "@/shop/components/admin/FaqManager";
import { Notice } from "@/shop/components/ui";
import { shopHref } from "@/shop/config";
import { requireAdminPage } from "@/shop/server/auth/admin";
import { db } from "@/shop/server/db";
import { listFaqs } from "@/shop/server/faqs";
import { getSettings } from "@/shop/server/settings";

export const metadata = { title: "Product FAQs" };
export const dynamic = "force-dynamic";

const uuid = (v?: string) => (v && /^[0-9a-f-]{36}$/i.test(v) ? v : undefined);

export default async function FaqsAdmin({ searchParams }: { searchParams: Promise<{ product?: string; category?: string }> }) {
  await requireAdminPage("products");
  const sp = await searchParams;
  const productId = uuid(sp.product);
  const categoryId = uuid(sp.category);
  const [rows, { data: products }, { data: categories }, settings] = await Promise.all([
    listFaqs({ productId, categoryId }),
    db().from("shop_products").select("id, name").neq("status", "archived").order("name"),
    db().from("shop_categories").select("id, name").order("name"),
    getSettings(),
  ]);
  return (
    <>
      <PageTitle title="Product FAQs" subtitle="Questions shown on product pages (print time, durability, outdoor use, care…). Add them for one product or for a whole category. They're also added to Google's FAQ structured data." />
      {!settings.support.faqEnabled && <div className="mb-4"><Notice tone="warning">FAQs are switched off in Store settings → Help &amp; trust, so they aren&apos;t shown yet.</Notice></div>}
      <form className="mb-4 flex flex-wrap items-end gap-2 text-sm" action={shopHref("/admin/faqs")}>
        <label className="block">Product
          <select name="product" defaultValue={productId ?? ""} className="input mt-1 h-10 py-0 text-sm">
            <option value="">All</option>
            {(products ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        <label className="block">Category
          <select name="category" defaultValue={categoryId ?? ""} className="input mt-1 h-10 py-0 text-sm">
            <option value="">All</option>
            {(categories ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <button className="h-10 rounded-full border border-line px-4 font-semibold">Filter</button>
      </form>
      <FaqManager rows={rows} products={products ?? []} categories={categories ?? []} initial={{ productId, categoryId }} />
    </>
  );
}
