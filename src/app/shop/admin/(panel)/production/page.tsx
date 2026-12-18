import { PageTitle } from "@/shop/components/admin/kit";
import { ProductionBoard } from "@/shop/components/admin/ProductionBoard";
import { Notice } from "@/shop/components/ui";
import { shopHref } from "@/shop/config";
import type { DueFilter } from "@/shop/lib/production";
import { can, requireAdminPage } from "@/shop/server/auth/admin";
import { boardOptions, getBoard } from "@/shop/server/production";

export const metadata = { title: "Production" };
export const dynamic = "force-dynamic";

const DUE: Record<string, string> = { "": "Any due date", overdue: "Overdue", today: "Due today or earlier", week: "Due within 7 days" };

/** Print-farm queue: To print → Printing → Finishing → QC → Packed. */
export default async function ProductionAdmin({ searchParams }: { searchParams: Promise<{ printer?: string; material?: string; due?: string; order?: string; denied?: string }> }) {
  const admin = await requireAdminPage("production");
  const sp = await searchParams;
  const due = (Object.keys(DUE).includes(sp.due ?? "") ? sp.due : "") as DueFilter;
  const printer = /^[0-9a-f-]{36}$|^none$/.test(sp.printer ?? "") ? sp.printer : undefined;
  const material = sp.material && sp.material.length <= 40 ? sp.material : undefined;
  const [cards, options, all] = await Promise.all([getBoard({ printer, material, due }), boardOptions(), getBoard()]);
  const materials = [...new Set([...all.flatMap((c) => c.items.map((i) => i.material)), ...options.spools.map((s) => s.material)].filter(Boolean) as string[])].sort();
  const focus = /^[0-9a-f-]{36}$/.test(sp.order ?? "") ? sp.order! : null;
  const ids = cards.map((c) => c.id).join(",");
  return (
    <>
      <PageTitle
        title="Production"
        subtitle="Drag orders between columns (or use the buttons). Moving an order updates its status and history."
        actions={cards.length ? (
          <span className="flex flex-wrap gap-2">
            <a href={shopHref(`/admin/api/production/jobsheet?ids=${ids}&size=a5`)} target="_blank" rel="noopener" className="inline-flex h-10 items-center rounded-full bg-ink-900 px-4 text-sm font-semibold text-white">Job sheets A5 ({cards.length})</a>
            <a href={shopHref(`/admin/api/production/jobsheet?ids=${ids}&size=a4`)} target="_blank" rel="noopener" className="inline-flex h-10 items-center rounded-full border border-line px-4 text-sm font-semibold">A4</a>
          </span>
        ) : null}
      />
      {sp.denied && <div className="mb-4"><Notice tone="warning">Your role doesn&apos;t have access to that section.</Notice></div>}
      <form className="mb-4 flex flex-wrap items-end gap-2 text-sm" action={shopHref("/admin/production")}>
        <label className="block">Printer
          <select name="printer" defaultValue={printer ?? ""} className="input mt-1 h-10 py-0 text-sm">
            <option value="">All printers</option>
            <option value="none">Not assigned</option>
            {options.printers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        <label className="block">Material
          <select name="material" defaultValue={material ?? ""} className="input mt-1 h-10 py-0 text-sm">
            <option value="">All materials</option>
            {materials.map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
        </label>
        <label className="block">Due
          <select name="due" defaultValue={due} className="input mt-1 h-10 py-0 text-sm">
            {Object.entries(DUE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        <button className="h-10 rounded-full border border-line px-4 font-semibold">Filter</button>
        {(printer || material || due) && <a href={shopHref("/admin/production")} className="h-10 px-2 leading-10 text-accent-ink underline">Clear</a>}
      </form>
      {focus && !cards.some((c) => c.id === focus) && <div className="mb-4"><Notice tone="info">That order isn&apos;t in production (it may have shipped, or a filter hides it).</Notice></div>}
      <ProductionBoard cards={cards} options={options} canOpenOrders={can(admin.role, "orders")} focus={focus} />
    </>
  );
}
