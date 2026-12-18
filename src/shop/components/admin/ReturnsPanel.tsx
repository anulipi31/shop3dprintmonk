"use client";

import { useState } from "react";
import { RETURN_STATUS_LABEL, RETURN_TRANSITIONS, returnReasonLabel, type ReturnStatus } from "@/shop/lib/after-sales";
import { formatINR } from "@/shop/lib/money";
import { advanceReturnAction } from "@/shop/server/admin/after-sales-actions";
import { Badge } from "../ui";
import { Btn, ResultNote, useAdminAction } from "./kit";

export type AdminReturn = {
  id: string; number: string; type: "return" | "replacement"; status: ReturnStatus; reason: string; details: string | null; adminNote: string | null;
  refundAmount: number | null; suggestedRefund: number; restocked: boolean; replacementSent: boolean; createdAt: string;
  items: { name: string; quantity: number; tracked: boolean }[];
  photos: string[];
};

const STEP_LABEL: Partial<Record<ReturnStatus, string>> = { approved: "Approve", rejected: "Reject", received: "Mark received", refunded: "Refund", replaced: "Send replacement", closed: "Close" };
const tone = (s: ReturnStatus) => (s === "rejected" ? "danger" : ["refunded", "replaced", "closed"].includes(s) ? "success" : s === "requested" ? "warning" : "info");
const dt = (s: string) => new Date(s).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });

/** Admin: return / replacement requests on an order, with approve → receive → refund / replace / restock. */
export function ReturnsPanel({ returns, canRefund }: { returns: AdminReturn[]; canRefund: boolean }) {
  if (!returns.length) return null;
  return (
    <section className="card space-y-4 p-5 text-sm" aria-label="Returns and replacements">
      <h2 className="font-bold">Returns and replacements</h2>
      {returns.map((r) => <ReturnCard key={r.id} r={r} canRefund={canRefund} />)}
    </section>
  );
}

function ReturnCard({ r, canRefund }: { r: AdminReturn; canRefund: boolean }) {
  const a = useAdminAction();
  const [note, setNote] = useState("");
  const [amount, setAmount] = useState(String(r.suggestedRefund || ""));
  const [restock, setRestock] = useState(false);
  const steps = RETURN_TRANSITIONS[r.status].filter((s) => (s !== "replaced" || r.type === "replacement") && (s !== "refunded" || canRefund));
  const canRestock = !r.restocked && r.items.some((i) => i.tracked);
  const go = (to: ReturnStatus) =>
    a.run(
      () => advanceReturnAction({ returnId: r.id, to: to as "approved", note, restock: restock && ["received", "refunded", "closed"].includes(to), ...(to === "refunded" ? { refundAmount: Number(amount) } : {}) }),
      { confirm: to === "refunded" ? `Refund ${formatINR(Number(amount) || 0)} to the customer?` : to === "replaced" ? "Send a replacement? Stock for these items will be reduced." : to === "rejected" ? "Reject this request? The customer is emailed your note." : undefined },
    );
  return (
    <div className="rounded-xl border border-line p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-semibold">{r.type === "replacement" ? "Replacement" : "Return"} {r.number}</p>
        <Badge tone={tone(r.status)}>{RETURN_STATUS_LABEL[r.status]}</Badge>
      </div>
      <p className="mt-1 text-muted">Requested {dt(r.createdAt)} · {returnReasonLabel(r.reason)}</p>
      <ul className="mt-2 list-disc pl-5">{r.items.map((i, n) => <li key={n}>{i.name} × {i.quantity}</li>)}</ul>
      {r.details && <p className="mt-2 whitespace-pre-line rounded-lg bg-paper p-2">{r.details}</p>}
      {r.photos.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-2">
          {r.photos.map((u, n) => (
            <a key={n} href={u} target="_blank" rel="noopener noreferrer">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={u} alt={`Customer photo ${n + 1}`} className="h-20 w-20 rounded-lg border border-line object-cover" />
            </a>
          ))}
        </div>
      )}
      {r.adminNote && <p className="mt-2"><strong>Note to customer:</strong> {r.adminNote}</p>}
      {r.refundAmount != null && <p className="mt-1">Refunded {formatINR(r.refundAmount)}</p>}
      <p className="mt-1 text-xs text-muted">{r.restocked ? "Restocked · " : ""}{r.replacementSent ? "Replacement stock taken" : ""}</p>
      {steps.length > 0 && (
        <div className="mt-3 space-y-2">
          <label className="block">
            <span className="text-xs font-semibold text-muted">Note to the customer {steps.includes("rejected") ? "(required to reject)" : "(optional)"}</span>
            <input className="input py-2 text-sm" maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          {steps.includes("refunded") && (
            <label className="block max-w-48">
              <span className="text-xs font-semibold text-muted">Refund amount (₹)</span>
              <input className="input py-2 text-sm" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
            </label>
          )}
          {canRestock && steps.some((s) => ["received", "refunded", "closed"].includes(s)) && (
            <label className="flex items-center gap-2"><input type="checkbox" className="h-4 w-4" checked={restock} onChange={(e) => setRestock(e.target.checked)} /> Put the returned items back in stock</label>
          )}
          <div className="flex flex-wrap gap-2">
            {steps.map((s) => (
              <Btn key={s} variant={s === "rejected" ? "danger" : s === "closed" ? "outline" : "accent"} pending={a.pending} onClick={() => go(s)}>{STEP_LABEL[s]}</Btn>
            ))}
          </div>
        </div>
      )}
      <ResultNote result={a.result} />
    </div>
  );
}
