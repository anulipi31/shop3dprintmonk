"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { LoaderCircle, ShieldCheck } from "lucide-react";
import { api, ApiError } from "./api";
import { AddressFields, emptyAddress, type AddressValue } from "./checkout/AddressFields";
import { payWithRazorpay } from "./checkout/razorpay";
import { Notice } from "./ui";

type PlaceResult = { orderNumber: string; accessKey: string; redirect: string; payment: Parameters<typeof payWithRazorpay>[0] | null };

/** Address + pay for a quote pay link. Items and price are fixed on the server. */
export function PayLinkForm({ token, name, phone, gstInvoice }: { token: string; name: string; phone: string; gstInvoice: boolean }) {
  const router = useRouter();
  const [idemKey] = useState(() => crypto.randomUUID());
  const [ship, setShip] = useState<AddressValue>({ ...emptyAddress(), fullName: name, phone });
  const [billSame, setBillSame] = useState(true);
  const [bill, setBill] = useState<AddressValue>(emptyAddress());
  const [wantGst, setWantGst] = useState(false);
  const [gstin, setGstin] = useState("");
  const [businessName, setBusinessName] = useState("");
  const [terms, setTerms] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setErrors({});
    try {
      const r = await api<PlaceResult>("/pay", {
        body: {
          token, idempotencyKey: idemKey, shippingAddress: ship, billingSameAsShipping: billSame, billingAddress: billSame ? null : bill,
          gstin: wantGst ? gstin : null, businessName: wantGst ? businessName : null, acceptTerms: terms,
        },
      });
      if (!r.payment) return router.push(r.redirect);
      const outcome = await payWithRazorpay(r.payment);
      if (outcome.status === "paid") return router.push(outcome.redirect);
      if (outcome.status === "pending") return router.push(r.redirect);
      setError(outcome.status === "failed" ? outcome.message : "Payment was not completed. You can try again.");
    } catch (err) {
      if (err instanceof ApiError && err.fields) setErrors(err.fields);
      setError(err instanceof Error ? err.message : "Couldn't start the payment.");
    }
    setBusy(false);
  }

  return (
    <form onSubmit={submit} noValidate className="space-y-5">
      <section className="card p-5" aria-labelledby="pl-ship">
        <h2 id="pl-ship" className="mb-4 font-bold">Delivery address</h2>
        <AddressFields value={ship} onChange={setShip} errors={errors} prefix="shippingAddress" />
        <label className="mt-4 flex items-center gap-2 text-sm"><input type="checkbox" checked={billSame} onChange={(e) => setBillSame(e.target.checked)} className="h-4 w-4" /> Billing address is the same</label>
        {!billSame && <div className="mt-4"><AddressFields value={bill} onChange={setBill} errors={errors} prefix="billingAddress" /></div>}
        {gstInvoice && (
          <div className="mt-4">
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={wantGst} onChange={(e) => setWantGst(e.target.checked)} className="h-4 w-4" /> I need a GST invoice</label>
            {wantGst && (
              <div className="mt-3 grid gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="pl-gstin" className="field-label">GSTIN</label>
                  <input id="pl-gstin" className="input uppercase" value={gstin} onChange={(e) => setGstin(e.target.value.toUpperCase())} maxLength={15} aria-invalid={!!errors.gstin} />
                  {errors.gstin && <p className="field-error" role="alert">{errors.gstin}</p>}
                </div>
                <div>
                  <label htmlFor="pl-biz" className="field-label">Business name</label>
                  <input id="pl-biz" className="input" value={businessName} onChange={(e) => setBusinessName(e.target.value)} maxLength={160} aria-invalid={!!errors.businessName} />
                  {errors.businessName && <p className="field-error" role="alert">{errors.businessName}</p>}
                </div>
              </div>
            )}
          </div>
        )}
      </section>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" checked={terms} onChange={(e) => setTerms(e.target.checked)} className="mt-0.5 h-4 w-4" aria-invalid={!!errors.acceptTerms} />
        <span>I agree to the terms and confirm the items and price above.</span>
      </label>
      {errors.acceptTerms && <p className="field-error" role="alert">{errors.acceptTerms}</p>}
      {error && <Notice tone="danger">{error}</Notice>}
      <button type="submit" disabled={busy} className="inline-flex h-13 w-full items-center justify-center gap-2 rounded-full bg-accent font-semibold text-ink-950 hover:bg-accent-soft disabled:opacity-60">
        {busy && <LoaderCircle className="h-5 w-5 animate-spin" />} Pay securely
      </button>
      <p className="flex items-center justify-center gap-2 text-xs text-muted"><ShieldCheck className="h-4 w-4" /> UPI, cards, net banking and wallets — secured by Razorpay.</p>
    </form>
  );
}
