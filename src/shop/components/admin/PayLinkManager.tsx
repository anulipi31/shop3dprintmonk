"use client";

import Link from "next/link";
import { useState } from "react";
import { Copy, Plus, RefreshCw, Trash2, XCircle } from "lucide-react";
import { shopHref } from "@/shop/config";
import { formatINR, round2 } from "@/shop/lib/money";
import { cancelPayLinkAction, createPayLinkAction, rotatePayLinkAction } from "@/shop/server/admin/pay-link-actions";
import { Badge } from "../ui";
import { Btn, F, inputCls, ResultNote, Toggle, useAdminAction } from "./kit";

type Row = { id: string; reference: string; customer: string; email: string; total: number; validUntil: string; state: "active" | "expired" | "used" | "cancelled"; order: string | null; orderId: string | null; items: number };
type Enquiry = { reference: string; name: string; email: string; phone: string; title: string; quantity: number; quoted: number | null };
type Item = { description: string; quantity: string; unitPrice: string; gstRate: string; hsnCode: string };

const TONE = { active: "success", used: "info", expired: "neutral", cancelled: "neutral" } as const;
const day = (s: string) => new Date(s).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });

/** Admin: create, copy, re-issue and cancel quote pay links. Prices are typed here by the team, never by customers. */
export function PayLinkManager({ rows, enquiries, defaultGst, pricesIncludeTax }: { rows: Row[]; enquiries: Enquiry[]; defaultGst: number; pricesIncludeTax: boolean }) {
  const a = useAdminAction();
  const blankItem = (): Item => ({ description: "", quantity: "1", unitPrice: "", gstRate: String(defaultGst), hsnCode: "" });
  const blank = () => ({ customerName: "", email: "", phone: "", enquiryReference: "", items: [blankItem()], shippingAmount: "0", validDays: "7", note: "", sendEmail: true });
  const [f, setF] = useState(blank);
  const [shown, setShown] = useState<{ url: string; reference: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const setItem = (i: number, patch: Partial<Item>) => setF((x) => ({ ...x, items: x.items.map((it, n) => (n === i ? { ...it, ...patch } : it)) }));
  const itemsTotal = round2(f.items.reduce((s, i) => s + (Number(i.unitPrice) || 0) * (Number(i.quantity) || 0), 0));

  function prefill(ref: string) {
    const e = enquiries.find((x) => x.reference === ref);
    if (!e) return setF((x) => ({ ...x, enquiryReference: ref }));
    setF((x) => ({
      ...x, enquiryReference: e.reference, customerName: e.name, email: e.email, phone: e.phone,
      items: [{ description: e.title.slice(0, 200), quantity: String(e.quantity || 1), unitPrice: e.quoted && e.quantity ? String(round2(e.quoted / e.quantity)) : "", gstRate: String(defaultGst), hsnCode: "" }],
    }));
  }

  const show = (r: { ok: boolean; data?: unknown }) => {
    if (r.ok && r.data) {
      setShown(r.data as { url: string; reference: string });
      setCopied(false);
    }
  };

  return (
    <div className="grid items-start gap-6 xl:grid-cols-[1fr_460px]">
      <div className="space-y-4">
        {shown && (
          <div className="card space-y-2 border-accent p-4">
            <p className="text-sm font-semibold">Link for {shown.reference} — shown only once</p>
            <div className="flex gap-2">
              <input readOnly value={shown.url} className={`${inputCls} font-mono text-xs`} onFocus={(e) => e.target.select()} aria-label="Pay link" />
              <Btn variant="outline" onClick={() => navigator.clipboard?.writeText(shown.url).then(() => setCopied(true))}><Copy className="h-4 w-4" /> {copied ? "Copied" : "Copy"}</Btn>
            </div>
            <p className="text-xs text-muted">Send it to the customer yourself (WhatsApp / email). Lost it? Use “New link” to re-issue; the old one stops working.</p>
          </div>
        )}
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[620px] text-sm">
            <thead className="bg-paper text-left text-xs uppercase text-muted"><tr><th className="p-3">Link</th><th className="p-3">Customer</th><th className="p-3 text-right">Total</th><th className="p-3">Status</th><th className="p-3" /></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-t border-line align-top">
                  <td className="p-3 font-mono text-xs">{r.reference}<span className="block font-sans text-muted">{r.items} item{r.items === 1 ? "" : "s"} · until {day(r.validUntil)}</span></td>
                  <td className="p-3">{r.customer}<span className="block text-xs text-muted">{r.email}</span></td>
                  <td className="p-3 text-right font-semibold">{formatINR(r.total)}</td>
                  <td className="p-3">
                    <Badge tone={TONE[r.state]}>{r.state === "used" ? "Paid" : r.state[0].toUpperCase() + r.state.slice(1)}</Badge>
                    {r.order && r.orderId && <Link href={shopHref(`/admin/orders/${r.orderId}`)} className="mt-1 block text-xs font-semibold text-accent-ink underline">{r.order}</Link>}
                  </td>
                  <td className="p-3 text-right whitespace-nowrap">
                    {r.state === "active" && (
                      <>
                        <button type="button" className="mr-3 text-muted hover:text-text" aria-label={`New link for ${r.reference}`} title="New link (old one stops working)" onClick={() => a.run(() => rotatePayLinkAction(r.id, false), { confirm: `Issue a new link for ${r.reference}? The current link will stop working.`, onOk: show })}><RefreshCw className="h-4 w-4" /></button>
                        <button type="button" className="text-muted hover:text-danger" aria-label={`Cancel ${r.reference}`} onClick={() => a.run(() => cancelPayLinkAction(r.id), { confirm: `Cancel ${r.reference}? The customer won't be able to pay it.` })}><XCircle className="h-4 w-4" /></button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
              {!rows.length && <tr><td colSpan={5} className="p-8 text-center text-muted">No pay links yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      <form className="card space-y-3 p-5" onSubmit={(e) => {
        e.preventDefault();
        a.run(
          () => createPayLinkAction({
            ...f,
            enquiryReference: f.enquiryReference || null,
            shippingAmount: Number(f.shippingAmount) || 0,
            validDays: Number(f.validDays) || 7,
            items: f.items.map((i) => ({ description: i.description, quantity: Number(i.quantity), unitPrice: Number(i.unitPrice), gstRate: Number(i.gstRate), hsnCode: i.hsnCode || null })),
          }),
          { onOk: (r) => { show(r); setF(blank()); } },
        );
      }}>
        <h2 className="font-bold">New pay link</h2>
        <ResultNote result={a.result} />
        {enquiries.length > 0 && (
          <F label="Start from an enquiry (optional)">
            <select className={inputCls} value={f.enquiryReference} onChange={(e) => prefill(e.target.value)}>
              <option value="">—</option>
              {enquiries.map((e) => <option key={e.reference} value={e.reference}>{e.reference} · {e.name} · {e.title.slice(0, 40)}</option>)}
            </select>
          </F>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <F label="Customer name" error={a.fields.customerName}><input className={inputCls} maxLength={120} value={f.customerName} onChange={(e) => setF({ ...f, customerName: e.target.value })} required /></F>
          <F label="Mobile" error={a.fields.phone}><input className={inputCls} inputMode="tel" maxLength={14} value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} required /></F>
          <F label="Email" error={a.fields.email} className="sm:col-span-2"><input className={inputCls} type="email" maxLength={200} value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} required /></F>
        </div>
        <fieldset className="space-y-2">
          <legend className="field-label">Items ({pricesIncludeTax ? "prices incl. GST" : "prices excl. GST"})</legend>
          {f.items.map((it, i) => (
            <div key={i} className="space-y-2 rounded-xl border border-line p-3">
              <F label="Description" error={a.fields[`items.${i}.description`]}><input className={inputCls} maxLength={200} value={it.description} onChange={(e) => setItem(i, { description: e.target.value })} required /></F>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <F label="Qty" error={a.fields[`items.${i}.quantity`]}><input className={inputCls} type="number" min={1} value={it.quantity} onChange={(e) => setItem(i, { quantity: e.target.value })} required /></F>
                <F label="Unit ₹" error={a.fields[`items.${i}.unitPrice`]}><input className={inputCls} type="number" min={0.01} step="0.01" value={it.unitPrice} onChange={(e) => setItem(i, { unitPrice: e.target.value })} required /></F>
                <F label="GST %"><input className={inputCls} type="number" min={0} max={28} value={it.gstRate} onChange={(e) => setItem(i, { gstRate: e.target.value })} /></F>
                <F label="HSN"><input className={inputCls} maxLength={12} value={it.hsnCode} onChange={(e) => setItem(i, { hsnCode: e.target.value })} /></F>
              </div>
              {f.items.length > 1 && <button type="button" className="inline-flex items-center gap-1 text-xs text-muted hover:text-danger" onClick={() => setF((x) => ({ ...x, items: x.items.filter((_, n) => n !== i) }))}><Trash2 className="h-3.5 w-3.5" /> Remove item</button>}
            </div>
          ))}
          {f.items.length < 30 && <Btn variant="outline" onClick={() => setF((x) => ({ ...x, items: [...x.items, blankItem()] }))}><Plus className="h-4 w-4" /> Add item</Btn>}
        </fieldset>
        <div className="grid grid-cols-2 gap-3">
          <F label="Delivery ₹" error={a.fields.shippingAmount}><input className={inputCls} type="number" min={0} value={f.shippingAmount} onChange={(e) => setF({ ...f, shippingAmount: e.target.value })} /></F>
          <F label="Valid for (days)" error={a.fields.validDays}><input className={inputCls} type="number" min={1} max={90} value={f.validDays} onChange={(e) => setF({ ...f, validDays: e.target.value })} /></F>
        </div>
        <F label="Note to the customer (optional)"><textarea className={inputCls} rows={2} maxLength={1000} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></F>
        <Toggle checked={f.sendEmail} onChange={(v) => setF({ ...f, sendEmail: v })} label="Email the link to the customer" />
        <p className="text-sm">Items: <strong>{formatINR(itemsTotal)}</strong>{Number(f.shippingAmount) > 0 && <> + delivery {formatINR(Number(f.shippingAmount))}</>}{!pricesIncludeTax && " + GST"}</p>
        <Btn type="submit" variant="accent" pending={a.pending} className="w-full">Create link</Btn>
      </form>
    </div>
  );
}
