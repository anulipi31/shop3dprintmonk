import Link from "next/link";
import { Download } from "lucide-react";
import { PageTitle } from "@/shop/components/admin/kit";
import { Badge } from "@/shop/components/ui";
import { shopHref } from "@/shop/config";
import { requireAdminPage } from "@/shop/server/auth/admin";
import { db } from "@/shop/server/db";
import { formatINR } from "@/shop/lib/money";

export const metadata = { title: "Customers" };

type SP = { q?: string; filter?: string; page?: string; view?: string };

/** Tabs: registered accounts, and buyers who ordered without one. */
function Tabs({ view }: { view: "accounts" | "guests" }) {
  const tab = (id: "accounts" | "guests", label: string) => (
    <Link href={shopHref(id === "guests" ? "/admin/customers?view=guests" : "/admin/customers")} aria-current={view === id ? "page" : undefined}
      className={`inline-flex h-10 items-center rounded-full px-4 text-sm font-semibold ${view === id ? "bg-ink-900 text-white" : "border border-line bg-white"}`}>{label}</Link>
  );
  return <nav aria-label="Customer lists" className="mb-4 flex flex-wrap gap-2">{tab("accounts", "Registered")}{tab("guests", "Guest buyers")}</nav>;
}

type GuestRow = { email: string; full_name: string; phone: string; orders: number; spent: number; last_order_at: string; has_account: boolean; total_count: number };

async function GuestBuyers({ sp }: { sp: SP }) {
  const page = Math.max(1, Math.min(1000, Number(sp.page) || 1));
  const term = sp.q?.trim().slice(0, 100) ?? "";
  const { data, error } = await db().rpc("shop_guest_buyers", { p_search: term, p_limit: 50, p_offset: (page - 1) * 50 });
  if (error) console.error("[shop] guest buyers failed:", error.message);
  const rows = (data ?? []) as GuestRow[];
  const total = Number(rows[0]?.total_count ?? 0);
  const pageHref = (n: number) => shopHref(`/admin/customers?view=guests&page=${n}${term ? `&q=${encodeURIComponent(term)}` : ""}`);
  return (
    <>
      <PageTitle title="Customers" subtitle={`${total} guest buyers (ordered without an account)`} />
      <Tabs view="guests" />
      <p className="mb-4 max-w-3xl text-sm text-muted">
        Guests see their orders through the private link in each order email and on Track my order. When a guest signs up or signs in with the same email
        (once the email is verified), these orders move to their account automatically.
      </p>
      <form className="mb-4 flex flex-wrap gap-2" method="get">
        <input type="hidden" name="view" value="guests" />
        <input name="q" defaultValue={term} placeholder="Name, email or phone" className="input h-10 w-72 max-w-full py-0 text-sm" />
        <button className="h-10 rounded-full bg-ink-900 px-5 text-sm font-semibold text-white">Search</button>
      </form>
      <div className="card overflow-x-auto">
        <table className="w-full min-w-[720px] text-sm">
          <thead className="bg-paper text-left text-xs uppercase text-muted"><tr><th className="p-3">Buyer</th><th className="p-3">Phone</th><th className="p-3">Orders</th><th className="p-3">Spent</th><th className="p-3">Last order</th></tr></thead>
          <tbody>
            {rows.map((g) => (
              <tr key={g.email} className="border-t border-line">
                <td className="p-3">
                  <Link href={shopHref(`/admin/orders?q=${encodeURIComponent(g.email)}`)} className="font-semibold hover:text-accent-ink">{g.full_name}</Link>
                  <span className="block text-xs text-muted">{g.email}</span>
                  {g.has_account && <Badge className="mt-1">Has an account, not verified yet</Badge>}
                </td>
                <td className="p-3 text-muted">{g.phone}</td>
                <td className="p-3"><Link href={shopHref(`/admin/orders?q=${encodeURIComponent(g.email)}`)} className="font-semibold text-accent-ink hover:underline">{g.orders}</Link></td>
                <td className="p-3">{formatINR(g.spent)}</td>
                <td className="p-3 text-muted">{new Date(g.last_order_at).toLocaleDateString("en-IN")}</td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={5} className="p-8 text-center text-muted">{error ? "Couldn't load guest buyers. Re-run supabase/shop-schema.sql in Supabase." : "No guest buyers found."}</td></tr>}
          </tbody>
        </table>
      </div>
      {total > 50 && (
        <div className="mt-4 flex items-center gap-3 text-sm">
          {page > 1 && <Link href={pageHref(page - 1)} className="font-semibold text-accent-ink hover:underline">← Previous</Link>}
          <span className="text-muted">Page {page} of {Math.ceil(total / 50)}</span>
          {page * 50 < total && <Link href={pageHref(page + 1)} className="font-semibold text-accent-ink hover:underline">Next →</Link>}
        </div>
      )}
    </>
  );
}

export default async function CustomersAdmin({ searchParams }: { searchParams: Promise<SP> }) {
  await requireAdminPage("customers");
  const sp = await searchParams;
  if (sp.view === "guests") return <GuestBuyers sp={sp} />;
  const page = Math.max(1, Number(sp.page) || 1);
  let q = db().from("shop_customers").select("id, email, full_name, phone, status, email_verified_at, created_at, deletion_requested_at, last_login_at", { count: "exact" }).neq("status", "deleted").order("created_at", { ascending: false }).range((page - 1) * 50, page * 50 - 1);
  const term = sp.q?.trim().replace(/[%,()*"\\]/g, "");
  if (term) q = q.or(`email.ilike.%${term}%,full_name.ilike.%${term}%,phone.ilike.%${term.replace(/\D/g, "") || term}%`);
  if (sp.filter === "deletion") q = q.not("deletion_requested_at", "is", null);
  if (sp.filter === "suspended") q = q.eq("status", "suspended");
  const { data, count } = await q;
  return (
    <>
      <PageTitle
        title="Customers"
        subtitle={`${count ?? 0} registered customers`}
        actions={<>
          <a href={shopHref("/admin/api/export?kind=customers")} className="inline-flex h-10 items-center gap-2 rounded-full border border-line bg-white px-4 text-sm font-semibold"><Download className="h-4 w-4" /> Customers CSV</a>
          <a href={shopHref("/admin/api/export?kind=newsletter")} className="inline-flex h-10 items-center gap-2 rounded-full border border-line bg-white px-4 text-sm font-semibold"><Download className="h-4 w-4" /> Newsletter CSV</a>
        </>}
      />
      <Tabs view="accounts" />
      <form className="mb-4 flex flex-wrap gap-2" method="get">
        <input name="q" defaultValue={sp.q} placeholder="Name, email or phone" className="input h-10 w-72 py-0 text-sm" />
        <select name="filter" defaultValue={sp.filter ?? ""} className="input h-10 w-56 py-0 text-sm"><option value="">All</option><option value="deletion">Deletion requested</option><option value="suspended">Suspended</option></select>
        <button className="h-10 rounded-full bg-ink-900 px-5 text-sm font-semibold text-white">Search</button>
      </form>
      <div className="card overflow-x-auto">
        <table className="w-full min-w-[720px] text-sm">
          <thead className="bg-paper text-left text-xs uppercase text-muted"><tr><th className="p-3">Customer</th><th className="p-3">Phone</th><th className="p-3">Joined</th><th className="p-3">Last sign-in</th><th className="p-3">Status</th></tr></thead>
          <tbody>
            {(data ?? []).map((c) => (
              <tr key={c.id} className="border-t border-line">
                <td className="p-3"><Link href={shopHref(`/admin/customers/${c.id}`)} className="font-semibold hover:text-accent-ink">{c.full_name}</Link><span className="block text-xs text-muted">{c.email}</span></td>
                <td className="p-3 text-muted">{c.phone ?? "—"}</td>
                <td className="p-3 text-muted">{new Date(c.created_at).toLocaleDateString("en-IN")}</td>
                <td className="p-3 text-muted">{c.last_login_at ? new Date(c.last_login_at).toLocaleDateString("en-IN") : "—"}</td>
                <td className="p-3 space-x-1"><Badge tone={c.status === "active" ? "success" : "danger"}>{c.status}</Badge>{!c.email_verified_at && <Badge>Unverified</Badge>}{c.deletion_requested_at && <Badge tone="warning">Deletion requested</Badge>}</td>
              </tr>
            ))}
            {!data?.length && <tr><td colSpan={5} className="p-8 text-center text-muted">No customers found.</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
