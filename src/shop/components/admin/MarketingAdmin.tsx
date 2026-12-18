"use client";

import { useState } from "react";
import {
  adjustPointsAction, createCampaignFromPresetAction, deleteCampaignAction, deleteLookAction, saveCampaignAction, saveLookAction, toggleLookAction, voidReferralAction,
} from "@/shop/server/admin/marketing-actions";
import { Badge } from "../ui";
import { Btn, F, inputCls, ResultNote, Toggle, useAdminAction } from "./kit";

// ── Campaigns ──────────────────────────────────────────────────────────────

export type CampaignAdminRow = {
  id: string; name: string; slug: string; theme: "dark" | "light" | "accent"; headline: string; description: string;
  startsAt: string; endsAt: string; isEnabled: boolean; couponId: string | null; collectionId: string | null; bannerIds: string[];
  state: "draft" | "scheduled" | "live" | "ended";
};
type Opt = { id: string; label: string };
const STATE_TONE = { draft: "neutral", scheduled: "info", live: "success", ended: "warning" } as const;
const PRESETS = [["diwali", "Diwali"], ["rakhi", "Rakhi"], ["holi", "Holi"], ["christmas", "Christmas"]] as const;
const EMPTY: Omit<CampaignAdminRow, "id" | "state"> & { id?: string } = { name: "", slug: "", theme: "accent", headline: "", description: "", startsAt: "", endsAt: "", isEnabled: false, couponId: null, collectionId: null, bannerIds: [] };
const when = (v: string) => (v ? new Date(`${v}:00+05:30`).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" }) : "—");

export function CampaignManager({ campaigns, coupons, collections, banners }: { campaigns: CampaignAdminRow[]; coupons: Opt[]; collections: Opt[]; banners: (Opt & { campaignId: string | null })[] }) {
  const a = useAdminAction();
  const [edit, setEdit] = useState<typeof EMPTY | null>(null);
  const f = a.fields;
  return (
    <div className="space-y-6">
      {edit ? (
        <section className="card space-y-4 p-5">
          <h2 className="font-bold">{edit.id ? "Edit campaign" : "New campaign"}</h2>
          <div className="grid gap-4 md:grid-cols-2">
            <F label="Name" error={f.name}><input className={inputCls} maxLength={120} value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="Diwali 2026" /></F>
            <F label="Short name (slug)" hint="Lowercase letters, numbers and dashes." error={f.slug}><input className={inputCls} maxLength={80} value={edit.slug} onChange={(e) => setEdit({ ...edit, slug: e.target.value.toLowerCase() })} placeholder="diwali-2026" /></F>
            <F label="Starts (India time)" error={f.startsAt}><input type="datetime-local" className={inputCls} value={edit.startsAt} onChange={(e) => setEdit({ ...edit, startsAt: e.target.value })} /></F>
            <F label="Ends (India time)" error={f.endsAt}><input type="datetime-local" className={inputCls} value={edit.endsAt} onChange={(e) => setEdit({ ...edit, endsAt: e.target.value })} /></F>
            <F label="Homepage headline" hint="Shown in the campaign band while it's live. Empty = the name." error={f.headline}><input className={inputCls} maxLength={150} value={edit.headline} onChange={(e) => setEdit({ ...edit, headline: e.target.value })} /></F>
            <F label="Colour" error={f.theme}>
              <select className={inputCls} value={edit.theme} onChange={(e) => setEdit({ ...edit, theme: e.target.value as typeof edit.theme })}>
                <option value="accent">Orange</option><option value="dark">Dark</option><option value="light">Light</option>
              </select>
            </F>
          </div>
          <F label="Description" hint="One or two short sentences." error={f.description}><textarea className={inputCls} rows={2} maxLength={600} value={edit.description} onChange={(e) => setEdit({ ...edit, description: e.target.value })} /></F>
          <div className="grid gap-4 md:grid-cols-2">
            <F label="Coupon" hint="Works only while the campaign is live. Create it in Discounts." error={f.couponId}>
              <select className={inputCls} value={edit.couponId ?? ""} onChange={(e) => setEdit({ ...edit, couponId: e.target.value || null })}>
                <option value="">No coupon</option>
                {coupons.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
              </select>
            </F>
            <F label="Collection" hint="Linked from the campaign band." error={f.collectionId}>
              <select className={inputCls} value={edit.collectionId ?? ""} onChange={(e) => setEdit({ ...edit, collectionId: e.target.value || null })}>
                <option value="">No collection</option>
                {collections.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
              </select>
            </F>
          </div>
          <fieldset>
            <legend className="field-label">Banners ({edit.bannerIds.length})</legend>
            <div className="max-h-48 space-y-1 overflow-y-auto rounded-xl border border-line p-2">
              {banners.map((b) => (
                <Toggle key={b.id} label={`${b.label}${b.campaignId && b.campaignId !== edit.id ? " (in another campaign)" : ""}`} checked={edit.bannerIds.includes(b.id)} onChange={(on) => setEdit({ ...edit, bannerIds: on ? [...edit.bannerIds, b.id] : edit.bannerIds.filter((x) => x !== b.id) })} />
              ))}
              {!banners.length && <p className="p-2 text-sm text-muted">No banners yet. Add them in Homepage & content.</p>}
            </div>
            {f.bannerIds ? <span className="field-error block">{f.bannerIds}</span> : <span className="field-hint block">Ticked banners show only while the campaign is live.</span>}
          </fieldset>
          <Toggle label="Switched on (goes live at the start date, ends at the end date)" checked={edit.isEnabled} onChange={(v) => setEdit({ ...edit, isEnabled: v })} />
          <div className="flex flex-wrap gap-2">
            <Btn variant="accent" pending={a.pending} onClick={() => a.run(() => saveCampaignAction({ ...edit, startsAt: edit.startsAt || null, endsAt: edit.endsAt || null }), { onOk: () => setEdit(null) })}>Save campaign</Btn>
            <Btn variant="outline" onClick={() => { setEdit(null); a.clear(); }}>Cancel</Btn>
          </div>
          <ResultNote result={a.result} />
        </section>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Btn variant="accent" onClick={() => { a.clear(); setEdit({ ...EMPTY }); }}>New campaign</Btn>
          <span className="text-sm text-muted">or start from</span>
          {PRESETS.map(([id, label]) => <Btn key={id} variant="outline" pending={a.pending} onClick={() => a.run(() => createCampaignFromPresetAction(id))}>{label}</Btn>)}
          <ResultNote result={a.result} />
        </div>
      )}
      <ul className="space-y-3">
        {campaigns.map((c) => (
          <li key={c.id} className="card p-5 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-bold">{c.name}</p>
              <Badge tone={STATE_TONE[c.state]}>{c.state}{c.state === "draft" && c.startsAt && c.endsAt && !c.isEnabled ? " (off)" : ""}</Badge>
            </div>
            <p className="mt-1 text-muted">{when(c.startsAt)} → {when(c.endsAt)}</p>
            <p className="mt-1 text-muted">
              {c.bannerIds.length} banner{c.bannerIds.length === 1 ? "" : "s"}
              {c.couponId ? ` · coupon ${coupons.find((x) => x.id === c.couponId)?.label ?? ""}` : " · no coupon"}
              {c.collectionId ? ` · ${collections.find((x) => x.id === c.collectionId)?.label ?? "collection"}` : ""}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Btn variant="outline" onClick={() => { a.clear(); const { state: _s, ...rest } = c; void _s; setEdit(rest); }}>Edit</Btn>
              <Btn variant="danger" pending={a.pending} onClick={() => a.run(() => deleteCampaignAction(c.id), { confirm: `Delete “${c.name}”? Its banners are switched off; the coupon and collection stay.` })}>Delete</Btn>
            </div>
          </li>
        ))}
        {!campaigns.length && <li className="card p-8 text-center text-muted">No campaigns yet. Start from a preset above.</li>}
      </ul>
    </div>
  );
}

// ── Shop the look ──────────────────────────────────────────────────────────

export type LookAdminRow = { id: string; imageUrl: string; caption: string; instagramUrl: string; productIds: string[]; sortOrder: number; isActive: boolean };
const EMPTY_LOOK = { caption: "", instagramUrl: "", productIds: [] as string[], sortOrder: 100, isActive: true, imageUrl: "" };

export function LookManager({ looks, products }: { looks: LookAdminRow[]; products: { id: string; name: string }[] }) {
  const a = useAdminAction();
  const [edit, setEdit] = useState<(typeof EMPTY_LOOK & { id?: string; preview?: string }) | null>(null);
  const [picked, setPicked] = useState<{ file: File; url: string } | null>(null);
  const file = picked?.file ?? null;
  const fileUrl = picked?.url ?? null;
  const setFile = (f: File | null) => {
    if (picked) URL.revokeObjectURL(picked.url);
    setPicked(f ? { file: f, url: URL.createObjectURL(f) } : null);
  };
  const [filter, setFilter] = useState("");
  const f = a.fields;
  const name = (id: string) => products.find((p) => p.id === id)?.name ?? "Removed product";
  const save = () => {
    if (!edit) return;
    const form = new FormData();
    const { preview: _p, ...data } = edit;
    void _p;
    form.set("data", JSON.stringify({ ...data, id: edit.id ?? null }));
    if (file) form.set("image", file);
    return a.run(() => saveLookAction(form), { onOk: () => { setEdit(null); setFile(null); } });
  };
  return (
    <div className="space-y-4">
      {edit ? (
        <section className="card space-y-4 p-5">
          <h3 className="font-bold">{edit.id ? "Edit look" : "New look"}</h3>
          <div className="grid gap-4 md:grid-cols-[160px_1fr]">
            <div className="aspect-square overflow-hidden rounded-xl bg-paper">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {(fileUrl || edit.preview) && <img src={fileUrl ?? edit.preview} alt="" className="h-full w-full object-cover" />}
            </div>
            <div className="space-y-3">
              <F label={edit.id ? "Replace photo (optional)" : "Photo"} hint="JPG, PNG or WebP, up to 8 MB. Save the image from your Instagram post and upload it here." error={f.image}>
                <input type="file" accept="image/jpeg,image/png,image/webp" className="block w-full text-sm" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
              </F>
              {!file && <F label="…or paste an image link" hint="A direct https link to a JPG/PNG/WebP. It's copied to the shop's storage." error={f.url}><input className={inputCls} maxLength={1000} value={edit.imageUrl} onChange={(e) => setEdit({ ...edit, imageUrl: e.target.value })} placeholder="https://…/photo.jpg" /></F>}
            </div>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <F label="Instagram post link (optional)" error={f.instagramUrl}><input className={inputCls} maxLength={300} value={edit.instagramUrl} onChange={(e) => setEdit({ ...edit, instagramUrl: e.target.value })} placeholder="https://www.instagram.com/p/…" /></F>
            <F label="Order" hint="Lower numbers show first." error={f.sortOrder}><input type="number" min={0} max={10000} className={inputCls} value={edit.sortOrder} onChange={(e) => setEdit({ ...edit, sortOrder: Number(e.target.value) })} /></F>
          </div>
          <F label="Caption (optional)" error={f.caption}><input className={inputCls} maxLength={300} value={edit.caption} onChange={(e) => setEdit({ ...edit, caption: e.target.value })} /></F>
          <fieldset>
            <legend className="field-label">Products in this photo ({edit.productIds.length})</legend>
            <input className={inputCls} placeholder="Filter products…" aria-label="Filter products" value={filter} onChange={(e) => setFilter(e.target.value)} />
            {f.productIds && <span className="field-error block">{f.productIds}</span>}
          <div className="mt-2 max-h-52 space-y-1 overflow-y-auto rounded-xl border border-line p-2">
            {products.filter((p) => p.name.toLowerCase().includes(filter.toLowerCase())).map((p) => (
              <Toggle key={p.id} label={p.name} checked={edit.productIds.includes(p.id)} onChange={(on) => setEdit({ ...edit, productIds: on ? [...edit.productIds, p.id].slice(0, 12) : edit.productIds.filter((x) => x !== p.id) })} />
            ))}
          </div>
          </fieldset>
          <Toggle label="Shown on the homepage" checked={edit.isActive} onChange={(v) => setEdit({ ...edit, isActive: v })} />
          <div className="flex flex-wrap gap-2">
            <Btn variant="accent" pending={a.pending} onClick={save}>Save look</Btn>
            <Btn variant="outline" onClick={() => { setEdit(null); setFile(null); a.clear(); }}>Cancel</Btn>
          </div>
          <ResultNote result={a.result} />
        </section>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <Btn variant="accent" onClick={() => { a.clear(); setFile(null); setEdit({ ...EMPTY_LOOK }); }}>Add a look</Btn>
          <ResultNote result={a.result} />
        </div>
      )}
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {looks.map((l) => (
          <li key={l.id} className="card overflow-hidden text-sm">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={l.imageUrl} alt="" loading="lazy" className={`aspect-square w-full object-cover ${l.isActive ? "" : "opacity-50"}`} />
            <div className="space-y-2 p-3">
              {l.caption && <p className="line-clamp-2">{l.caption}</p>}
              <p className="text-xs text-muted">{l.productIds.map(name).join(", ")}</p>
              <div className="flex flex-wrap gap-2">
                <Btn variant="outline" onClick={() => { a.clear(); setFile(null); setEdit({ id: l.id, caption: l.caption, instagramUrl: l.instagramUrl, productIds: l.productIds, sortOrder: l.sortOrder, isActive: l.isActive, imageUrl: "", preview: l.imageUrl }); }}>Edit</Btn>
                <Btn variant="outline" pending={a.pending} onClick={() => a.run(() => toggleLookAction(l.id, !l.isActive))}>{l.isActive ? "Hide" : "Show"}</Btn>
                <Btn variant="danger" pending={a.pending} onClick={() => a.run(() => deleteLookAction(l.id), { confirm: "Delete this look and its photo?" })}>Delete</Btn>
              </div>
            </div>
          </li>
        ))}
        {!looks.length && <li className="card p-6 text-center text-muted sm:col-span-2 lg:col-span-3">No looks yet.</li>}
      </ul>
    </div>
  );
}

// ── Loyalty points (customer page) and referrals ───────────────────────────

export function PointsAdjust({ customerId }: { customerId: string }) {
  const a = useAdminAction();
  const [points, setPoints] = useState("");
  const [note, setNote] = useState("");
  const f = a.fields;
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-[110px_1fr] gap-2">
        <F label="Points" error={f.points}><input type="number" step={1} className={inputCls} value={points} onChange={(e) => setPoints(e.target.value)} placeholder="+50 / -20" /></F>
        <F label="Reason" error={f.note}><input className={inputCls} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Goodwill for a late order" /></F>
      </div>
      <Btn variant="outline" pending={a.pending} onClick={() => a.run(() => adjustPointsAction({ customerId, points: Number(points), note }), { onOk: () => { setPoints(""); setNote(""); } })}>Adjust points</Btn>
      <ResultNote result={a.result} />
    </div>
  );
}

export function VoidReferral({ id }: { id: string }) {
  const a = useAdminAction();
  return (
    <span className="inline-flex flex-col items-end gap-1">
      <Btn variant="danger" pending={a.pending} onClick={() => a.run(() => voidReferralAction(id, "Voided by the team"), { confirm: "Void this referral? The referrer won't get a reward for it." })}>Void</Btn>
      <ResultNote result={a.result} />
    </span>
  );
}
