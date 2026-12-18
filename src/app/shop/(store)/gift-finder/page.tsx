import Link from "next/link";
import { notFound } from "next/navigation";
import { Gift } from "lucide-react";
import { shopHref } from "@/shop/config";
import { ProductGrid } from "@/shop/components/ProductCard";
import { GIFT_BUDGETS, giftQs, parseGiftParams } from "@/shop/lib/gift-finder";
import { shopMetadata } from "@/shop/seo";
import { findGifts } from "@/shop/server/catalog";
import { getSettings } from "@/shop/server/settings";

export const metadata = shopMetadata({
  title: "Gift finder — 3D printed gift ideas",
  description: "Find a 3D printed gift by who it's for, the occasion and your budget. Personalised gifts printed in Delhi and delivered across India.",
  path: "/gift-finder",
});

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function GiftFinder({ searchParams }: Props) {
  const sp = await searchParams; // read first: the page depends on the query, so it is rendered per request
  const sf = (await getSettings()).storefront;
  if (!sf.giftFinderEnabled) notFound();
  const q = parseGiftParams(sp, { recipients: sf.giftRecipients, occasions: sf.giftOccasions });
  const results = await findGifts(q);
  const cur = { recipient: q.recipient, occasion: q.occasion, budget: q.budget?.id ?? null };
  const href = (patch: Partial<typeof cur>) => `${shopHref("/gift-finder")}${giftQs({ ...cur, ...patch })}`;

  const group = ({ label, options, active, k }: { label: string; options: { value: string; label: string }[]; active: string | null; k: keyof typeof cur }) => (
    <fieldset>
      <legend className="text-sm font-semibold">{label}</legend>
      <ul className="mt-2 flex flex-wrap gap-2">
        <li><Link href={href({ [k]: null })} aria-current={!active ? "true" : undefined} className={`inline-flex h-10 items-center rounded-full border px-4 text-sm ${!active ? "border-ink-900 bg-ink-900 text-white" : "border-line bg-white hover:border-ink-300"}`}>Any</Link></li>
        {options.map((o) => (
          <li key={o.value}>
            <Link href={href({ [k]: o.value })} aria-current={active === o.value ? "true" : undefined} rel="nofollow" className={`inline-flex h-10 items-center rounded-full border px-4 text-sm ${active === o.value ? "border-ink-900 bg-ink-900 text-white" : "border-line bg-white hover:border-ink-300"}`}>{o.label}</Link>
          </li>
        ))}
      </ul>
    </fieldset>
  );

  return (
    <div className="container-x py-8 lg:py-10">
      <header className="max-w-3xl">
        <p className="eyebrow inline-flex items-center gap-1.5"><Gift className="h-4 w-4" aria-hidden="true" /> Gift finder</p>
        <h1 className="h-section mt-2">Find the right gift</h1>
        <p className="lead mt-3">Tell us who it&apos;s for, the occasion and your budget — we&apos;ll show gifts that fit. Most can be personalised with a name or message.</p>
      </header>

      <div className="mt-8 space-y-5 rounded-[var(--radius-card)] border border-line bg-white p-4 sm:p-6">
        {group({ label: "Who is it for?", k: "recipient", active: cur.recipient, options: sf.giftRecipients.map((r) => ({ value: r, label: r })) })}
        {group({ label: "Occasion", k: "occasion", active: cur.occasion, options: sf.giftOccasions.map((o) => ({ value: o, label: o })) })}
        {group({ label: "Budget", k: "budget", active: cur.budget, options: GIFT_BUDGETS.map((b) => ({ value: b.id, label: b.label })) })}
      </div>

      <section aria-labelledby="gift-results" className="mt-10">
        <h2 id="gift-results" className="text-xl font-bold">
          {results.length ? `${results.length}${results.length === 24 ? "+" : ""} gift idea${results.length === 1 ? "" : "s"}` : "No exact matches"}
          {(q.recipient || q.occasion || q.budget) && <span className="font-normal text-muted"> · {[q.recipient && `for ${q.recipient}`, q.occasion, q.budget?.label].filter(Boolean).join(" · ")}</span>}
        </h2>
        {results.length ? (
          <div className="mt-6"><ProductGrid products={results} /></div>
        ) : (
          <p className="mt-3 text-muted">
            Try another budget or choose “Any”, or <Link href={shopHref("/products")} className="font-semibold text-accent-ink underline">browse all products</Link>.
          </p>
        )}
      </section>
    </div>
  );
}
