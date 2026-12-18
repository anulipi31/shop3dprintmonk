"use client";

import Image from "next/image";
import { useEffect, useMemo, useState } from "react";
import { Camera, CircleCheck, LoaderCircle, Star, X } from "lucide-react";
import { shopHref } from "@/shop/config";
import { shrinkPhoto } from "./photo-resize";
import { ProductPlaceholder } from "./ui";

/** One product's review on /review/<token>: stars, text and up to 3 photos. */
export function OrderReviewForm({ token, product }: { token: string; product: { id: string; name: string; image: string | null; reviewed: boolean } }) {
  const [rating, setRating] = useState(0);
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [photos, setPhotos] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(product.reviewed ? "You've reviewed this product. Thank you!" : null);
  const previews = useMemo(() => photos.map((f) => URL.createObjectURL(f)), [photos]);
  useEffect(() => () => previews.forEach((u) => URL.revokeObjectURL(u)), [previews]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!rating) return setError("Choose a star rating.");
    if (text.trim().length < 10) return setError("Tell others a little more (at least 10 characters).");
    const form = new FormData();
    form.set("token", token);
    form.set("productId", product.id);
    form.set("rating", String(rating));
    form.set("title", title);
    form.set("body", text);
    photos.forEach((p) => form.append("photos", p));
    setBusy(true);
    try {
      const res = await fetch(shopHref("/api/reviews/order"), { method: "POST", body: form, credentials: "same-origin" });
      const data = (await res.json().catch(() => ({}))) as { error?: string; message?: string; fields?: Record<string, string> };
      if (!res.ok) throw new Error(data.fields?.body ?? data.error ?? "Couldn't submit your review.");
      setDone(data.message ?? "Thanks for your review!");
    } catch (err) {
      setError(err instanceof Error && err.message !== "Failed to fetch" ? err.message : "Network error — check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card p-5" aria-label={`Review ${product.name}`}>
      <div className="flex items-center gap-3">
        <span className="relative h-14 w-14 shrink-0 overflow-hidden rounded-xl border border-line">
          {product.image ? <Image src={product.image} alt="" fill sizes="56px" className="object-cover" /> : <ProductPlaceholder name={product.name} className="h-full w-full" />}
        </span>
        <h2 className="font-bold">{product.name}</h2>
      </div>
      {done ? (
        <p role="status" className="mt-4 flex items-center gap-2 text-sm text-success"><CircleCheck className="h-5 w-5" /> {done}</p>
      ) : (
        <form className="mt-4 space-y-4" onSubmit={submit}>
          <fieldset>
            <legend className="field-label">Your rating</legend>
            <div className="flex gap-1">
              {[1, 2, 3, 4, 5].map((n) => (
                <button key={n} type="button" onClick={() => setRating(n)} aria-label={`${n} star${n > 1 ? "s" : ""}`} aria-pressed={rating === n} className="rounded p-1">
                  <Star className={`h-7 w-7 ${n <= rating ? "fill-accent text-accent" : "text-ink-300"}`} />
                </button>
              ))}
            </div>
          </fieldset>
          <div>
            <label htmlFor={`t-${product.id}`} className="field-label">Title <span className="font-normal text-muted">(optional)</span></label>
            <input id={`t-${product.id}`} className="input" maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div>
            <label htmlFor={`b-${product.id}`} className="field-label">Your review</label>
            <textarea id={`b-${product.id}`} className="input" rows={4} maxLength={3000} value={text} onChange={(e) => setText(e.target.value)} placeholder="How's the print quality, size and finish?" />
          </div>
          <div>
            <p className="field-label">Photos <span className="font-normal text-muted">(optional, up to 3)</span></p>
            <div className="flex flex-wrap gap-2">
              {previews.map((u, n) => (
                <span key={u} className="relative h-20 w-20 overflow-hidden rounded-xl border border-line">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={u} alt={`Photo ${n + 1}`} className="h-full w-full object-cover" />
                  <button type="button" aria-label={`Remove photo ${n + 1}`} onClick={() => setPhotos(photos.filter((_, k) => k !== n))} className="absolute right-1 top-1 rounded-full bg-white/90 p-1"><X className="h-3 w-3" /></button>
                </span>
              ))}
              {photos.length < 3 && (
                <label className="flex h-20 w-20 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-line text-xs text-muted hover:bg-paper">
                  <Camera className="h-5 w-5" /> Add
                  <input type="file" accept="image/jpeg,image/png,image/webp" multiple className="sr-only" onChange={async (e) => { const picked = Array.from(e.target.files ?? []).slice(0, 3 - photos.length); e.target.value = ""; if (picked.length) setPhotos([...photos, ...(await Promise.all(picked.map((f) => shrinkPhoto(f))))]); }} />
                </label>
              )}
            </div>
          </div>
          {error && <p role="alert" className="field-error">{error}</p>}
          <button type="submit" disabled={busy} className="inline-flex h-11 items-center gap-2 rounded-full bg-ink-900 px-6 font-semibold text-white disabled:opacity-60">{busy && <LoaderCircle className="h-4 w-4 animate-spin" />} Submit review</button>
        </form>
      )}
    </section>
  );
}
