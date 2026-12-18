"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { Camera, LoaderCircle, RotateCcw, X } from "lucide-react";
import { shopHref } from "@/shop/config";
import { isFaultReason, RETURN_REASONS } from "@/shop/lib/after-sales";
import { MAX_UPLOAD_BYTES, shrinkPhoto } from "../photo-resize";

export type ReturnableLine = { id: string; name: string; variant: string | null; available: number; personalised: boolean };

/** "Return or replace items" form on the customer order page (signed-in owner or guest link). */
export function ReturnRequest({ orderNumber, accessKey, items, replacements, until }: { orderNumber: string; accessKey: string | null; items: ReturnableLine[]; replacements: boolean; until: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [type, setType] = useState<"return" | "replacement">(replacements ? "replacement" : "return");
  const [qty, setQty] = useState<Record<string, number>>({});
  const [reason, setReason] = useState("");
  const [details, setDetails] = useState("");
  const [photos, setPhotos] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const previews = useMemo(() => photos.map((f) => URL.createObjectURL(f)), [photos]);
  useEffect(() => () => previews.forEach((u) => URL.revokeObjectURL(u)), [previews]);

  const picked = items.filter((i) => (qty[i.id] ?? 0) > 0);
  const personalisedPicked = picked.some((i) => i.personalised);
  const reasons = RETURN_REASONS.filter((r) => !personalisedPicked || r.fault);

  const addPhotos = async (list: File[]) => {
    if (!list.length) return;
    const room = 4 - photos.length;
    const next = await Promise.all(list.slice(0, room).map((f) => shrinkPhoto(f)));
    setPhotos([...photos, ...next]);
  };

  const submit = async () => {
    setError(null);
    if (!picked.length) return setError("Choose at least one item.");
    if (!reason) return setError("Choose a reason.");
    if (personalisedPicked && !isFaultReason(reason)) return setError("Personalised items can only be returned if they arrived damaged, defective, wrong or incomplete.");
    if (isFaultReason(reason) && !photos.length) return setError("Please add at least one photo of the problem.");
    const form = new FormData();
    form.set("orderNumber", orderNumber);
    if (accessKey) form.set("key", accessKey);
    form.set("type", type);
    form.set("reason", reason);
    form.set("details", details);
    form.set("items", JSON.stringify(picked.map((i) => ({ orderItemId: i.id, quantity: qty[i.id] }))));
    photos.forEach((p) => form.append("photos", p));
    if (photos.reduce((s, p) => s + p.size, 0) > MAX_UPLOAD_BYTES - 100_000) return setError("The photos are too large together. Remove one or use smaller photos.");
    setBusy(true);
    try {
      const res = await fetch(shopHref("/api/returns"), { method: "POST", body: form, credentials: "same-origin" });
      const data = (await res.json().catch(() => ({}))) as { error?: string; returnNumber?: string };
      if (!res.ok) throw new Error(data.error ?? "Something went wrong. Please try again.");
      setDone(data.returnNumber ?? "");
      setOpen(false);
      router.refresh();
    } catch (e) {
      setError(e instanceof Error && e.message !== "Failed to fetch" ? e.message : "Network error — check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  if (done) return <p role="status" className="rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-950">Request {done} sent. We&apos;ll email you within 2 working days.</p>;
  if (!open)
    return (
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-muted">Something not right? You can ask for a {replacements ? "replacement or return" : "return"} until {until}.</p>
        <button type="button" onClick={() => setOpen(true)} className="inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-full border border-line px-5 text-sm font-semibold hover:bg-paper"><RotateCcw className="h-4 w-4" /> {replacements ? "Return or replace" : "Return items"}</button>
      </div>
    );

  return (
    <div className="space-y-5 text-sm">
      {replacements && (
        <fieldset>
          <legend className="field-label">What would you like?</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {(["replacement", "return"] as const).map((t) => (
              <label key={t} className={`flex cursor-pointer items-center gap-3 rounded-xl border p-3 ${type === t ? "border-accent ring-2 ring-accent/20" : "border-line"}`}>
                <input type="radio" name="return-type" value={t} checked={type === t} onChange={() => setType(t)} className="h-4 w-4 accent-[var(--color-accent-ink)]" />
                <span><strong>{t === "replacement" ? "Replacement" : "Refund"}</strong><span className="block text-muted">{t === "replacement" ? "We reprint and send it again" : "Send it back for a refund"}</span></span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <fieldset>
        <legend className="field-label">Which items?</legend>
        <ul className="divide-y divide-line rounded-xl border border-line">
          {items.map((i) => (
            <li key={i.id} className="flex items-center gap-3 p-3">
              <input type="checkbox" aria-label={`Return ${i.name}`} checked={(qty[i.id] ?? 0) > 0} onChange={(e) => setQty({ ...qty, [i.id]: e.target.checked ? 1 : 0 })} className="h-5 w-5 shrink-0 accent-[var(--color-accent-ink)]" />
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{i.name}</span>
                {i.variant && <span className="block text-muted">{i.variant}</span>}
                {i.personalised && <span className="block text-xs text-muted">Personalised — damaged, defective or wrong items only</span>}
              </span>
              {i.available > 1 && (qty[i.id] ?? 0) > 0 && (
                <select aria-label={`Quantity of ${i.name}`} className="input w-20 py-2" value={qty[i.id]} onChange={(e) => setQty({ ...qty, [i.id]: Number(e.target.value) })}>
                  {Array.from({ length: i.available }, (_, n) => <option key={n + 1} value={n + 1}>{n + 1}</option>)}
                </select>
              )}
            </li>
          ))}
        </ul>
      </fieldset>
      <div>
        <label htmlFor="return-reason" className="field-label">Reason</label>
        <select id="return-reason" className="input" value={reason} onChange={(e) => setReason(e.target.value)}>
          <option value="">Choose a reason…</option>
          {reasons.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
        </select>
      </div>
      <div>
        <label htmlFor="return-details" className="field-label">Tell us more <span className="font-normal text-muted">(optional)</span></label>
        <textarea id="return-details" className="input" rows={3} maxLength={2000} value={details} onChange={(e) => setDetails(e.target.value)} />
      </div>
      <div>
        <p className="field-label">Photos <span className="font-normal text-muted">(up to 4{isFaultReason(reason) ? ", at least 1" : ""})</span></p>
        <div className="flex flex-wrap gap-2">
          {previews.map((u, n) => (
            <span key={u} className="relative h-20 w-20 overflow-hidden rounded-xl border border-line">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={u} alt={`Photo ${n + 1}`} className="h-full w-full object-cover" />
              <button type="button" aria-label={`Remove photo ${n + 1}`} onClick={() => setPhotos(photos.filter((_, k) => k !== n))} className="absolute right-1 top-1 rounded-full bg-white/90 p-1"><X className="h-3 w-3" /></button>
            </span>
          ))}
          {photos.length < 4 && (
            <label className="flex h-20 w-20 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-line text-xs text-muted hover:bg-paper">
              <Camera className="h-5 w-5" /> Add
              <input type="file" accept="image/jpeg,image/png,image/webp" multiple className="sr-only" onChange={(e) => { const picked = Array.from(e.target.files ?? []); e.target.value = ""; void addPhotos(picked); }} />
            </label>
          )}
        </div>
      </div>
      {error && <p role="alert" className="rounded-xl bg-red-50 px-4 py-3 text-red-900">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy} onClick={submit} className="inline-flex h-11 items-center gap-2 rounded-full bg-accent px-5 font-semibold text-ink-950 hover:bg-accent-soft disabled:opacity-60">{busy && <LoaderCircle className="h-4 w-4 animate-spin" />} Send request</button>
        <button type="button" disabled={busy} onClick={() => setOpen(false)} className="inline-flex h-11 items-center rounded-full px-4 font-semibold text-muted hover:bg-paper">Cancel</button>
      </div>
    </div>
  );
}
