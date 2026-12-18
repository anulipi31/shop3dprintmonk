"use client";

import { useState } from "react";
import { adjustSpoolAction, savePrinterAction, saveSpoolAction, saveUsageAction } from "@/shop/server/admin/production-actions";
import type { SpoolRow, VariantUsage } from "@/shop/server/filament";
import { Badge } from "../ui";
import { Btn, F, inputCls, ResultNote, Toggle, useAdminAction } from "./kit";

const EMPTY_SPOOL = { material: "PLA", colour: "", brand: "", weightTotalG: 1000, weightLeftG: 1000, cost: "" as number | "", lowThresholdG: 150, isActive: true, notes: "" };

export function SpoolManager({ spools, canSeeCost }: { spools: SpoolRow[]; canSeeCost: boolean }) {
  const a = useAdminAction();
  const [edit, setEdit] = useState<(typeof EMPTY_SPOOL & { id?: string }) | null>(null);
  const f = a.fields;
  return (
    <div className="space-y-4">
      {edit ? (
        <section className="card space-y-3 p-5">
          <h3 className="font-bold">{edit.id ? "Edit spool" : "New spool"}</h3>
          <div className="grid gap-3 sm:grid-cols-3">
            <F label="Material" error={f.material}><input className={inputCls} maxLength={40} value={edit.material} onChange={(e) => setEdit({ ...edit, material: e.target.value })} placeholder="PLA, PETG…" /></F>
            <F label="Colour" error={f.colour}><input className={inputCls} maxLength={40} value={edit.colour} onChange={(e) => setEdit({ ...edit, colour: e.target.value })} placeholder="Black" /></F>
            <F label="Brand" error={f.brand}><input className={inputCls} maxLength={60} value={edit.brand} onChange={(e) => setEdit({ ...edit, brand: e.target.value })} /></F>
            <F label="Spool weight (g)" error={f.weightTotalG}><input type="number" min={1} className={inputCls} value={edit.weightTotalG} onChange={(e) => setEdit({ ...edit, weightTotalG: Number(e.target.value) })} /></F>
            {!edit.id && <F label="Weight left (g)" hint="Full for a new spool." error={f.weightLeftG}><input type="number" min={0} className={inputCls} value={edit.weightLeftG} onChange={(e) => setEdit({ ...edit, weightLeftG: Number(e.target.value) })} /></F>}
            <F label="Low-stock alert at (g)" error={f.lowThresholdG}><input type="number" min={0} className={inputCls} value={edit.lowThresholdG} onChange={(e) => setEdit({ ...edit, lowThresholdG: Number(e.target.value) })} /></F>
            {canSeeCost && <F label="Cost (₹)" error={f.cost}><input type="number" min={0} step="0.01" className={inputCls} value={edit.cost} onChange={(e) => setEdit({ ...edit, cost: e.target.value === "" ? "" : Number(e.target.value) })} /></F>}
          </div>
          <F label="Notes" error={f.notes}><input className={inputCls} maxLength={300} value={edit.notes} onChange={(e) => setEdit({ ...edit, notes: e.target.value })} /></F>
          <Toggle label="In use" checked={edit.isActive} onChange={(v) => setEdit({ ...edit, isActive: v })} />
          <div className="flex gap-2">
            <Btn variant="accent" pending={a.pending} onClick={() => a.run(() => saveSpoolAction({ ...edit, cost: edit.cost === "" ? null : edit.cost }), { onOk: () => setEdit(null) })}>Save spool</Btn>
            <Btn variant="outline" onClick={() => { setEdit(null); a.clear(); }}>Cancel</Btn>
          </div>
          <ResultNote result={a.result} />
        </section>
      ) : (
        <div className="flex flex-wrap items-center gap-3"><Btn variant="accent" onClick={() => { a.clear(); setEdit({ ...EMPTY_SPOOL }); }}>Add a spool</Btn><ResultNote result={a.result} /></div>
      )}
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {spools.map((s) => <SpoolCard key={s.id} s={s} canSeeCost={canSeeCost} onEdit={() => { a.clear(); setEdit({ id: s.id, material: s.material, colour: s.colour, brand: s.brand ?? "", weightTotalG: s.weight_total_g, weightLeftG: s.weight_left_g, cost: s.cost ?? "", lowThresholdG: s.low_threshold_g, isActive: s.is_active, notes: s.notes ?? "" }); }} />)}
        {!spools.length && <li className="card p-6 text-center text-muted sm:col-span-2 xl:col-span-3">No spools yet.</li>}
      </ul>
    </div>
  );
}

function SpoolCard({ s, canSeeCost, onEdit }: { s: SpoolRow; canSeeCost: boolean; onEdit: () => void }) {
  const a = useAdminAction();
  const [delta, setDelta] = useState("");
  const [reason, setReason] = useState("");
  const pct = Math.max(0, Math.min(100, Math.round((s.weight_left_g / s.weight_total_g) * 100)));
  const low = s.weight_left_g <= s.low_threshold_g;
  return (
    <li className={`card p-4 text-sm ${s.is_active ? "" : "opacity-60"}`}>
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="font-bold">{s.material} · {s.colour}</p>
          <p className="text-xs text-muted">{s.brand ?? "—"}{canSeeCost && s.cost != null ? ` · ₹${s.cost}` : ""}{s.is_active ? "" : " · not in use"}</p>
        </div>
        {low ? <Badge tone="danger">Low</Badge> : <Badge tone="success">OK</Badge>}
      </div>
      <div className="mt-3 h-2 overflow-hidden rounded-full bg-paper-2" role="meter" aria-valuemin={0} aria-valuemax={s.weight_total_g} aria-valuenow={s.weight_left_g} aria-label="Filament left">
        <div className={`h-full ${low ? "bg-red-500" : "bg-emerald-500"}`} style={{ width: `${pct}%` }} />
      </div>
      <p className="mt-1 text-xs"><strong>{s.weight_left_g} g</strong> of {s.weight_total_g} g · alert at {s.low_threshold_g} g</p>
      {s.notes && <p className="mt-1 text-xs text-muted">{s.notes}</p>}
      <div className="mt-3 grid grid-cols-[90px_1fr] gap-2">
        <input type="number" aria-label="Grams (+/−)" className={inputCls} value={delta} onChange={(e) => setDelta(e.target.value)} placeholder="−120" />
        <input aria-label="Reason" className={inputCls} maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Failed print / weighed" />
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        <Btn variant="outline" className="h-8 px-3 text-xs" pending={a.pending} onClick={() => a.run(() => adjustSpoolAction(s.id, { delta: Number(delta), reason }), { onOk: () => { setDelta(""); setReason(""); } })}>Adjust</Btn>
        <Btn variant="outline" className="h-8 px-3 text-xs" onClick={onEdit}>Edit</Btn>
      </div>
      <ResultNote result={a.result} />
    </li>
  );
}

export function PrinterManager({ printers }: { printers: { id: string; name: string; model: string | null; is_active: boolean }[] }) {
  const a = useAdminAction();
  const [name, setName] = useState("");
  const [model, setModel] = useState("");
  return (
    <div className="space-y-3">
      <ul className="flex flex-wrap gap-2">
        {printers.map((p) => (
          <li key={p.id} className={`inline-flex items-center gap-2 rounded-full border border-line px-3 py-1.5 text-sm ${p.is_active ? "" : "opacity-60"}`}>
            <strong>{p.name}</strong>{p.model && <span className="text-muted">{p.model}</span>}
            <button type="button" className="text-xs font-semibold text-accent-ink underline" onClick={() => a.run(() => savePrinterAction({ id: p.id, name: p.name, model: p.model ?? "", isActive: !p.is_active }))}>{p.is_active ? "Retire" : "Use again"}</button>
          </li>
        ))}
        {!printers.length && <li className="text-sm text-muted">No printers yet.</li>}
      </ul>
      <div className="flex flex-wrap items-end gap-2">
        <F label="Printer name" error={a.fields.name}><input className={inputCls} maxLength={60} value={name} onChange={(e) => setName(e.target.value)} placeholder="P1S #2" /></F>
        <F label="Model"><input className={inputCls} maxLength={80} value={model} onChange={(e) => setModel(e.target.value)} placeholder="Bambu Lab P1S" /></F>
        <Btn variant="outline" pending={a.pending} onClick={() => a.run(() => savePrinterAction({ name, model, isActive: true }), { onOk: () => { setName(""); setModel(""); } })}>Add printer</Btn>
      </div>
      <ResultNote result={a.result} />
    </div>
  );
}

export function UsageEditor({ rows }: { rows: VariantUsage[] }) {
  const a = useAdminAction();
  const [vals, setVals] = useState(() => Object.fromEntries(rows.map((r) => [r.id, { material: r.filament_material ?? "", colour: r.filament_colour ?? "", grams: r.filament_grams == null ? "" : String(r.filament_grams) }])));
  const [filter, setFilter] = useState("");
  const shown = rows.filter((r) => `${r.product} ${r.title} ${r.sku}`.toLowerCase().includes(filter.toLowerCase())).slice(0, 200);
  const changed = rows.filter((r) => {
    const v = vals[r.id];
    return v.material !== (r.filament_material ?? "") || v.colour !== (r.filament_colour ?? "") || v.grams !== (r.filament_grams == null ? "" : String(r.filament_grams));
  });
  const fill = () => setVals((old) => {
    const next = { ...old };
    for (const r of rows) {
      const v = next[r.id];
      next[r.id] = { material: v.material || r.productMaterial || "", colour: v.colour || r.optionColour || "", grams: v.grams };
    }
    return next;
  });
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <input className={`${inputCls} max-w-xs`} aria-label="Filter variants" placeholder="Filter products…" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <Btn variant="outline" onClick={fill}>Fill empty from product material / colour option</Btn>
        <Btn variant="accent" pending={a.pending} disabled={!changed.length} onClick={() => a.run(() => saveUsageAction(changed.map((r) => ({ id: r.id, ...vals[r.id] }))))}>Save {changed.length || ""} change{changed.length === 1 ? "" : "s"}</Btn>
      </div>
      <ResultNote result={a.result} />
      <div className="card overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm">
          <thead><tr className="text-left text-xs uppercase text-muted"><th className="p-2">Product · variant</th><th className="p-2">Material</th><th className="p-2">Colour</th><th className="p-2">Grams / unit</th></tr></thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.id} className="border-t border-line">
                <td className="p-2"><span className="font-medium">{r.product}</span><span className="block text-xs text-muted">{r.title} · {r.sku}</span></td>
                <td className="p-2"><input aria-label={`Material for ${r.sku}`} className={`${inputCls} h-8`} maxLength={40} value={vals[r.id].material} placeholder={r.productMaterial ?? ""} onChange={(e) => setVals({ ...vals, [r.id]: { ...vals[r.id], material: e.target.value } })} /></td>
                <td className="p-2"><input aria-label={`Colour for ${r.sku}`} className={`${inputCls} h-8`} maxLength={40} value={vals[r.id].colour} placeholder={r.optionColour ?? ""} onChange={(e) => setVals({ ...vals, [r.id]: { ...vals[r.id], colour: e.target.value } })} /></td>
                <td className="p-2"><input aria-label={`Grams for ${r.sku}`} type="number" min={0} step="0.1" className={`${inputCls} h-8 w-24`} value={vals[r.id].grams} onChange={(e) => setVals({ ...vals, [r.id]: { ...vals[r.id], grams: e.target.value } })} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
