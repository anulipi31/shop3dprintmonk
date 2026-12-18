"use client";

import { useState } from "react";
import { campaignStatusAction, saveCampaignAction } from "@/shop/server/admin/after-sales-actions";
import { Badge } from "../ui";
import { Btn, F, inputCls, ResultNote, useAdminAction } from "./kit";

export type CampaignRow = { id: string; name: string; subject: string; message: string; occasionDate: string; daysBefore: number; couponCode: string; linkPath: string; status: string; sentCount: number; sentAt: string | null };
const EMPTY = { name: "", subject: "", message: "", occasionDate: "", daysBefore: 7, couponCode: "", linkPath: "/" };
const TONE: Record<string, "neutral" | "info" | "success" | "warning" | "danger"> = { draft: "neutral", scheduled: "info", sending: "warning", sent: "success", cancelled: "danger" };

export function ReminderManager({ campaigns }: { campaigns: CampaignRow[] }) {
  const a = useAdminAction();
  const [edit, setEdit] = useState<(typeof EMPTY & { id?: string }) | null>(null);
  const f = a.fields;
  return (
    <div className="space-y-6">
      {edit ? (
        <section className="card space-y-4 p-5">
          <h2 className="font-bold">{edit.id ? "Edit campaign" : "New occasion campaign"}</h2>
          <div className="grid gap-4 md:grid-cols-2">
            <F label="Name (internal, also the email heading)" error={f.name}><input className={inputCls} maxLength={120} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="Diwali 2026" /></F>
            <F label="Email subject" error={f.subject}><input className={inputCls} maxLength={150} value={edit.subject} onChange={(e) => setEdit({ ...edit, subject: e.target.value })} placeholder="Diwali gifts, printed for you" /></F>
            <F label="Occasion date" error={f.occasionDate}><input type="date" className={inputCls} value={edit.occasionDate} onChange={(e) => setEdit({ ...edit, occasionDate: e.target.value })} /></F>
            <F label="Send this many days before" hint="0–60. Goes out from that day until the occasion." error={f.daysBefore}><input type="number" min={0} max={60} className={inputCls} value={edit.daysBefore} onChange={(e) => setEdit({ ...edit, daysBefore: Number(e.target.value) })} /></F>
            <F label="Coupon code (optional)" hint="Create it first in Discounts." error={f.couponCode}><input className={inputCls} maxLength={40} value={edit.couponCode} onChange={(e) => setEdit({ ...edit, couponCode: e.target.value })} /></F>
            <F label="Button link (a page on this shop)" error={f.linkPath}><input className={inputCls} maxLength={200} value={edit.linkPath} onChange={(e) => setEdit({ ...edit, linkPath: e.target.value })} placeholder="/collections/diwali" /></F>
          </div>
          <F label="Message" hint="Plain text. Blank lines start a new paragraph." error={f.message}><textarea className={inputCls} rows={5} maxLength={2000} value={edit.message} onChange={(e) => setEdit({ ...edit, message: e.target.value })} /></F>
          <div className="flex flex-wrap gap-2">
            <Btn variant="accent" pending={a.pending} onClick={() => a.run(() => saveCampaignAction(edit), { onOk: () => setEdit(null) })}>Save as draft</Btn>
            <Btn variant="outline" onClick={() => { setEdit(null); a.clear(); }}>Cancel</Btn>
          </div>
          <ResultNote result={a.result} />
        </section>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <Btn variant="accent" onClick={() => { a.clear(); setEdit({ ...EMPTY }); }}>New campaign</Btn>
          <ResultNote result={a.result} />
        </div>
      )}
      <ul className="space-y-3">
        {campaigns.map((c) => (
          <li key={c.id} className="card p-5 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-bold">{c.name}</p>
              <Badge tone={TONE[c.status] ?? "neutral"}>{c.status}</Badge>
            </div>
            <p className="mt-1 text-muted">{new Date(`${c.occasionDate}T00:00:00+05:30`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })} · from {c.daysBefore} day(s) before · “{c.subject}”{c.couponCode ? ` · code ${c.couponCode}` : ""} · {c.sentCount} sent</p>
            <p className="mt-2 line-clamp-2 whitespace-pre-line">{c.message}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {["draft", "scheduled"].includes(c.status) && <Btn variant="outline" onClick={() => { a.clear(); setEdit({ id: c.id, name: c.name, subject: c.subject, message: c.message, occasionDate: c.occasionDate, daysBefore: c.daysBefore, couponCode: c.couponCode, linkPath: c.linkPath }); }}>Edit</Btn>}
              {["draft", "cancelled"].includes(c.status) && <Btn variant="accent" pending={a.pending} onClick={() => a.run(() => campaignStatusAction(c.id, "scheduled"), { confirm: `Schedule “${c.name}”? It's emailed to every subscriber once it's due.` })}>Schedule</Btn>}
              {["draft", "scheduled", "sending"].includes(c.status) && <Btn variant="danger" pending={a.pending} onClick={() => a.run(() => campaignStatusAction(c.id, "cancelled"), { confirm: "Cancel this campaign? Emails already sent can't be recalled." })}>Cancel</Btn>}
            </div>
          </li>
        ))}
        {!campaigns.length && <li className="card p-8 text-center text-muted">No campaigns yet.</li>}
      </ul>
    </div>
  );
}
