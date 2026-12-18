"use client";

import { useMemo, useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { formatINR } from "@/shop/lib/money";
import type { AdminBundleRow } from "@/shop/server/bundles";
import { deleteBundleAction, saveBundleAction } from "@/shop/server/admin/actions";
import { Badge } from "../ui";
import { Btn, F, inputCls, ResultNote, Toggle, useAdminAction } from "./kit";

type Item = { variantId: string; quantity: string };
const empty = () => ({ id: null as string | null, name: "", description: "", discountType: "percent" as "percent" | "fixed", discountValue: "10", isActive: true, sortOrder: "0", items: [{ variantId: "", quantity: "1" }, { variantId: "", quantity: "1" }] as Item[] });

/** Admin CRUD for bundles. Prices are never set here — the saving is computed in the cart (computeTotals). */
export function BundleManager({ rows, variants, stacks }: { rows: AdminBundleRow[]; variants: { id: string; label: string }[]; stacks: boolean }) {
  const a = useAdminAction();
  const [f, setF] = useState(empty);
  const [filter, setFilter] = useState("");
  const options = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return q ? variants.filter((v) => v.label.toLowerCase().includes(q)).slice(0, 200) : variants.slice(0, 200);
  }, [filter, variants]);
  const label = (id: string) => variants.find((v) => v.id === id)?.label ?? "Choose an item";
  const setItem = (i: number, patch: Partial<Item>) => setF((x) => ({ ...x, items: x.items.map((it, n) => (n === i ? { ...it, ...patch } : it)) }));
  const edit = (b: AdminBundleRow) => setF({ id: b.id, name: b.name, description: b.description ?? "", discountType: b.discountType, discountValue: String(b.discountValue), isActive: b.isActive, sortOrder: String(b.sortOrder), items: b.items.map((i) => ({ variantId: i.variantId, quantity: String(i.quantity) })) });

  return (
    <div className="grid items-start gap-6 xl:grid-cols-[1fr_440px]">
      <div className="card overflow-x-auto">
        <table className="w-full min-w-[560px] text-sm">
          <thead className="bg-paper text-left text-xs uppercase text-muted"><tr><th className="p-3">Bundle</th><th className="p-3">Items</th><th className="p-3">Saving</th><th className="p-3">Status</th><th className="p-3" /></tr></thead>
          <tbody>
            {rows.map((b) => (
              <tr key={b.id} className="border-t border-line align-top">
                <td className="p-3 font-semibold">{b.name}<span className="block text-xs font-normal text-muted">{b.description}</span></td>
                <td className="p-3 text-xs"><ul className="space-y-0.5">{b.items.map((i) => <li key={i.variantId}>{i.quantity > 1 ? `${i.quantity} × ` : ""}{i.label}</li>)}</ul></td>
                <td className="p-3 whitespace-nowrap">{b.discountType === "percent" ? `${b.discountValue}%` : `${formatINR(b.discountValue)} per set`}</td>
                <td className="p-3"><Badge tone={b.isActive ? "success" : "neutral"}>{b.isActive ? "Active" : "Off"}</Badge></td>
                <td className="p-3 text-right whitespace-nowrap">
                  <button type="button" className="mr-3 text-muted hover:text-text" aria-label={`Edit ${b.name}`} onClick={() => edit(b)}><Pencil className="h-4 w-4" /></button>
                  <button type="button" className="text-muted hover:text-danger" aria-label={`Delete ${b.name}`} onClick={() => a.run(() => deleteBundleAction(b.id), { confirm: `Delete the bundle “${b.name}”?` })}><Trash2 className="h-4 w-4" /></button>
                </td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={5} className="p-8 text-center text-muted">No bundles yet. Create one with the form.</td></tr>}
          </tbody>
        </table>
        <p className="border-t border-line p-3 text-xs text-muted">
          {stacks ? "Coupon codes apply on top of bundle savings (Store settings)." : "Bundles don't stack with coupon codes: the cart uses whichever saving is bigger. Free-shipping codes still work."} Items that need personalisation can&apos;t be bundled.
        </p>
      </div>

      <form className="card space-y-3 p-5" onSubmit={(e) => {
        e.preventDefault();
        a.run(() => saveBundleAction({ ...f, discountValue: Number(f.discountValue), sortOrder: Number(f.sortOrder) || 0, items: f.items.filter((i) => i.variantId).map((i) => ({ variantId: i.variantId, quantity: Number(i.quantity) || 1 })) }), { onOk: () => setF(empty()) });
      }}>
        <h2 className="font-bold">{f.id ? `Edit ${f.name}` : "New bundle"}</h2>
        <ResultNote result={a.result} />
        <F label="Name" error={a.fields.name} hint="Shown to shoppers, e.g. “Desk set”"><input className={inputCls} maxLength={80} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required /></F>
        <F label="Description (optional)"><input className={inputCls} maxLength={300} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></F>
        <div className="grid grid-cols-2 gap-3">
          <F label="Saving type"><select className={inputCls} value={f.discountType} onChange={(e) => setF({ ...f, discountType: e.target.value as "percent" | "fixed" })}><option value="percent">% off the set</option><option value="fixed">₹ off per set</option></select></F>
          <F label={f.discountType === "percent" ? "Percent (max 90)" : "Amount ₹"} error={a.fields.discountValue}><input className={inputCls} inputMode="decimal" value={f.discountValue} onChange={(e) => setF({ ...f, discountValue: e.target.value })} /></F>
        </div>
        <fieldset className="space-y-2">
          <legend className="field-label">Items (2–5)</legend>
          <input className={inputCls} placeholder="Filter items by name or SKU…" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter items" />
          {f.items.map((it, i) => (
            <div key={i} className="flex gap-2">
              <select className={`${inputCls} min-w-0 flex-1`} value={it.variantId} onChange={(e) => setItem(i, { variantId: e.target.value })} aria-label={`Item ${i + 1}`}>
                <option value="">{it.variantId ? label(it.variantId) : "Choose an item"}</option>
                {it.variantId && !options.some((o) => o.id === it.variantId) && <option value={it.variantId}>{label(it.variantId)}</option>}
                {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
              </select>
              <input className="input w-16 py-2 text-sm" inputMode="numeric" value={it.quantity} onChange={(e) => setItem(i, { quantity: e.target.value })} aria-label={`Quantity of item ${i + 1}`} />
              <button type="button" disabled={f.items.length <= 2} onClick={() => setF((x) => ({ ...x, items: x.items.filter((_, n) => n !== i) }))} className="rounded p-2 text-muted hover:text-danger disabled:opacity-30" aria-label={`Remove item ${i + 1}`}><Trash2 className="h-4 w-4" /></button>
            </div>
          ))}
          {f.items.length < 5 && <Btn variant="outline" onClick={() => setF((x) => ({ ...x, items: [...x.items, { variantId: "", quantity: "1" }] }))}><Plus className="h-4 w-4" /> Add item</Btn>}
          {a.fields.items && <p className="field-error">{a.fields.items}</p>}
        </fieldset>
        <F label="Order on product pages" hint="Lower shows first"><input className={inputCls} inputMode="numeric" value={f.sortOrder} onChange={(e) => setF({ ...f, sortOrder: e.target.value })} /></F>
        <Toggle label="Active" checked={f.isActive} onChange={(v) => setF({ ...f, isActive: v })} />
        <div className="flex gap-2"><Btn type="submit" variant="accent" pending={a.pending}>Save bundle</Btn>{f.id && <Btn variant="outline" onClick={() => setF(empty())}>New instead</Btn>}</div>
      </form>
    </div>
  );
}
