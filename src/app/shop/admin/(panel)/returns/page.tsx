import Link from "next/link";
import { PageTitle } from "@/shop/components/admin/kit";
import { Badge } from "@/shop/components/ui";
import { shopHref } from "@/shop/config";
import { RETURN_STATUS_LABEL, RETURN_STATUSES, returnReasonLabel, type ReturnStatus } from "@/shop/lib/after-sales";
import { requireAdminPage } from "@/shop/server/auth/admin";
import { db } from "@/shop/server/db";

export const metadata = { title: "Returns" };

const dt = (s: string) => new Date(s).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
const OPEN: ReturnStatus[] = ["requested", "approved", "received"];

/** All return / replacement requests; each opens on its order page where the steps are taken. */
export default async function ReturnsAdmin({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  await requireAdminPage("orders");
  const sp = await searchParams;
  const status = (RETURN_STATUSES as readonly string[]).includes(sp.status ?? "") ? (sp.status as ReturnStatus) : null;
  let q = db()
    .from("shop_returns")
    .select("id, return_number, type, status, reason, created_at, order:shop_orders (id, order_number, customer_name)")
    .order("created_at", { ascending: false })
    .limit(200);
  q = status ? q.eq("status", status) : sp.status === "all" ? q : q.in("status", OPEN);
  const { data } = await q;
  const rows = (data ?? []) as unknown as { id: string; return_number: string; type: string; status: ReturnStatus; reason: string; created_at: string; order: { id: string; order_number: string; customer_name: string } | null }[];
  const tab = (value: string, label: string) => (
    <Link key={value} href={shopHref(`/admin/returns${value ? `?status=${value}` : ""}`)} className={`rounded-full px-3 py-1.5 text-sm font-semibold ${(sp.status ?? "") === value ? "bg-ink-900 text-white" : "border border-line bg-white"}`}>{label}</Link>
  );
  return (
    <>
      <PageTitle title="Returns" subtitle="Return and replacement requests from customers. Open one to approve, refund, replace or restock." />
      <div className="mb-4 flex flex-wrap gap-2">{[tab("", "Open"), ...RETURN_STATUSES.map((s) => tab(s, RETURN_STATUS_LABEL[s])), tab("all", "All")]}</div>
      <div className="card overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm">
          <thead className="text-left text-xs uppercase text-muted"><tr><th className="p-3">Request</th><th className="p-3">Order</th><th className="p-3">Customer</th><th className="p-3">Reason</th><th className="p-3">Status</th><th className="p-3">Requested</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-t border-line">
                <td className="p-3 font-semibold">{r.order ? <Link href={shopHref(`/admin/orders/${r.order.id}`)} className="hover:text-accent-ink">{r.return_number}</Link> : r.return_number}<span className="block text-xs font-normal text-muted">{r.type === "replacement" ? "Replacement" : "Return"}</span></td>
                <td className="p-3 font-mono text-xs">{r.order?.order_number}</td>
                <td className="p-3">{r.order?.customer_name}</td>
                <td className="p-3">{returnReasonLabel(r.reason)}</td>
                <td className="p-3"><Badge tone={r.status === "rejected" ? "danger" : OPEN.includes(r.status) ? "warning" : "success"}>{RETURN_STATUS_LABEL[r.status]}</Badge></td>
                <td className="p-3 text-muted">{dt(r.created_at)}</td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={6} className="p-6 text-center text-muted">No requests here.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
