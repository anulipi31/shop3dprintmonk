import { ChevronDown } from "lucide-react";
import type { Faq } from "@/shop/lib/support";

/** Phase 7: product FAQ as native disclosure widgets (no JavaScript needed). Text only. */
export function ProductFaq({ faqs }: { faqs: Faq[] }) {
  if (!faqs.length) return null;
  return (
    <section id="faq" aria-labelledby="faq-h" className="mt-16 scroll-mt-40">
      <h2 id="faq-h" className="text-2xl font-bold">Questions & answers</h2>
      <div className="mt-4 divide-y divide-line rounded-[var(--radius-card)] border border-line bg-white">
        {faqs.map((f, i) => (
          <details key={f.id} className="group px-5 py-4" open={i === 0}>
            <summary className="flex cursor-pointer list-none items-start justify-between gap-3 font-semibold">
              <span>{f.question}</span>
              <ChevronDown className="mt-0.5 h-5 w-5 shrink-0 text-muted transition group-open:rotate-180" aria-hidden="true" />
            </summary>
            <div className="mt-2 space-y-2 text-sm text-muted">
              {f.answer.split(/\n{2,}/).map((para, n) => <p key={n} className="whitespace-pre-line">{para}</p>)}
            </div>
          </details>
        ))}
      </div>
    </section>
  );
}
