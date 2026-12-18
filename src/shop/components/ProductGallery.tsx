"use client";

import Image from "next/image";
import dynamic from "next/dynamic";
import { useRef, useState } from "react";
import { Box, ChevronLeft, ChevronRight, LoaderCircle, Play, Timer } from "lucide-react";
import type { ProductImage, ProductMedia } from "@/shop/lib/types";
import { ProductPlaceholder } from "./ui";

const Model3D = dynamic(() => import("./ModelPreview"), {
  ssr: false,
  loading: () => (
    <div className="flex h-full items-center justify-center text-ink-300"><LoaderCircle className="h-6 w-6 animate-spin text-accent" /></div>
  ),
});

type Item = { kind: "image"; url: string; alt: string | null } | { kind: "video" | "timelapse"; url: string; poster: string | null; title: string | null };

/**
 * Gallery with thumbnails, arrows, product videos / printing timelapses and an optional 3D tab.
 * Videos are always muted, load nothing until chosen (preload="none"), play on hover with a mouse
 * and otherwise only when the shopper presses play. They never autoplay with sound.
 */
export function ProductGallery({ images, media = [], name, modelUrl, compact = false }: { images: ProductImage[]; media?: ProductMedia[]; name: string; modelUrl?: string | null; compact?: boolean }) {
  const [i, setI] = useState(0);
  const [show3d, setShow3d] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const items: Item[] = [
    ...images.map((im) => ({ kind: "image" as const, url: im.url, alt: im.alt })),
    ...media.map((m) => ({ kind: m.kind, url: m.url, poster: m.posterUrl ?? images[0]?.url ?? null, title: m.title })),
  ];
  const total = items.length;
  const current = items[i];
  const go = (d: number) => {
    setShow3d(false);
    setI((x) => (x + d + total) % total);
  };
  const hoverPlay = (on: boolean) => {
    const v = videoRef.current;
    if (!v || !window.matchMedia("(hover: hover)").matches || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    v.muted = on ? true : v.muted;
    if (on) v.play().catch(() => {});
    else v.pause();
  };
  const label = (it: Item, n: number) => (it.kind === "image" ? `Show photo ${n + 1}` : `Play ${it.title || (it.kind === "timelapse" ? "printing timelapse" : "video")}`);

  return (
    <div className={compact ? "" : "lg:sticky lg:top-36"}>
      <div className="relative aspect-square overflow-hidden rounded-[var(--radius-card)] border border-line bg-paper-2">
        {show3d && modelUrl ? (
          <div className="absolute inset-0 bg-ink-900"><Model3D url={modelUrl} /></div>
        ) : current?.kind === "image" ? (
          <Image key={current.url} src={current.url} alt={current.alt ?? `${name} — photo ${i + 1}`} fill priority={!compact && i === 0} sizes="(min-width:1024px) 50vw, 100vw" className="animate-rise object-cover" />
        ) : current ? (
          <div className="absolute inset-0 bg-ink-900" onMouseEnter={() => hoverPlay(true)} onMouseLeave={() => hoverPlay(false)}>
            <video key={current.url} ref={videoRef} src={current.url} poster={current.poster ?? undefined} muted loop playsInline controls preload="none" className="h-full w-full object-contain" aria-label={current.title || `${name} — ${current.kind === "timelapse" ? "printing timelapse" : "video"}`} />
            {current.kind === "timelapse" && <span className="pointer-events-none absolute left-3 top-3 rounded-full bg-ink-900/80 px-2.5 py-1 text-xs font-bold text-accent">Printing timelapse</span>}
          </div>
        ) : (
          <ProductPlaceholder name={name} className="h-full w-full" />
        )}
        {total > 1 && !show3d && (
          <>
            <button type="button" onClick={() => go(-1)} className="absolute left-3 top-1/2 inline-flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-white/90 shadow hover:bg-white" aria-label="Previous"><ChevronLeft className="h-5 w-5" /></button>
            <button type="button" onClick={() => go(1)} className="absolute right-3 top-1/2 inline-flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-white/90 shadow hover:bg-white" aria-label="Next"><ChevronRight className="h-5 w-5" /></button>
            {current?.kind === "image" && <span className="absolute bottom-3 right-3 rounded-full bg-ink-900/80 px-2.5 py-1 font-mono text-xs text-white">{i + 1}/{total}</span>}
          </>
        )}
      </div>
      {(total > 1 || modelUrl) && (
        <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
          {items.map((it, n) => {
            const thumb = it.kind === "image" ? it.url : it.poster;
            return (
              <button key={it.url} type="button" onClick={() => { setShow3d(false); setI(n); }} aria-label={label(it, n)} aria-current={!show3d && n === i} className={`relative h-16 w-16 shrink-0 overflow-hidden rounded-xl border-2 bg-ink-900 sm:h-20 sm:w-20 ${!show3d && n === i ? "border-accent" : "border-transparent opacity-80 hover:opacity-100"}`}>
                {thumb && <Image src={thumb} alt="" fill sizes="80px" className="object-cover" />}
                {it.kind !== "image" && (
                  <span className="absolute inset-0 flex flex-col items-center justify-center gap-0.5 bg-ink-900/40 text-[0.6rem] font-bold uppercase text-white">
                    {it.kind === "timelapse" ? <Timer className="h-5 w-5" aria-hidden="true" /> : <Play className="h-5 w-5 fill-white" aria-hidden="true" />}
                    {it.kind === "timelapse" ? "Print" : "Video"}
                  </span>
                )}
              </button>
            );
          })}
          {modelUrl && (
            <button type="button" onClick={() => setShow3d(true)} aria-pressed={show3d} className={`inline-flex h-16 w-16 shrink-0 flex-col items-center justify-center gap-0.5 rounded-xl border-2 bg-ink-900 text-[0.65rem] font-bold uppercase text-accent sm:h-20 sm:w-20 ${show3d ? "border-accent" : "border-transparent"}`}>
              <Box className="h-5 w-5" /> 3D
            </button>
          )}
        </div>
      )}
    </div>
  );
}
