import Link from "next/link";
import { PageTitle } from "@/shop/components/admin/kit";
import { Notice } from "@/shop/components/ui";
import { shopHref } from "@/shop/config";
import { methodShort } from "@/shop/lib/payment";
import { requireAdminPage } from "@/shop/server/auth/admin";
import { getAnalytics } from "@/shop/server/analytics";
import { getSettings } from "@/shop/server/settings";

export const metadata = { title: "Analytics" };
export const dynamic = "force-dynamic";

const RANGES = { "7": "Last 7 days", "30": "Last 30 days", "90": "Last 90 days", "365": "Last 12 months" } as const;
const pct = (n: number, d: number) => (d > 0 ? `${Math.round((n / d) * 1000) / 10}%` : "—");

function Bar({ label, value, max, note }: { label: string; value: number; max: number; note?: string }) {
  return (
    <li className="text-sm">
      <div className="flex justify-between gap-2"><span className="min-w-0 truncate">{label}</span><span className="shrink-0 font-semibold tabular-nums">{value.toLocaleString("en-IN")}{note ? <span className="ml-1 font-normal text-muted">{note}</span> : null}</span></div>
      <div className="mt-1 h-2 rounded-full bg-paper-2"><div className="h-2 rounded-full bg-accent" style={{ width: `${max > 0 ? Math.max(2, (value / max) * 100) : 0}%` }} /></div>
    </li>
  );
}

function Card({ title, children, hint }: { title: string; children: React.ReactNode; hint?: string }) {
  return (
    <section className="card p-5">
      <h2 className="font-bold">{title}</h2>
      {hint && <p className="mt-0.5 text-xs text-muted">{hint}</p>}
      <div className="mt-3">{children}</div>
    </section>
  );
}

const Empty = () => <p className="text-sm text-muted">Nothing in this period yet.</p>;

export default async function AnalyticsAdmin({ searchParams }: { searchParams: Promise<{ range?: string }> }) {
  await requireAdminPage("analytics");
  const sp = await searchParams;
  const days = sp.range && sp.range in RANGES ? Number(sp.range) : 30;
  const to = new Date();
  const from = new Date(to.getTime() - days * 86_400_000);
  const [a, settings] = await Promise.all([getAnalytics(from, to), getSettings()]);
  const f = a.funnel;
  const steps = [["Viewed a product", f.product_view], ["Added to cart", f.add_to_cart], ["Started checkout", f.checkout_start], ["Ordered", f.order]] as const;
  const mixTotal = a.payment_mix.reduce((s, m) => s + m.orders, 0);
  const cod = a.payment_mix.filter((m) => m.method !== "razorpay").reduce((s, m) => s + m.orders, 0);
  return (
    <>
      <PageTitle title="Analytics" subtitle="First-party and privacy-friendly: visitor events only after cookie consent, no personal data." />
      {!settings.production.analyticsEnabled && <div className="mb-4"><Notice tone="warning">Visitor events are switched off (Store settings → Production &amp; shipping labels), so the funnel and searches stay empty. Order figures below still work.</Notice></div>}
      <nav className="mb-6 flex flex-wrap gap-2" aria-label="Period">
        {Object.entries(RANGES).map(([k, v]) => (
          <Link key={k} href={shopHref(`/admin/analytics?range=${k}`)} aria-current={String(days) === k ? "true" : undefined} className={`inline-flex h-9 items-center rounded-full px-4 text-sm font-semibold ${String(days) === k ? "bg-ink-900 text-white" : "border border-line bg-white hover:bg-paper"}`}>{v}</Link>
        ))}
      </nav>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Funnel" hint="Visitor sessions that reached each step (consenting visitors only).">
          <ol className="space-y-3">{steps.map(([l, v], i) => <Bar key={l} label={l} value={v} max={steps[0][1]} note={i ? pct(v, steps[i - 1][1]) : undefined} />)}</ol>
          <p className="mt-3 text-xs text-muted">{a.orders.toLocaleString("en-IN")} orders placed in this period (all customers).</p>
        </Card>
        <Card title="Payment methods" hint={mixTotal ? `Cash on delivery (full or part): ${pct(cod, mixTotal)} · Prepaid: ${pct(mixTotal - cod, mixTotal)}` : undefined}>
          {a.payment_mix.length ? <ul className="space-y-3">{a.payment_mix.map((m) => <Bar key={m.method} label={methodShort(m.method)} value={m.orders} max={mixTotal} note={pct(m.orders, mixTotal)} />)}</ul> : <Empty />}
        </Card>
        <Card title="Top searches">
          {a.top_searches.length ? <ul className="space-y-3">{a.top_searches.map((s) => <Bar key={s.query} label={s.query} value={s.count} max={a.top_searches[0].count} note={s.results != null ? `· ${s.results} results` : undefined} />)}</ul> : <Empty />}
        </Card>
        <Card title="Searches with no results" hint="Ideas for new products or better names.">
          {a.no_results.length ? <ul className="space-y-3">{a.no_results.map((s) => <Bar key={s.query} label={s.query} value={s.count} max={a.no_results[0].count} />)}</ul> : <Empty />}
        </Card>
        <Card title="COD refused or returned, by PIN area" hint="Shipped cash-on-delivery orders that came back or were cancelled after shipping (first 3 PIN digits).">
          {a.cod_by_prefix.length ? <Refusals rows={a.cod_by_prefix} label={(k) => `${k}xxx`} /> : <Empty />}
        </Card>
        <Card title="COD refused or returned, by state">
          {a.cod_by_state.length ? <Refusals rows={a.cod_by_state} label={(k) => k} /> : <Empty />}
        </Card>
        <Card title="Best-selling colours">
          {a.colours.length ? <ul className="space-y-3">{a.colours.map((c) => <Bar key={c.value} label={c.value} value={Number(c.units)} max={Number(a.colours[0].units)} />)}</ul> : <Empty />}
        </Card>
        <Card title="Best-selling sizes">
          {a.sizes.length ? <ul className="space-y-3">{a.sizes.map((c) => <Bar key={c.value} label={c.value} value={Number(c.units)} max={Number(a.sizes[0].units)} />)}</ul> : <Empty />}
        </Card>
        <Card title="Print to dispatch" hint="From the first move to Printing until the order shipped.">
          {a.print_to_dispatch.orders ? (
            <p className="text-3xl font-extrabold">{a.print_to_dispatch.avg_hours != null && a.print_to_dispatch.avg_hours >= 48 ? `${Math.round((a.print_to_dispatch.avg_hours / 24) * 10) / 10} days` : `${a.print_to_dispatch.avg_hours ?? 0} h`}<span className="ml-2 text-sm font-normal text-muted">average over {a.print_to_dispatch.orders} orders</span></p>
          ) : <Empty />}
        </Card>
      </div>
    </>
  );
}

function Refusals({ rows, label }: { rows: { key: string; shipped: number; refused: number }[]; label: (k: string) => string }) {
  return (
    <table className="w-full text-sm">
      <thead><tr className="text-left text-xs uppercase text-muted"><th className="py-1">Area</th><th className="py-1 text-right">Shipped</th><th className="py-1 text-right">Refused</th><th className="py-1 text-right">Rate</th></tr></thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key} className="border-t border-line">
            <td className="py-1.5">{label(r.key)}</td><td className="py-1.5 text-right tabular-nums">{r.shipped}</td><td className="py-1.5 text-right tabular-nums">{r.refused}</td>
            <td className={`py-1.5 text-right font-semibold tabular-nums ${r.shipped >= 3 && r.refused / r.shipped >= 0.25 ? "text-red-700" : ""}`}>{pct(r.refused, r.shipped)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
