"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowLeft, ArrowRight, CalendarClock, Gift, Printer, QrCode } from "lucide-react";
import { shopHref } from "@/shop/config";
import { nextStage, prevStage, PRIORITIES, STAGE_LABEL, STAGES, type Stage } from "@/shop/lib/production";
import type { BoardCard } from "@/shop/server/production";
import { assignItemAction, cardDetailsAction, moveStageAction } from "@/shop/server/admin/production-actions";
import { Badge } from "../ui";
import { Btn, ResultNote, useAdminAction } from "./kit";

type Opt = { printers: { id: string; name: string; is_active: boolean }[]; spools: { id: string; material: string; colour: string; brand: string | null; weight_left_g: number; low_threshold_g: number }[] };
const PRIORITY_TONE = { urgent: "danger", high: "warning", normal: "neutral" } as const;
const day = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });

export function ProductionBoard({ cards, options, canOpenOrders, focus }: { cards: BoardCard[]; options: Opt; canOpenOrders: boolean; focus: string | null }) {
  const a = useAdminAction();
  const [over, setOver] = useState<Stage | null>(null);
  const move = (id: string, stage: Stage) => a.run(() => moveStageAction(id, stage));
  return (
    <div className="space-y-3">
      <ResultNote result={a.result} />
      <div className="-mx-4 overflow-x-auto px-4 pb-2 sm:mx-0 sm:px-0">
        <div className="grid min-w-[1100px] grid-cols-5 gap-3">
          {STAGES.map((stage) => {
            const list = cards.filter((c) => c.stage === stage);
            return (
              <section
                key={stage}
                aria-label={STAGE_LABEL[stage]}
                onDragOver={(e) => { e.preventDefault(); setOver(stage); }}
                onDragLeave={() => setOver((s) => (s === stage ? null : s))}
                onDrop={(e) => { e.preventDefault(); setOver(null); const id = e.dataTransfer.getData("text/plain"); if (id) move(id, stage); }}
                className={`min-h-[60vh] rounded-2xl border p-2 transition ${over === stage ? "border-accent bg-accent/10" : "border-line bg-paper"}`}
              >
                <h2 className="flex items-center justify-between px-1 pb-2 text-sm font-bold">{STAGE_LABEL[stage]} <span className="rounded-full bg-white px-2 text-xs text-muted">{list.length}</span></h2>
                <ul className="space-y-2">
                  {list.map((c) => <Card key={c.id} c={c} options={options} canOpenOrders={canOpenOrders} focused={focus === c.id} onMove={move} pending={a.pending} />)}
                  {!list.length && <li className="rounded-xl border border-dashed border-line p-4 text-center text-xs text-muted">Drop orders here</li>}
                </ul>
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function Card({ c, options, canOpenOrders, focused, onMove, pending }: { c: BoardCard; options: Opt; canOpenOrders: boolean; focused: boolean; onMove: (id: string, s: Stage) => void; pending: boolean }) {
  const a = useAdminAction();
  const [open, setOpen] = useState(focused);
  useEffect(() => {
    if (focused) document.getElementById(`card-${c.id}`)?.scrollIntoView({ block: "center", inline: "center" });
  }, [focused, c.id]);
  const prev = prevStage(c.stage);
  const next = nextStage(c.stage);
  return (
    <li
      id={`card-${c.id}`}
      draggable
      onDragStart={(e) => { e.dataTransfer.setData("text/plain", c.id); e.dataTransfer.effectAllowed = "move"; }}
      className={`cursor-grab rounded-xl border bg-white p-3 text-sm shadow-sm active:cursor-grabbing ${focused ? "border-accent ring-2 ring-accent" : c.priority === "urgent" ? "border-red-300" : "border-line"}`}
    >
      <div className="flex flex-wrap items-center gap-1.5">
        {canOpenOrders ? <Link href={shopHref(`/admin/orders/${c.id}`)} className="font-mono text-xs font-bold hover:text-accent-ink">{c.orderNumber}</Link> : <span className="font-mono text-xs font-bold">{c.orderNumber}</span>}
        {c.priority !== "normal" && <Badge tone={PRIORITY_TONE[c.priority]}>{c.priority}</Badge>}
        {c.codUnconfirmed && <Badge tone="warning">COD not confirmed</Badge>}
      </div>
      <p className={`mt-1 inline-flex items-center gap-1 text-xs font-semibold ${c.overdue ? "text-red-700" : "text-muted"}`}><CalendarClock className="h-3.5 w-3.5" aria-hidden="true" /> {c.overdue ? "Overdue · " : "Due "}{day(c.dueOn)}</p>
      <p className="text-xs text-muted">{c.customerName}{c.city ? ` · ${c.city}` : ""}</p>
      <ul className="mt-2 space-y-2">
        {c.items.map((i) => (
          <li key={i.id} className="rounded-lg bg-paper p-2">
            <p className="font-semibold">{i.quantity} × {i.name}</p>
            {(i.colour || i.material) && <p className="text-base font-extrabold">{[i.colour, i.material].filter(Boolean).join(" · ")}</p>}
            {i.variant && i.variant !== i.colour && <p className="text-xs text-muted">{i.variant}{i.sku ? ` · ${i.sku}` : ""}</p>}
            {i.personalisation.map((l) => <p key={l} className="mt-1 rounded bg-amber-100 px-2 py-1 text-base font-bold text-amber-950 break-words">{l}</p>)}
            {i.customPrint && <p className="mt-1 text-xs">3D file: <strong className="break-all">{i.customPrint.fileName}</strong></p>}
          </li>
        ))}
      </ul>
      {(c.giftMessage || c.giftWrap) && (
        <div className="mt-2 rounded-lg border border-dashed border-accent p-2">
          <p className="flex items-center gap-1 text-xs font-bold uppercase text-accent-ink"><Gift className="h-3.5 w-3.5" aria-hidden="true" /> {c.giftWrap ? "Gift wrap" : "Gift"}{c.hidePrices ? " · no prices" : ""}</p>
          {c.giftMessage && <p className="mt-1 whitespace-pre-line text-base font-semibold italic break-words">{c.giftMessage}</p>}
        </div>
      )}
      <div className="mt-2 flex flex-wrap gap-1.5">
        {prev && <Btn variant="outline" className="h-8 px-2 text-xs" pending={pending} onClick={() => onMove(c.id, prev)} aria-label={`Move back to ${STAGE_LABEL[prev]}`}><ArrowLeft className="h-3.5 w-3.5" /> {STAGE_LABEL[prev]}</Btn>}
        {next && <Btn variant="dark" className="h-8 px-2 text-xs" pending={pending} onClick={() => onMove(c.id, next)} aria-label={`Move to ${STAGE_LABEL[next]}`}>{STAGE_LABEL[next]} <ArrowRight className="h-3.5 w-3.5" /></Btn>}
        <a href={shopHref(`/admin/api/production/jobsheet?ids=${c.id}`)} target="_blank" rel="noopener" className="inline-flex h-8 items-center gap-1 rounded-full border border-line px-2 text-xs font-semibold hover:bg-paper"><QrCode className="h-3.5 w-3.5" aria-hidden="true" /> Job sheet</a>
        <button type="button" onClick={() => setOpen((v) => !v)} className="h-8 px-1 text-xs font-semibold text-accent-ink underline" aria-expanded={open}>{open ? "Hide" : "Assign / details"}</button>
      </div>
      {open && (
        <div className="mt-2 space-y-2 border-t border-line pt-2 text-xs">
          <div className="grid grid-cols-2 gap-2">
            <label className="block">Priority
              <select className="input mt-0.5 h-8 py-0 text-xs" defaultValue={c.priority} onChange={(e) => a.run(() => cardDetailsAction(c.id, { priority: e.target.value }))}>
                {PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
            </label>
            <label className="block">Due date
              <input type="date" className="input mt-0.5 h-8 py-0 text-xs" defaultValue={c.dueOverride ? c.dueOn : ""} onChange={(e) => a.run(() => cardDetailsAction(c.id, { dueOn: e.target.value || null }))} />
            </label>
          </div>
          {c.items.map((i) => (
            <fieldset key={i.id} className="rounded-lg border border-line p-2">
              <legend className="px-1 font-semibold">{i.name}</legend>
              <div className="grid grid-cols-2 gap-2">
                <label className="block"><span className="inline-flex items-center gap-1"><Printer className="h-3 w-3" aria-hidden="true" /> Printer</span>
                  <select className="input mt-0.5 h-8 py-0 text-xs" defaultValue={i.printerId ?? ""} onChange={(e) => a.run(() => assignItemAction(i.id, { printerId: e.target.value || null }))}>
                    <option value="">—</option>
                    {options.printers.filter((p) => p.is_active || p.id === i.printerId).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                </label>
                <label className="block">Spool
                  <select className="input mt-0.5 h-8 py-0 text-xs" defaultValue={i.spoolId ?? ""} disabled={i.deducted != null} onChange={(e) => a.run(() => assignItemAction(i.id, { spoolId: e.target.value || null }))}>
                    <option value="">—</option>
                    {options.spools.map((s) => <option key={s.id} value={s.id}>{s.material} {s.colour}{s.brand ? ` (${s.brand})` : ""} · {s.weight_left_g} g{s.weight_left_g <= s.low_threshold_g ? " LOW" : ""}</option>)}
                  </select>
                </label>
              </div>
              {i.grams != null && <p className="mt-1 text-muted">{i.deducted != null ? `${i.deducted} g taken off the spool` : `Needs about ${i.grams} g`}</p>}
            </fieldset>
          ))}
          <ResultNote result={a.result} />
        </div>
      )}
    </li>
  );
}
