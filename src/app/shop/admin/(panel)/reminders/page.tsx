import Link from "next/link";
import { PageTitle } from "@/shop/components/admin/kit";
import { ReminderManager, type CampaignRow } from "@/shop/components/admin/ReminderManager";
import { shopHref } from "@/shop/config";
import { can, requireAdminPage } from "@/shop/server/auth/admin";
import { db } from "@/shop/server/db";
import { getSettings } from "@/shop/server/settings";

export const metadata = { title: "Reminders" };

/** Occasion campaigns and the "order again" reminder, for customers who opted in. */
export default async function RemindersAdmin() {
  const admin = await requireAdminPage("discounts");
  const [settings, subs, unsubs, { data }] = await Promise.all([
    getSettings(),
    db().from("shop_reminder_subscribers").select("id", { count: "exact", head: true }).is("unsubscribed_at", null),
    db().from("shop_reminder_subscribers").select("id", { count: "exact", head: true }).not("unsubscribed_at", "is", null),
    db().from("shop_reminder_campaigns").select("*").order("occasion_date", { ascending: false }).limit(100),
  ]);
  const s = settings.afterSales;
  const campaigns: CampaignRow[] = (data ?? []).map((c) => ({
    id: c.id, name: c.name, subject: c.subject, message: c.message, occasionDate: c.occasion_date, daysBefore: c.days_before,
    couponCode: c.coupon_code ?? "", linkPath: c.link_path, status: c.status, sentCount: c.sent_count, sentAt: c.sent_at,
  }));
  return (
    <>
      <PageTitle title="Reminders" subtitle="Festival / occasion emails and “order again” reminders, sent only to customers who opted in on their order page." />
      <div className="mb-6 grid gap-3 sm:grid-cols-3">
        <div className="card p-4"><p className="text-xs uppercase text-muted">Subscribed</p><p className="text-2xl font-extrabold">{subs.count ?? 0}</p></div>
        <div className="card p-4"><p className="text-xs uppercase text-muted">Unsubscribed</p><p className="text-2xl font-extrabold">{unsubs.count ?? 0}</p></div>
        <div className="card p-4 text-sm">
          <p className="text-xs uppercase text-muted">Status</p>
          <p className="mt-1">{s.remindersEnabled ? <>On · “Order again” {s.reorderReminderDays > 0 ? `${s.reorderReminderDays} day${s.reorderReminderDays === 1 ? "" : "s"} after delivery` : "off"}</> : <strong>Off</strong>}</p>
          {can(admin.role, "settings") && <Link href={shopHref("/admin/settings")} className="text-xs font-semibold text-accent-ink underline">Store settings → After purchase</Link>}
        </div>
      </div>
      {!s.remindersEnabled && <p className="mb-6 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-950">Reminders are switched off, so nothing is sent and customers don&apos;t see the opt-in. You can still prepare campaigns.</p>}
      <ReminderManager campaigns={campaigns} />
    </>
  );
}
