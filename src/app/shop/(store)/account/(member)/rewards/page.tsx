import { redirect } from "next/navigation";
import { Gift, Sparkles } from "lucide-react";
import { ShareReferral } from "@/shop/components/account/ShareReferral";
import { shopHref } from "@/shop/config";
import { formatINR } from "@/shop/lib/money";
import { noIndex } from "@/shop/seo";
import { getCustomer } from "@/shop/server/auth/customer";
import { pointsHistory } from "@/shop/server/loyalty";
import { getReferralCode, myReferrals, referralLink } from "@/shop/server/referrals";
import { getSettings } from "@/shop/server/settings";

export const metadata = noIndex("Rewards");
export const dynamic = "force-dynamic";

const KIND: Record<string, string> = { earn: "Earned", redeem: "Used", restore: "Given back", reverse: "Taken back", expire: "Expired", adjust: "Adjustment" };
const day = (d: string) => new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });

export default async function RewardsPage() {
  const customer = await getCustomer();
  if (!customer) redirect(shopHref("/account/login?next=/account/rewards"));
  const m = (await getSettings()).marketing;
  if (!m.loyaltyEnabled && !m.referralsEnabled) redirect(shopHref("/account"));
  const [points, code, refs] = await Promise.all([
    m.loyaltyEnabled ? pointsHistory(customer.id) : null,
    m.referralsEnabled ? getReferralCode({ id: customer.id, fullName: customer.fullName }) : null,
    m.referralsEnabled ? myReferrals(customer.id) : null,
  ]);
  return (
    <div className="space-y-6">
      <h1 className="h-section">Rewards</h1>

      {points && (
        <section className="card p-6" aria-labelledby="points-h">
          <h2 id="points-h" className="flex items-center gap-2 text-lg font-bold"><Sparkles className="h-5 w-5 text-accent-ink" aria-hidden="true" /> Loyalty points</h2>
          <p className="mt-3 text-4xl font-extrabold">{points.balance} <span className="text-base font-semibold text-muted">points · worth {formatINR(points.balance * m.loyaltyPointValue)}</span></p>
          {points.expiring.points > 0 && points.expiring.by && <p className="mt-1 text-sm text-warning">{points.expiring.points} points expire on {day(points.expiring.by)}.</p>}
          <ul className="mt-4 grid gap-2 text-sm text-muted sm:grid-cols-3">
            <li className="rounded-xl bg-paper p-3">Earn <strong className="text-ink-900">{m.loyaltyEarnPer100} points per ₹100</strong> when your order is delivered.</li>
            <li className="rounded-xl bg-paper p-3">Use them at checkout: 1 point = <strong className="text-ink-900">{formatINR(m.loyaltyPointValue)}</strong>, up to {m.loyaltyMaxRedeemPercent}% of an order (from {m.loyaltyMinRedeemPoints} points).</li>
            <li className="rounded-xl bg-paper p-3">{m.loyaltyExpiryDays > 0 ? `Points last ${m.loyaltyExpiryDays} days.` : "Points don't expire."} Refunded orders lose their points.</li>
          </ul>
          {points.rows.length > 0 ? (
            <div className="mt-5">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">History</h3>
              <ul className="mt-1 divide-y divide-line text-sm">
                {points.rows.map((r) => (
                  <li key={r.id} className="flex items-start justify-between gap-3 py-2.5">
                    <span className="min-w-0">
                      <span className="block font-medium">{KIND[r.kind] ?? r.kind}</span>
                      <span className="block break-words text-xs text-muted">{day(r.created_at)}{r.note ? ` · ${r.note}` : ""}</span>
                    </span>
                    <span className={`shrink-0 font-semibold tabular-nums ${r.points > 0 ? "text-success" : ""}`}>{r.points > 0 ? `+${r.points}` : r.points}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="mt-4 text-sm text-muted">No points yet — they&apos;re added when your next order is delivered.</p>
          )}
        </section>
      )}

      {code && refs && (
        <section className="card p-6" aria-labelledby="ref-h">
          <h2 id="ref-h" className="flex items-center gap-2 text-lg font-bold"><Gift className="h-5 w-5 text-accent-ink" aria-hidden="true" /> Invite friends</h2>
          <p className="mt-2 text-sm text-muted">
            Your friend gets <strong className="text-ink-900">{formatINR(m.referralFriendDiscount)} off</strong> their first order{m.referralFriendMinOrder > 0 ? ` over ${formatINR(m.referralFriendMinOrder)}` : ""}. You get <strong className="text-ink-900">{formatINR(m.referralReward)}</strong> to spend once their order is delivered and kept.
          </p>
          {code.is_active ? (
            <div className="mt-4">
              <ShareReferral link={referralLink(code.code)} code={code.code} message={`Here's ${formatINR(m.referralFriendDiscount)} off your first order at 3D PRINTMONK:`} />
            </div>
          ) : (
            <p className="mt-4 text-sm text-warning">Your referral link is paused. Contact us if you think this is a mistake.</p>
          )}
          <div className="mt-5 grid grid-cols-2 gap-3 text-sm">
            <div className="rounded-xl bg-paper p-3"><span className="block text-2xl font-extrabold">{refs.pending}</span> on the way</div>
            <div className="rounded-xl bg-paper p-3"><span className="block text-2xl font-extrabold">{refs.rewarded.length}</span> rewards earned</div>
          </div>
          {refs.rewarded.length > 0 && (
            <ul className="mt-3 space-y-1 text-sm">
              {refs.rewarded.map((r, i) => <li key={i}>{formatINR(r.amount)} · code <span className="font-mono font-semibold">{r.code}</span> <span className="text-muted">({day(r.at)})</span></li>)}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
