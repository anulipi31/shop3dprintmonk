"use client";

import dynamic from "next/dynamic";
import { useEffect, useMemo, useRef, useState } from "react";
import { Box, FileUp, LoaderCircle, Minus, Plus, ShoppingBag, TriangleAlert } from "lucide-react";
import { extensionOf } from "@/lib/files";
import { formatINR } from "@/shop/lib/money";
import { mainSiteHref } from "@/shop/config";
import type { PublicCart } from "@/shop/server/serialize";
import { api, ApiError } from "./api";
import { useShop } from "./ShopProvider";
import { Notice } from "./ui";

// three.js is only downloaded once a customer picks a file.
const ModelViewer = dynamic(() => import("@/components/three/ModelViewer"), { ssr: false, loading: () => <ViewerPlaceholder busy /> });

type Material = { slug: string; name: string; technology: "fdm" | "sla"; colours: string | null };
type Props = {
  materials: Material[];
  colours: string[];
  qualities: { id: string; label: string; detail: string }[];
  maxMb: number;
  maxQty: number;
};
type Price =
  | { ok: true; unitPrice: number; quantity: number; lineTotal: number; grams: number; sizeMm: [number, number, number]; materialName: string; notes: string[] }
  | { ok: false; quote: true; reasons: string[] };
type Measured = { id: string; analysis: { sizeMm: number[]; volumeCm3: number; triangles: number; watertight: boolean | null } };

function ViewerPlaceholder({ busy = false }: { busy?: boolean }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 text-sm text-ink-300">
      {busy ? <LoaderCircle className="h-6 w-6 animate-spin text-accent" /> : <Box className="h-8 w-8 text-ink-300" />}
      {busy ? "Reading your model…" : "Your 3D preview appears here"}
    </div>
  );
}

const QUOTE_URL = mainSiteHref("/get-a-quote");

function upload(signedUrl: string, file: File, onProgress: (pct: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", signedUrl);
    xhr.setRequestHeader("x-upsert", "false");
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`Upload failed (${xhr.status}). Please try again.`)));
    xhr.onerror = () => reject(new Error("Network error during upload. Please try again."));
    const body = new FormData();
    body.append("cacheControl", "3600");
    body.append("", file);
    xhr.send(body);
  });
}

export function CustomPrintForm({ materials, colours, qualities, maxMb, maxQty }: Props) {
  const { setCart, setDrawerOpen, toast } = useShop();
  const [file, setFile] = useState<File | null>(null);
  const [positions, setPositions] = useState<Float32Array | null>(null);
  const [stage, setStage] = useState<"idle" | "reading" | "uploading" | "measuring" | "ready">("idle");
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [quoteOnly, setQuoteOnly] = useState<string | null>(null);
  const [measured, setMeasured] = useState<Measured | null>(null);

  const techs = useMemo(() => [...new Set(materials.map((m) => m.technology))], [materials]);
  const [technology, setTechnology] = useState<"fdm" | "sla">(techs[0] ?? "fdm");
  const techMaterials = materials.filter((m) => m.technology === technology);
  const [materialSlug, setMaterialSlug] = useState(techMaterials[0]?.slug ?? "");
  const [colour, setColour] = useState(colours[0] ?? "");
  const [quality, setQuality] = useState("standard");
  const [quantity, setQuantity] = useState(1);
  const [price, setPrice] = useState<Price | null>(null);
  const [pricing, setPricing] = useState(false);
  const [adding, setAdding] = useState(false);
  const seq = useRef(0);

  // Keep the material valid when the technology changes.
  const material = techMaterials.find((m) => m.slug === materialSlug) ?? techMaterials[0];
  const options = { technology, materialSlug: material?.slug ?? "", colour, quality, quantity };
  const optionsKey = JSON.stringify(options);

  // Server price for the stored file whenever the options change (debounced).
  useEffect(() => {
    if (!measured || !options.materialSlug) return;
    const my = ++seq.current;
    const t = setTimeout(async () => {
      setPricing(true);
      try {
        const r = await api<{ price: Price }>("/custom-print", { body: { step: "price", id: measured.id, options } });
        if (my === seq.current) setPrice(r.price);
      } catch (e) {
        if (my === seq.current) setError(e instanceof ApiError ? e.message : "Couldn't price this model.");
      }
      if (my === seq.current) setPricing(false);
    }, 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- optionsKey captures every option
  }, [measured, optionsKey]);

  async function pick(f: File | undefined) {
    if (!f) return;
    setError(null);
    setQuoteOnly(null);
    setMeasured(null);
    setPrice(null);
    setPositions(null);
    setFile(f);
    const ext = extensionOf(f.name);
    if (ext === "step" || ext === "stp") return setQuoteOnly("STEP files are priced by our team.");
    if (!["stl", "obj", "3mf"].includes(ext)) return setError("Upload an STL, OBJ or 3MF file.");
    if (f.size > maxMb * 1024 * 1024) return setQuoteOnly(`Files over ${maxMb} MB are priced by our team.`);
    try {
      // Preview in the browser (same reader as the quote form); the price comes from the server.
      setStage("reading");
      const { loadModel } = await import("@/lib/three/load-model");
      const m = await loadModel(f, ext);
      setPositions(m.positions);
      setStage("uploading");
      setProgress(0);
      const { signedUrl, path } = await api<{ signedUrl: string; path: string }>("/custom-print", { body: { step: "sign", name: f.name, size: f.size } });
      await upload(signedUrl, f, setProgress);
      setStage("measuring");
      const r = await api<Measured>("/custom-print", { body: { step: "measure", path, name: f.name } });
      setMeasured(r);
      setStage("ready");
    } catch (e) {
      setStage("idle");
      if (e instanceof ApiError && e.code === "quote") setQuoteOnly(e.message);
      else setError(e instanceof Error ? e.message : "We couldn't read this model. Please check the file.");
    }
  }

  async function add() {
    if (!measured) return;
    setAdding(true);
    setError(null);
    try {
      const r = await api<{ cart: PublicCart }>("/custom-print", { body: { step: "add", id: measured.id, options } });
      setCart(r.cart);
      toast("Custom print added to your cart");
      setDrawerOpen(true);
      // A print is priced once; start fresh for the next model.
      setMeasured(null);
      setPrice(null);
      setFile(null);
      setPositions(null);
      setStage("idle");
    } catch (e) {
      if (e instanceof ApiError && e.code === "quote") setQuoteOnly(e.message);
      else setError(e instanceof ApiError ? e.message : "Couldn't add to cart.");
    }
    setAdding(false);
  }

  const busy = stage === "reading" || stage === "uploading" || stage === "measuring";
  const dims = measured?.analysis.sizeMm;

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <div className="space-y-3">
        <div className="aspect-square overflow-hidden rounded-2xl border border-line bg-ink-950/[0.03]">
          {positions ? <ModelViewer positions={positions} /> : <ViewerPlaceholder busy={stage === "reading"} />}
        </div>
        <label className={`flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-full border-2 border-dashed border-line px-4 py-3 text-sm font-semibold hover:border-accent ${busy ? "pointer-events-none opacity-60" : ""}`}>
          <FileUp className="h-5 w-5 text-accent" aria-hidden="true" />
          {file ? "Choose a different file" : "Upload your 3D model"}
          <input type="file" className="sr-only" accept=".stl,.obj,.3mf,.step,.stp" disabled={busy} onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ""; }} />
        </label>
        <p className="text-center text-xs text-ink-500">STL, OBJ or 3MF up to {maxMb} MB, in millimetres. Your file stays private.</p>
        {file && (
          <p className="text-sm text-ink-600">
            <span className="font-semibold">{file.name}</span>
            {stage === "uploading" && ` — uploading ${progress}%`}
            {stage === "measuring" && " — measuring…"}
            {dims && ` — ${dims.join(" × ")} mm, ${measured!.analysis.volumeCm3} cm³`}
          </p>
        )}
        {measured?.analysis.watertight === false && <Notice tone="warning">The mesh has open edges. We&apos;ll check it before printing and contact you if it needs repair.</Notice>}
      </div>

      <div className="space-y-5">
        {quoteOnly && (
          <div className="space-y-3 rounded-2xl border border-accent/30 bg-accent/[0.05] p-4">
            <p className="flex items-start gap-2 text-sm"><TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden="true" />{quoteOnly}</p>
            <a href={QUOTE_URL} className="inline-flex h-11 items-center justify-center rounded-full bg-ink-900 px-5 text-sm font-semibold text-white hover:bg-ink-700">Request a quote</a>
          </div>
        )}
        {error && <Notice tone="danger">{error}</Notice>}

        <fieldset disabled={!measured || adding} className="space-y-5 disabled:opacity-60">
          {techs.length > 1 && (
            <div>
              <legend className="text-sm font-semibold">Process</legend>
              <div className="mt-2 grid grid-cols-2 gap-2">
                {techs.map((t) => (
                  <button key={t} type="button" onClick={() => { setTechnology(t); setMaterialSlug(materials.find((m) => m.technology === t)?.slug ?? ""); }} aria-pressed={technology === t}
                    className={`h-11 rounded-xl border text-sm font-semibold ${technology === t ? "border-ink-900 bg-ink-900 text-white" : "border-line bg-white"}`}>
                    {t === "fdm" ? "FDM (filament)" : "SLA (resin)"}
                  </button>
                ))}
              </div>
            </div>
          )}
          <label className="block">
            <span className="text-sm font-semibold">Material</span>
            <select value={material?.slug ?? ""} onChange={(e) => setMaterialSlug(e.target.value)} className="mt-2 h-11 w-full rounded-xl border border-line bg-white px-3 text-sm">
              {techMaterials.map((m) => <option key={m.slug} value={m.slug}>{m.name}</option>)}
            </select>
          </label>
          <div>
            <span className="text-sm font-semibold">Colour</span>
            <div className="mt-2 flex flex-wrap gap-2" role="radiogroup" aria-label="Colour">
              {colours.map((c) => (
                <button key={c} type="button" role="radio" aria-checked={colour === c} onClick={() => setColour(c)}
                  className={`h-10 rounded-full border px-4 text-sm ${colour === c ? "border-ink-900 bg-ink-900 text-white" : "border-line bg-white"}`}>{c}</button>
              ))}
            </div>
          </div>
          <div>
            <span className="text-sm font-semibold">Quality</span>
            <div className="mt-2 grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Quality">
              {qualities.map((q) => (
                <button key={q.id} type="button" role="radio" aria-checked={quality === q.id} onClick={() => setQuality(q.id)}
                  className={`rounded-xl border p-3 text-left text-sm ${quality === q.id ? "border-ink-900 ring-1 ring-ink-900" : "border-line bg-white"}`}>
                  <span className="block font-semibold">{q.label}</span>
                  <span className="block text-xs text-ink-500">{q.detail}</span>
                </button>
              ))}
            </div>
          </div>
          <div>
            <span className="text-sm font-semibold" id="cp-qty">Quantity</span>
            <div className="mt-2 inline-flex items-center rounded-full border border-line" aria-labelledby="cp-qty">
              <button type="button" aria-label="Fewer" className="grid h-11 w-11 place-items-center" onClick={() => setQuantity((q) => Math.max(1, q - 1))}><Minus className="h-4 w-4" /></button>
              <span className="w-10 text-center font-semibold tabular-nums" aria-live="polite">{quantity}</span>
              <button type="button" aria-label="More" className="grid h-11 w-11 place-items-center" onClick={() => setQuantity((q) => q + 1)}><Plus className="h-4 w-4" /></button>
            </div>
            {quantity > maxQty && <p className="mt-1 text-xs text-ink-500">More than {maxQty} pieces are quoted as a bulk order.</p>}
          </div>
        </fieldset>

        <div className="rounded-2xl border border-line bg-white p-4" aria-live="polite">
          {!measured ? (
            <p className="text-sm text-ink-500">Upload a model to see the price.</p>
          ) : pricing && !price ? (
            <p className="flex items-center gap-2 text-sm"><LoaderCircle className="h-4 w-4 animate-spin" /> Calculating…</p>
          ) : price?.ok ? (
            <div className="space-y-1">
              <p className="text-2xl font-bold">{formatINR(price.lineTotal)}</p>
              <p className="text-sm text-ink-600">{formatINR(price.unitPrice)} each × {price.quantity} · about {price.grams} g per piece in {price.materialName}</p>
              {price.notes.map((n) => <p key={n} className="text-xs text-ink-500">{n}</p>)}
              <p className="text-xs text-ink-500">Prepaid only. Our team checks every file before printing.</p>
            </div>
          ) : price ? (
            <div className="space-y-2">
              {price.reasons.map((r) => <p key={r} className="text-sm">{r}</p>)}
              <a href={QUOTE_URL} className="inline-flex h-11 items-center justify-center rounded-full bg-ink-900 px-5 text-sm font-semibold text-white hover:bg-ink-700">Request a quote</a>
            </div>
          ) : null}
        </div>

        <button type="button" onClick={add} disabled={!price?.ok || pricing || adding}
          className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-full bg-accent font-semibold text-ink-950 transition hover:bg-accent-soft disabled:opacity-50">
          {adding ? <LoaderCircle className="h-5 w-5 animate-spin" /> : <ShoppingBag className="h-5 w-5" />} Add custom print to cart
        </button>
      </div>
    </div>
  );
}
