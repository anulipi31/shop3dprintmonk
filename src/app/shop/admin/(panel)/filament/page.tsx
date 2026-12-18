import { PageTitle } from "@/shop/components/admin/kit";
import { PrinterManager, SpoolManager, UsageEditor } from "@/shop/components/admin/FilamentAdmin";
import { Badge } from "@/shop/components/ui";
import { can, requireAdminPage } from "@/shop/server/auth/admin";
import { affectedVariants, spoolIsLow } from "@/shop/lib/production";
import { listSpools, recentMovements, variantUsage } from "@/shop/server/filament";
import { boardOptions } from "@/shop/server/production";

export const metadata = { title: "Filament" };
export const dynamic = "force-dynamic";

export default async function FilamentAdmin() {
  const admin = await requireAdminPage("filament");
  const [spools, usage, moves, { printers }] = await Promise.all([listSpools(), variantUsage(), recentMovements(25), boardOptions()]);
  const low = spools.filter((s) => s.is_active && spoolIsLow(s));
  const affected = affectedVariants(usage, spools);
  // Spool costs are prices: hidden from the production role.
  const canSeeCost = can(admin.role, "inventory");
  const safeSpools = canSeeCost ? spools : spools.map((s) => ({ ...s, cost: null }));
  return (
    <>
      <PageTitle title="Filament & printers" subtitle="Spools, low-stock alerts, which products use each colour, and the printers on the farm." />
      {(low.length > 0 || affected.length > 0) && (
        <section className="mb-6 rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-950" aria-labelledby="low-h">
          <h2 id="low-h" className="font-bold">Running low</h2>
          {low.length > 0 && <p className="mt-1">{low.map((s) => `${s.material} ${s.colour} (${s.weight_left_g} g)`).join(" · ")}</p>}
          {affected.length > 0 && (
            <>
              <p className="mt-2 font-semibold">Products affected</p>
              <ul className="mt-1 list-inside list-disc">
                {affected.slice(0, 30).map(({ variant: v, reason }) => <li key={v.id}>{v.product} — {v.title} <span className="text-xs">({v.filament_material} {v.filament_colour}: {reason === "low" ? "only low spools" : "no spool"})</span></li>)}
              </ul>
            </>
          )}
        </section>
      )}
      <div className="space-y-10">
        <section><h2 className="mb-3 text-lg font-bold">Spools</h2><SpoolManager spools={safeSpools} canSeeCost={canSeeCost} /></section>
        <section><h2 className="mb-3 text-lg font-bold">Printers</h2><PrinterManager printers={printers} /></section>
        <section>
          <h2 className="text-lg font-bold">Material usage</h2>
          <p className="mb-3 text-sm text-muted">What each variant is printed in, and grams per unit. Used for low-stock warnings and, when switched on in Store settings, to take filament off the spool when printing starts.</p>
          <UsageEditor rows={usage} />
        </section>
        <section>
          <h2 className="mb-3 text-lg font-bold">Recent spool changes</h2>
          <ul className="card divide-y divide-line text-sm">
            {moves.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 p-3">
                <span><strong>{m.spool ? `${m.spool.material} ${m.spool.colour}` : "Spool"}</strong> · {m.reason}{m.order ? ` · ${m.order.order_number}` : ""}<span className="block text-xs text-muted">{new Date(m.created_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} · {m.actor}</span></span>
                <Badge tone={Number(m.delta_g) < 0 ? "warning" : "success"}>{Number(m.delta_g) > 0 ? "+" : ""}{Number(m.delta_g)} g → {Number(m.weight_after_g)} g</Badge>
              </li>
            ))}
            {!moves.length && <li className="p-4 text-muted">No changes yet.</li>}
          </ul>
        </section>
      </div>
    </>
  );
}
