"use client";

import { useState } from "react";
import { CircleCheck, LoaderCircle, X } from "lucide-react";
import { api, ApiError } from "./api";
import { Notice } from "./ui";

/** "Request bulk quote": creates an enquiry (type bulk) for the team. Loaded only when opened. */
export default function BulkQuoteForm({ productId, variantId, productName, minQty, initialQty, onClose }: { productId: string; variantId: string | null; productName: string; minQty: number; initialQty: number; onClose: () => void }) {
  const [f, setF] = useState({ quantity: String(Math.max(minQty, initialQty)), name: "", email: "", phone: "", company: "", city: "", notes: "", website: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [done, setDone] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setFields({});
    try {
      const r = await api<{ reference: string }>("/bulk-quote", { body: { ...f, productId, variantId, quantity: Number(f.quantity) } });
      setDone(r.reference);
    } catch (err) {
      if (err instanceof ApiError && err.fields) setFields(err.fields);
      setError(err instanceof Error ? err.message : "Couldn't send your request.");
    }
    setBusy(false);
  }

  const input = (k: keyof typeof f, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <div>
      <label htmlFor={`bq-${k}`} className="field-label">{label}</label>
      <input id={`bq-${k}`} className="input" value={f[k]} onChange={set(k)} aria-invalid={!!fields[k]} {...props} />
      {fields[k] && <p className="field-error" role="alert">{fields[k]}</p>}
    </div>
  );

  return (
    <section className="rounded-2xl border border-line bg-white p-4" aria-labelledby="bq-h">
      <div className="mb-3 flex items-start justify-between gap-3">
        <h3 id="bq-h" className="font-bold">Request a bulk quote</h3>
        <button type="button" onClick={onClose} className="rounded-full p-1 text-muted hover:bg-paper" aria-label="Close"><X className="h-4 w-4" /></button>
      </div>
      {done ? (
        <Notice tone="success"><span className="flex items-center gap-2"><CircleCheck className="h-4 w-4" /> Request sent — reference {done}. We&apos;ll email you a quotation soon.</span></Notice>
      ) : (
        <form onSubmit={submit} noValidate className="grid gap-3 sm:grid-cols-2">
          <p className="text-sm text-muted sm:col-span-2">{productName} — from {minQty} pieces. Our team replies with a price, usually within one working day.</p>
          {input("quantity", "Quantity", { type: "number", min: minQty, inputMode: "numeric", required: true })}
          {input("name", "Your name", { autoComplete: "name", required: true, maxLength: 120 })}
          {input("email", "Email", { type: "email", autoComplete: "email", required: true, maxLength: 200 })}
          {input("phone", "Mobile", { type: "tel", autoComplete: "tel", inputMode: "tel", required: true, maxLength: 14 })}
          {input("company", "Company (optional)", { autoComplete: "organization", maxLength: 160 })}
          {input("city", "City", { autoComplete: "address-level2", required: true, maxLength: 80 })}
          <div className="sm:col-span-2">
            <label htmlFor="bq-notes" className="field-label">Details (optional)</label>
            <textarea id="bq-notes" className="input" rows={3} maxLength={1500} value={f.notes} onChange={set("notes")} placeholder="Colours, branding, delivery date…" />
          </div>
          <input type="text" name="website" value={f.website} onChange={set("website")} className="hidden" tabIndex={-1} autoComplete="off" aria-hidden="true" />
          {error && <div className="sm:col-span-2"><Notice tone="danger">{error}</Notice></div>}
          <button type="submit" disabled={busy} className="inline-flex h-12 items-center justify-center gap-2 rounded-full bg-ink-900 px-6 font-semibold text-white hover:bg-ink-700 disabled:opacity-60 sm:col-span-2">
            {busy && <LoaderCircle className="h-4 w-4 animate-spin" />} Send request
          </button>
        </form>
      )}
    </section>
  );
}
