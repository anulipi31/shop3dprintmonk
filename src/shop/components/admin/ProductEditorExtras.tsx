"use client";

/**
 * Phase 1 product-editor sections: videos & timelapses, colour swatches, the live-preview box for
 * text personalisation, and gift-finder tags. Kept apart from ProductEditor.tsx to keep that file
 * readable; everything here only edits the editor state — the server validates on save.
 */
import Image from "next/image";
import { useState } from "react";
import { ArrowDown, ArrowUp, Film, ImagePlus, LoaderCircle, Trash2, X } from "lucide-react";
import { shopHref } from "@/shop/config";
import { VIDEO_MAX_BYTES, VIDEO_MAX_MB, videoExtension } from "@/shop/lib/media";
import { DEFAULT_PREVIEW, FONT_LABELS } from "@/shop/lib/preview";
import { PersonalisationPreview } from "../PersonalisationPreview";
import type { EditorImage, EditorMedia } from "@/shop/lib/product-editor";
import { isColourAxis, swatchStyle } from "@/shop/lib/swatches";
import { PREVIEW_FONTS, type PreviewFont, type Swatch, type TextPreview } from "@/shop/lib/types";
import { F, inputCls, Toggle } from "./kit";

/** Admin image upload through the existing (size-limited, content-sniffed) upload route. */
export async function uploadImage(file: File, folder: string): Promise<{ url: string; path: string }> {
  const fd = new FormData();
  fd.append("file", file);
  fd.append("folder", folder);
  const res = await fetch(shopHref("/admin/api/upload"), { method: "POST", body: fd });
  const data = (await res.json().catch(() => ({}))) as { url?: string; path?: string; error?: string };
  if (!res.ok || !data.url) throw new Error(data.error ?? "Upload failed");
  return { url: data.url, path: data.path! };
}

async function postVideo<T>(payload: unknown): Promise<T> {
  const res = await fetch(shopHref("/admin/api/upload/video"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error ?? "Upload failed");
  return data;
}

/** Videos go straight to storage with a signed URL (too big for a function body), then the server checks them. */
async function uploadVideo(file: File, onProgress: (pct: number) => void): Promise<{ url: string; path: string }> {
  if (!videoExtension(file.name)) throw new Error("Use an MP4 or WebM video.");
  if (file.size > VIDEO_MAX_BYTES) throw new Error(`Videos must be under ${VIDEO_MAX_MB} MB.`);
  const { signedUrl, path } = await postVideo<{ signedUrl: string; path: string }>({ step: "sign", name: file.name, size: file.size });
  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", signedUrl);
    xhr.setRequestHeader("x-upsert", "false");
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`Upload failed (${xhr.status}). Please retry.`)));
    xhr.onerror = () => reject(new Error("Network error during upload. Please retry."));
    const body = new FormData();
    body.append("cacheControl", "31536000");
    body.append("", file);
    xhr.send(body);
  });
  return postVideo<{ url: string; path: string }>({ step: "confirm", path });
}

// ── Videos & timelapses ────────────────────────────────────────────────────
export function MediaEditor({ value, onChange, onBusy }: { value: EditorMedia[]; onChange: (fn: (m: EditorMedia[]) => EditorMedia[]) => void; onBusy: (busy: boolean) => void }) {
  const [progress, setProgress] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const upd = (i: number, patch: Partial<EditorMedia>) => onChange((m) => m.map((x, n) => (n === i ? { ...x, ...patch } : x)));
  const move = (from: number, to: number) => onChange((m) => {
    if (to < 0 || to >= m.length) return m;
    const c = [...m];
    const [x] = c.splice(from, 1);
    c.splice(to, 0, x);
    return c;
  });

  async function add(file: File | undefined, kind: EditorMedia["kind"]) {
    if (!file) return;
    setErr(null);
    onBusy(true);
    setProgress(0);
    try {
      const r = await uploadVideo(file, setProgress);
      onChange((m) => [...m, { kind, url: r.url, storagePath: r.path, posterUrl: "", posterPath: null, title: kind === "timelapse" ? "Printing timelapse" : "" }]);
    } catch (e) {
      setErr(`${file.name}: ${e instanceof Error ? e.message : "failed"}`);
    }
    setProgress(null);
    onBusy(false);
  }
  async function poster(i: number, file: File | undefined) {
    if (!file) return;
    setErr(null);
    onBusy(true);
    try {
      const r = await uploadImage(file, "posters");
      upd(i, { posterUrl: r.url, posterPath: r.path });
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Upload failed");
    }
    onBusy(false);
  }

  return (
    <div>
      {value.length > 0 && (
        <ul className="mb-3 space-y-3">
          {value.map((m, i) => (
            <li key={m.url} className="flex flex-wrap items-start gap-3 rounded-xl border border-line p-3">
              <div className="relative h-20 w-20 shrink-0 overflow-hidden rounded-lg bg-paper-2">
                {m.posterUrl ? <Image src={m.posterUrl} alt="" fill sizes="80px" className="object-cover" /> : <Film className="absolute inset-0 m-auto h-6 w-6 text-muted" aria-hidden="true" />}
              </div>
              <div className="grid min-w-0 flex-1 gap-2 sm:grid-cols-2">
                <F label="Type">
                  <select className={inputCls} value={m.kind} onChange={(e) => upd(i, { kind: e.target.value as EditorMedia["kind"] })}>
                    <option value="video">Product video</option>
                    <option value="timelapse">Printing timelapse</option>
                  </select>
                </F>
                <F label="Title (optional)"><input className={inputCls} maxLength={120} value={m.title} onChange={(e) => upd(i, { title: e.target.value })} /></F>
                <div className="flex flex-wrap items-center gap-3 text-sm sm:col-span-2">
                  <a href={m.url} target="_blank" rel="noopener" className="font-semibold underline">Open video</a>
                  <label className="cursor-pointer font-semibold text-accent-ink">
                    {m.posterUrl ? "Replace poster" : "Add poster image"}
                    <input type="file" accept="image/jpeg,image/png,image/webp,image/avif" className="sr-only" onChange={(e) => { poster(i, e.target.files?.[0]); e.target.value = ""; }} />
                  </label>
                  {m.posterUrl && <button type="button" className="text-muted hover:text-danger" onClick={() => upd(i, { posterUrl: "", posterPath: null })}>Remove poster</button>}
                  {!m.posterUrl && <span className="text-xs text-muted">Without a poster the first photo is shown.</span>}
                </div>
              </div>
              <div className="flex gap-1">
                <button type="button" onClick={() => move(i, i - 1)} aria-label="Move up" className="rounded p-1.5 hover:bg-paper"><ArrowUp className="h-4 w-4" /></button>
                <button type="button" onClick={() => move(i, i + 1)} aria-label="Move down" className="rounded p-1.5 hover:bg-paper"><ArrowDown className="h-4 w-4" /></button>
                <button type="button" onClick={() => onChange((x) => x.filter((_, n) => n !== i))} aria-label="Remove video" className="rounded p-1.5 text-muted hover:text-danger"><Trash2 className="h-4 w-4" /></button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {value.length < 6 && (
        <div className="flex flex-wrap gap-2">
          {(["video", "timelapse"] as const).map((kind) => (
            <label key={kind} className={`inline-flex h-10 cursor-pointer items-center justify-center gap-2 rounded-full border border-line bg-white px-4 text-sm font-semibold hover:bg-paper ${progress != null ? "pointer-events-none opacity-60" : ""}`}>
              {progress != null ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Film className="h-4 w-4" />}
              {progress != null ? `Uploading… ${progress}%` : kind === "video" ? "Add video" : "Add printing timelapse"}
              <input type="file" accept="video/mp4,video/webm,.mp4,.webm" className="sr-only" disabled={progress != null} onChange={(e) => { add(e.target.files?.[0], kind); e.target.value = ""; }} />
            </label>
          ))}
        </div>
      )}
      {err && <p className="field-error">{err}</p>}
    </div>
  );
}

// ── Colour swatches ────────────────────────────────────────────────────────
/** One row per value of every colour-like option (Colour, Shade, Finish…). */
export function SwatchEditor({ values, swatches, onChange, onBusy }: { values: string[]; swatches: Record<string, Swatch>; onChange: (s: Record<string, Swatch>) => void; onBusy: (b: boolean) => void }) {
  const [err, setErr] = useState<string | null>(null);
  if (!values.length) return <p className="text-sm text-muted">Add a variant option called “Colour” (or Shade / Finish) to pick swatches.</p>;
  const put = (v: string, s: Swatch | null) => {
    const next = { ...swatches };
    if (s && (s.hex || s.imageUrl)) next[v] = s;
    else delete next[v];
    onChange(next);
  };
  return (
    <div>
      <ul className="grid gap-2 sm:grid-cols-2">
        {values.map((v) => {
          const s = swatches[v];
          const st = swatchStyle(v, swatches);
          return (
            <li key={v} className="flex items-center gap-3 rounded-xl border border-line p-2">
              <span className="relative h-9 w-9 shrink-0 overflow-hidden rounded-full border border-line" style={{ background: st?.background ?? "transparent" }} aria-hidden="true">
                {st?.image && <Image src={st.image} alt="" fill sizes="36px" className="object-cover" />}
              </span>
              <span className="min-w-0 flex-1 truncate text-sm font-semibold">{v}{!s && st && <span className="ml-1 text-xs font-normal text-muted">(auto)</span>}</span>
              <input type="color" aria-label={`Colour for ${v}`} className="h-8 w-10 cursor-pointer rounded border border-line" value={s?.hex ?? "#cccccc"} onChange={(e) => put(v, { ...s, hex: e.target.value })} />
              <label className="cursor-pointer rounded p-1.5 hover:bg-paper" title="Upload a swatch image">
                <ImagePlus className="h-4 w-4" aria-hidden="true" />
                <span className="sr-only">Upload swatch image for {v}</span>
                <input type="file" accept="image/jpeg,image/png,image/webp,image/avif" className="sr-only" onChange={async (e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (!f) return;
                  setErr(null);
                  onBusy(true);
                  try { put(v, { ...s, imageUrl: (await uploadImage(f, "swatches")).url }); } catch (x) { setErr(x instanceof Error ? x.message : "Upload failed"); }
                  onBusy(false);
                }} />
              </label>
              {s && <button type="button" onClick={() => put(v, null)} className="rounded p-1.5 text-muted hover:text-danger" aria-label={`Clear swatch for ${v}`}><X className="h-4 w-4" /></button>}
            </li>
          );
        })}
      </ul>
      {err && <p className="field-error">{err}</p>}
    </div>
  );
}

/** Distinct values of colour-like option axes, in variant order. */
export const colourValues = (optionNames: string[], variants: { options: Record<string, string> }[]) =>
  [...new Set(optionNames.filter(isColourAxis).flatMap((n) => variants.map((v) => v.options[n]?.trim()).filter(Boolean) as string[]))].slice(0, 100);

// ── Live personalisation preview (text options) ────────────────────────────
export function PreviewBuilder({ value, onChange, images, sample }: { value: TextPreview | undefined; onChange: (p: TextPreview | undefined) => void; images: EditorImage[]; sample: string }) {
  const p = value;
  const num = (k: keyof TextPreview, label: string, min: number, max: number, step = 1) => (
    <F label={label}>
      <input type="number" className="input w-20 py-1.5 text-sm" min={min} max={max} step={step} value={p ? (p[k] as number) : 0} onChange={(e) => p && onChange({ ...p, [k]: Math.min(max, Math.max(min, Number(e.target.value) || 0)) })} />
    </F>
  );
  return (
    <div className="mt-3 rounded-xl bg-paper p-3">
      <Toggle label="Show a live preview on the product photo" checked={!!p} onChange={(on) => onChange(on ? { ...DEFAULT_PREVIEW } : undefined)} />
      {p && (
        <div className="mt-3 grid gap-4 md:grid-cols-[1fr_200px]">
          <div className="flex flex-wrap gap-3">
            <F label="Photo">
              <select className="input py-1.5 text-sm" value={p.image} onChange={(e) => onChange({ ...p, image: Number(e.target.value) })}>
                {(images.length ? images : [{ url: "" }]).map((_, n) => <option key={n} value={n}>Photo {n + 1}</option>)}
              </select>
            </F>
            {num("x", "Left %", 0, 99)}
            {num("y", "Top %", 0, 99)}
            {num("w", "Width %", 1, 100)}
            {num("h", "Height %", 1, 100)}
            {num("maxSize", "Max text size %", 2, 50, 0.5)}
            <F label="Font">
              <select className="input py-1.5 text-sm" value={p.font} onChange={(e) => onChange({ ...p, font: e.target.value as PreviewFont })}>
                {PREVIEW_FONTS.map((f) => <option key={f} value={f}>{FONT_LABELS[f]}</option>)}
              </select>
            </F>
            <F label="Colour"><input type="color" className="h-9 w-12 cursor-pointer rounded border border-line" value={p.color} onChange={(e) => onChange({ ...p, color: e.target.value })} /></F>
            <p className="w-full text-xs text-muted">Positions are % of the photo. The preview is only a guide for customers — what you print comes from the order.</p>
          </div>
          <PersonalisationPreview url={images[p.image]?.url ?? images[0]?.url} preview={p} text={sample || "Your text"} showBox />
        </div>
      )}
    </div>
  );
}

// ── Gift finder tags ───────────────────────────────────────────────────────
export function GiftTags({ label, options, value, onChange }: { label: string; options: string[]; value: string[]; onChange: (v: string[]) => void }) {
  const all = [...new Set([...options, ...value])];
  return (
    <fieldset>
      <legend className="text-sm font-semibold">{label}</legend>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {all.map((o) => {
          const on = value.includes(o);
          return (
            <button key={o} type="button" aria-pressed={on} onClick={() => onChange(on ? value.filter((x) => x !== o) : [...value, o])} className={`rounded-full border px-3 py-1 text-xs font-semibold ${on ? "border-accent bg-accent/15 text-accent-ink" : "border-line text-muted hover:border-accent"}`}>
              {o}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

