import Link from "next/link";
import { PageTitle } from "@/shop/components/admin/kit";
import { VoidReferral } from "@/shop/components/admin/MarketingAdmin";
import { Badge } from "@/shop/components/ui";
import { shopHref } from "@/shop/config";
import { formatINR } from "@/shop/lib/money";
import { can, requireAdminPage } from "@/shop/server/auth/admin";
import { db } from "@/shop/server/db";
import { loyaltyOverview } from "@/shop/server/loyalty";
import { getSettings } from "@/shop/server/settings";

export const metadata = { title: "Points & referrals" };

type RefRow = {
  id: string; code: string; status: "pending" | "rewarded" | "void"; friend_email: string | null; friend_discount: number; reward_amount: number | null; reward_coupon: string | null;
  void_reason: string | null; created_at: string; order_id: string;
  referrer: { id: string; full_name: string; email: string } | null; order: { order_number: string; status: string } | null;
};
const TONE = { pending: "info", rewarded: "success", void: "neutral" } as const;

export default async function MarketingAdmin() {
  const admin = await requireAdminPage("customers");
  const [settings, overview, { data }] = await Promise.all([
    getSettings(),
    loyaltyOverview(),
    db()
      .from("shop_referrals")
      .select("id, code, status, friend_email, friend_discount, reward_amount, reward_coupon, void_reason, created_at, order_id, referrer:shop_customers!shop_referrals_referrer_id_fkey (id, full_name, email), order:shop_orders (order_number, status)")
      .order("created_at", { ascending: false })
      .limit(200),
  ]);
  const s = settings.marketing;
  const refs = (data ?? []) as unknown as RefRow[];
  const rewarded = refs.filter((r) => r.status === "rewarded");
  return (
    <>
      <PageTitle title="Points & referrals" subtitle="Loyalty points across all customers, and every referred order. Adjust one customer's points from their customer page." />
      <div className="mb-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="card p-4"><p className="text-xs uppercase text-muted">Loyalty points</p><p className="text-lg font-bold">{s.loyaltyEnabled ? "On" : "Off"}</p></div>
        <div className="card p-4"><p className="text-xs uppercase text-muted">Points outstanding</p><p className="text-2xl font-extrabold">{overview.outstanding.toLocaleString("en-IN")}</p><p className="text-xs text-muted">worth {formatINR(overview.outstanding * s.loyaltyPointValue)}</p></div>
        <div className="card p-4"><p className="text-xs uppercase text-muted">Earned / redeemed</p><p className="text-2xl font-extrabold">{overview.earned.toLocaleString("en-IN")} / {overview.redeemed.toLocaleString("en-IN")}</p></div>
        <div className="card p-4"><p className="text-xs uppercase text-muted">Referrals</p><p className="text-lg font-bold">{s.referralsEnabled ? "On" : "Off"}</p><p className="text-xs text-muted">{rewarded.length} rewarded · {formatINR(rewarded.reduce((t, r) => t + Number(r.reward_amount ?? 0), 0))}</p></div>
      </div>
      {can(admin.role, "settings") && <p className="mb-4 text-sm"><Link href={shopHref("/admin/settings")} className="font-semibold text-accent-ink underline">Store settings → Loyalty & marketing</Link> sets the amounts and switches these on.</p>}
      <section className="card overflow-x-auto p-5">
        <h2 className="font-bold">Referred orders</h2>
        <table className="mt-3 w-full min-w-[640px] text-sm">
          <thead><tr className="text-left text-xs uppercase text-muted"><th className="py-2">Date</th><th>Referrer</th><th>Friend&apos;s order</th><th>Friend got</th><th>Status</th><th /></tr></thead>
          <tbody>
            {refs.map((r) => (
              <tr key={r.id} className="border-t border-line align-top">
                <td className="py-2.5">{new Date(r.created_at).toLocaleDateString("en-IN")}</td>
                <td className="py-2.5">{r.referrer ? <Link href={shopHref(`/admin/customers/${r.referrer.id}`)} className="font-semibold hover:text-accent-ink">{r.referrer.full_name}</Link> : "—"}<p className="font-mono text-xs text-muted">{r.code}</p></td>
                <td className="py-2.5">{r.order ? <Link href={shopHref(`/admin/orders/${r.order_id}`)} className="font-mono font-semibold hover:text-accent-ink">{r.order.order_number}</Link> : "—"}<p className="text-xs text-muted">{r.friend_email}</p></td>
                <td className="py-2.5">{formatINR(r.friend_discount)}</td>
                <td className="py-2.5"><Badge tone={TONE[r.status]}>{r.status}</Badge>{r.status === "rewarded" && <p className="text-xs text-muted">{formatINR(r.reward_amount ?? 0)} · {r.reward_coupon}</p>}{r.status === "void" && r.void_reason && <p className="text-xs text-muted">{r.void_reason}</p>}</td>
                <td className="py-2.5 text-right">{r.status === "pending" && <VoidReferral id={r.id} />}</td>
              </tr>
            ))}
            {!refs.length && <tr><td colSpan={6} className="py-6 text-center text-muted">No referred orders yet.</td></tr>}
          </tbody>
        </table>
        <p className="mt-3 text-xs text-muted">A referral is rewarded by the daily job once the friend&apos;s order is delivered and the return window ({settings.afterSales.returnWindowDays} days) has passed without a return. Cancelled, refunded or returned orders are voided automatically.</p>
      </section>
    </>
  );
}
