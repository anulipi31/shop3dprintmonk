"use client";

import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useReducer, useState } from "react";
import Image from "next/image";
import { Check, Heart, LoaderCircle, MapPin, PackageCheck, Ruler, ShieldCheck, Truck } from "lucide-react";
import { shopHref } from "@/shop/config";
import { PINCODE_RE } from "@/shop/lib/india";
import { unengravableChars, unengravableMessage } from "@/shop/lib/customization";
import { bulkTierFor } from "@/shop/lib/pricing";
import { tierRows } from "@/shop/lib/bulk";
import { formatINR } from "@/shop/lib/money";
import { initialPinCheck, pinCheckReducer, type PinResult } from "@/shop/lib/pin-check";
import { formatDims, sizeRows } from "@/shop/lib/sizes";
import { isColourAxis, swatchStyle } from "@/shop/lib/swatches";
import type { CustomizationInput, ProductDetail, VariantView } from "@/shop/lib/types";
import { track } from "@/lib/analytics";
import { api, ApiError } from "./api";
import { QuantityStepper } from "./CartDrawer";
import { fontForChoice, isFontOption } from "@/shop/lib/preview";
import { setLivePreview } from "./previewStore";
import { useShop } from "./ShopProvider";
import { Price } from "./ui";

const BulkQuoteForm = dynamic(() => import("./BulkQuoteForm"), { ssr: false });

export function ProductPurchase({ product, compact = false, onAdded, livePreview = false, bulk, hideSecure = false }: { /** Phase 7: the editable trust badges already say it. */ hideSecure?: boolean; product: ProductDetail; compact?: boolean; onAdded?: () => void; livePreview?: boolean; bulk?: { tiers: boolean; quoteMin: number | null } }) {
  const router = useRouter();
  const { addToCart, wishlist, toggleWishlist } = useShop();
  const firstAvailable = product.variants.find((v) => v.available) ?? product.variants[0];
  const [sel, setSel] = useState<Record<string, string>>(firstAvailable?.options ?? {});
  // Phase 8: links from the Google feed (?variant=<id>) open with that variant selected.
  useEffect(() => {
    if (compact) return;
    const id = new URLSearchParams(window.location.search).get("variant");
    const v = id ? product.variants.find((x) => x.id === id) : null;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reading the browser URL after mount
    if (v) setSel(v.options);
  }, [compact, product.variants]);
  const [custom, setCustom] = useState<CustomizationInput>({});
  const [qty, setQty] = useState(1);
  const [busy, setBusy] = useState<"cart" | "buy" | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [compare, setCompare] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);

  const variant: VariantView | undefined = useMemo(
    () => (product.axes.length ? product.variants.find((v) => product.axes.every((a) => v.options[a.name] === sel[a.name])) : product.variants[0]),
    [product, sel],
  );

  const surcharge = product.customization.reduce((s, o) => {
    const v = custom[o.id];
    if (o.type === "select") return s + (o.choices.find((c) => c.label === v)?.priceDelta ?? 0);
    if (o.type === "checkbox") return s + (v === true ? o.priceDelta : 0);
    return s + (typeof v === "string" && v.trim() ? o.priceDelta : 0);
  }, 0);

  const axisValues = (axis: string) => product.axes.find((a) => a.name === axis)?.values ?? [];
  const allSwatches = (axis: string) => axisValues(axis).every((v) => swatchStyle(v, product.swatches));
  const sizes = sizeRows(product.variants);
  const dims = variant ? formatDims(variant.dimensionsMm) : null;
  const previewFor = (o: ProductDetail["customization"][number]) => (livePreview && o.type === "text" && o.preview ? o.preview : null);
  // Live preview on the main product photo: the first text option with a preview, in the font the
  // shopper picked (a "Font"/"Style" choice), drawn by ProductGallery once something is typed.
  const previewOpt = compact ? undefined : product.customization.find((o) => !!previewFor(o));
  const fontOpt = product.customization.find((o) => o.type === "select" && isFontOption(o.label));
  const pickedFont = fontOpt ? fontForChoice(custom[fontOpt.id] as string | undefined) : null;
  const typed = previewOpt ? ((custom[previewOpt.id] as string) ?? "").trim() : "";
  const basePreview = previewOpt ? previewFor(previewOpt) : null;
  const livePreviewConfig = useMemo(() => (basePreview && pickedFont ? { ...basePreview, font: pickedFont } : basePreview), [basePreview, pickedFont]);
  // The colour picked also changes the main photo (a photo for that colour, or a recoloured preview).
  const colourAxis = product.axes.find((a) => isColourAxis(a.name))?.name ?? null;
  const colour = colourAxis ? sel[colourAxis] ?? null : null;
  const defaultColour = colourAxis ? product.variants[0]?.options[colourAxis] ?? null : null;
  useEffect(() => {
    if (compact) return;
    setLivePreview({ productId: product.id, colour, defaultColour, preview: livePreviewConfig, text: livePreviewConfig ? typed : "" });
  }, [compact, livePreviewConfig, typed, product.id, colour, defaultColour]);
  useEffect(() => () => { if (!compact) setLivePreview(null); }, [compact]);

  const comboExists = (axis: string, value: string) =>
    product.variants.some((v) => v.options[axis] === value && product.axes.every((a) => a.name === axis || v.options[a.name] === sel[a.name]));
  const comboAvailable = (axis: string, value: string) =>
    product.variants.some((v) => v.available && v.options[axis] === value && product.axes.every((a) => a.name === axis || v.options[a.name] === sel[a.name]));

  function pick(axis: string, value: string) {
    const next = { ...sel, [axis]: value };
    // If the combination doesn't exist, jump to the closest variant that has this value.
    if (!product.variants.some((v) => product.axes.every((a) => v.options[a.name] === next[a.name]))) {
      const alt = product.variants.find((v) => v.options[axis] === value && v.available) ?? product.variants.find((v) => v.options[axis] === value);
      if (alt) return setSel(alt.options);
    }
    setSel(next);
  }

  function validate(): boolean {
    const e: Record<string, string> = {};
    for (const o of product.customization) {
      const v = custom[o.id];
      if (o.type === "text" && o.required && !(typeof v === "string" && v.trim())) e[o.id] = `Please fill in ${o.label.toLowerCase()}`;
      if (o.type === "text" && typeof v === "string" && unengravableChars(v).length) e[o.id] = unengravableMessage(unengravableChars(v));
      if (o.type === "select" && o.required && !v) e[o.id] = `Please choose ${o.label.toLowerCase()}`;
    }
    setErrors(e);
    return Object.keys(e).length === 0;
  }

  async function add(buyNow: boolean) {
    if (!variant || !validate()) return;
    setBusy(buyNow ? "buy" : "cart");
    const ok = await addToCart(variant.id, qty, custom, { openDrawer: !buyNow && !compact });
    setBusy(null);
    if (!ok) return;
    onAdded?.();
    if (buyNow) {
      track("shop_begin_checkout", { value: ((variant.salePrice ?? variant.price) + surcharge) * qty, currency: "INR" });
      router.push(shopHref("/checkout"));
    }
  }

  const unit = variant ? (variant.salePrice ?? variant.price) + surcharge : 0;
  const outOfStock = !variant || !variant.available;
  const maxQty = variant?.trackInventory ? Math.min(variant.stock, 99) : 99;
  // Bulk tier preview for this quantity (the cart applies it on the server).
  const tierNow = bulk?.tiers && variant ? bulkTierFor(variant.bulkTiers, qty) : null;
  const lineEstimate = unit * qty * (1 - (tierNow?.percent ?? 0) / 100);
  const saved = wishlist.has(product.id);

  return (
    <div className="space-y-6">
      <div>
        {variant ? <Price price={variant.price + surcharge} sale={variant.salePrice != null ? variant.salePrice + surcharge : null} size="lg" /> : <span className="text-lg text-muted">Unavailable</span>}
        <p className="mt-1 text-xs text-muted">Inclusive of all taxes (GST)</p>
      </div>

      {product.axes.map((axis) => (
        <fieldset key={axis.name}>
          <legend className="mb-2 text-sm font-semibold">
            {axis.name}: <span className="font-normal text-muted">{sel[axis.name]}</span>
          </legend>
          <div className="flex flex-wrap gap-2">
            {axis.values.map((v) => {
              const active = sel[axis.name] === v;
              const exists = comboExists(axis.name, v);
              const avail = comboAvailable(axis.name, v);
              const colour = isColourAxis(axis.name);
              const sw = colour ? swatchStyle(v, product.swatches) : null;
              // Every value has a swatch → round swatch buttons; the name stays for screen readers and as a tooltip.
              if (colour && allSwatches(axis.name))
                return (
                  <button
                    key={v}
                    type="button"
                    onClick={() => pick(axis.name, v)}
                    aria-pressed={active}
                    title={avail ? v : `${v} (sold out)`}
                    className={`relative h-11 w-11 rounded-full p-0.5 ring-offset-2 transition ${active ? "ring-2 ring-ink-900" : "ring-1 ring-line hover:ring-ink-300"} ${!exists ? "opacity-40" : ""}`}
                  >
                    <span className="relative block h-full w-full overflow-hidden rounded-full border border-black/10" style={{ background: sw!.background }} aria-hidden="true">
                      {sw!.image && <Image src={sw!.image} alt="" fill sizes="44px" className="object-cover" />}
                      {!avail && <span className="absolute left-1/2 top-0 h-full w-0.5 -translate-x-1/2 rotate-45 bg-white/90" />}
                    </span>
                    <span className="sr-only">{v}{!avail ? " (sold out)" : ""}</span>
                  </button>
                );
              return (
                <button
                  key={v}
                  type="button"
                  onClick={() => pick(axis.name, v)}
                  aria-pressed={active}
                  className={`relative inline-flex h-10 items-center gap-2 rounded-full border px-4 text-sm font-medium transition ${active ? "border-ink-900 bg-ink-900 text-white" : "border-line bg-white hover:border-ink-300"} ${!avail ? "text-muted" : ""} ${!exists ? "opacity-50" : ""}`}
                >
                  {sw && <span className="relative h-4 w-4 overflow-hidden rounded-full border border-black/10" style={{ background: sw.background }} aria-hidden="true">{sw.image && <Image src={sw.image} alt="" fill sizes="16px" className="object-cover" />}</span>}
                  <span className={!avail ? "line-through decoration-1" : ""}>{v}</span>
                  {!avail && <span className="sr-only">(sold out)</span>}
                </button>
              );
            })}
          </div>
        </fieldset>
      ))}

      {!compact && (dims || variant?.sizeReferenceUrl || sizes.length > 0) && (
        <div className="space-y-2 text-sm">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            {dims && <span className="inline-flex items-center gap-1.5"><Ruler className="h-4 w-4 text-accent-ink" aria-hidden="true" /> Size: <strong>{dims}</strong></span>}
            {variant?.sizeReferenceUrl && <a href={variant.sizeReferenceUrl} target="_blank" rel="noopener" className="font-semibold text-accent-ink underline">See it next to everyday objects</a>}
            {sizes.length > 0 && (
              <button type="button" aria-expanded={compare} aria-controls="size-compare" onClick={() => setCompare((c) => !c)} className="font-semibold text-accent-ink underline">
                {compare ? "Hide size comparison" : "Compare sizes"}
              </button>
            )}
          </div>
          {compare && sizes.length > 0 && (
            <div id="size-compare" className="overflow-x-auto rounded-xl border border-line">
              <table className="w-full text-left text-sm">
                <caption className="sr-only">Sizes of each option in millimetres</caption>
                <thead className="bg-paper text-xs uppercase text-muted"><tr><th className="p-2">Option</th><th className="p-2">L × W × H</th><th className="p-2" aria-label="Relative size" /></tr></thead>
                <tbody>
                  {sizes.map((r) => {
                    const longest = Math.max(...sizes.map((x) => Math.max(x.d?.length ?? 0, x.d?.width ?? 0, x.d?.height ?? 0)));
                    const mine = Math.max(r.d?.length ?? 0, r.d?.width ?? 0, r.d?.height ?? 0);
                    return (
                      <tr key={r.id} className={`border-t border-line ${r.id === variant?.id ? "bg-accent/10 font-semibold" : ""}`}>
                        <td className="p-2">{r.title}</td>
                        <td className="whitespace-nowrap p-2">{r.dims}</td>
                        <td className="w-1/3 p-2"><span className="block h-2 rounded-full bg-accent" style={{ width: `${Math.max(8, (mine / (longest || 1)) * 100)}%` }} aria-hidden="true" /></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {product.customization.length > 0 && (
        <div className="space-y-4 rounded-2xl border border-accent/30 bg-accent/[0.04] p-4">
          <p className="text-sm font-bold">Personalise it</p>
          {product.customization.map((o) => (
            <div key={o.id}>
              {o.type === "text" && (
                <>
                  <label htmlFor={`c-${o.id}`} className="field-label">
                    {o.label} {o.required ? <span className="text-danger">*</span> : <span className="font-normal text-muted">(optional)</span>}
                    {o.priceDelta > 0 && <span className="ml-1 font-normal text-muted">+{formatINR(o.priceDelta)}</span>}
                  </label>
                  <input id={`c-${o.id}`} className="input" maxLength={o.maxLength} placeholder={o.placeholder} value={(custom[o.id] as string) ?? ""} onChange={(e) => {
                    const v = e.target.value;
                    setCustom((c) => ({ ...c, [o.id]: v }));
                    // Tell the customer straight away rather than changing their text.
                    const bad = unengravableChars(v);
                    setErrors((er) => {
                      const rest = { ...er };
                      delete rest[o.id];
                      return bad.length ? { ...rest, [o.id]: unengravableMessage(bad) } : rest;
                    });
                  }} aria-invalid={!!errors[o.id]} aria-describedby={errors[o.id] ? `c-${o.id}-err` : undefined} />
                  <p className="field-hint">{((custom[o.id] as string) ?? "").length}/{o.maxLength} characters{o.help ? ` · ${o.help}` : ""}</p>
                  {previewOpt?.id === o.id && typed && (
                    <a href="#product-gallery" className="mt-1 inline-flex text-sm font-semibold text-accent-ink underline lg:hidden">See it on the photo ↑</a>
                  )}
                </>
              )}
              {o.type === "select" && (
                <fieldset>
                  <legend className="field-label">{o.label} {o.required && <span className="text-danger">*</span>}</legend>
                  <div className="flex flex-wrap gap-2">
                    {o.choices.map((c) => (
                      <button key={c.label} type="button" aria-pressed={custom[o.id] === c.label} onClick={() => setCustom((x) => ({ ...x, [o.id]: c.label }))} className={`inline-flex h-10 items-center rounded-full border px-4 text-sm ${custom[o.id] === c.label ? "border-ink-900 bg-ink-900 text-white" : "border-line bg-white hover:border-ink-300"}`}>
                        {c.label}{c.priceDelta > 0 && <span className="ml-1 opacity-70">+{formatINR(c.priceDelta)}</span>}
                      </button>
                    ))}
                  </div>
                </fieldset>
              )}
              {o.type === "checkbox" && (
                <label className="flex cursor-pointer items-center gap-3 text-sm">
                  <input type="checkbox" className="h-5 w-5 accent-[var(--color-accent-ink)]" checked={custom[o.id] === true} onChange={(e) => setCustom((x) => ({ ...x, [o.id]: e.target.checked }))} />
                  {o.label} {o.priceDelta > 0 && <span className="text-muted">+{formatINR(o.priceDelta)}</span>}
                </label>
              )}
              {errors[o.id] && <p id={`c-${o.id}-err`} className="field-error" role="alert">{errors[o.id]}</p>}
            </div>
          ))}
        </div>
      )}

      <div className="text-sm">
        {outOfStock ? (
          <p className="font-semibold text-danger">Out of stock{product.variants.some((v) => v.available) ? " in this option — try another" : ""}</p>
        ) : variant!.lowStock ? (
          <p className="font-semibold text-warning">Only {variant!.stock} left — order soon</p>
        ) : (
          <p className="flex items-center gap-1.5 font-semibold text-success"><Check className="h-4 w-4" /> In stock</p>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <QuantityStepper value={qty} max={maxQty} onChange={setQty} disabled={outOfStock} />
        <button type="button" onClick={() => add(false)} disabled={outOfStock || !!busy} className="inline-flex h-12 flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-full bg-ink-900 px-5 font-semibold text-white transition hover:bg-ink-700 disabled:opacity-50">
          {busy === "cart" && <LoaderCircle className="h-4 w-4 animate-spin" />} Add to cart {variant && !outOfStock && <span className="hidden opacity-70 min-[400px]:inline">· {formatINR(Math.round(lineEstimate * 100) / 100)}</span>}
        </button>
        {!compact && (
          <button type="button" onClick={() => toggleWishlist(product.id)} aria-pressed={saved} className="inline-flex h-12 w-12 items-center justify-center rounded-full border border-line bg-white hover:border-accent" aria-label={saved ? "Remove from wishlist" : "Save to wishlist"}>
            <Heart className={`h-5 w-5 ${saved ? "fill-accent text-accent" : ""}`} />
          </button>
        )}
      </div>
      <button type="button" onClick={() => add(true)} disabled={outOfStock || !!busy} className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-full bg-accent font-semibold text-ink-950 transition hover:bg-accent-soft disabled:opacity-50">
        {busy === "buy" && <LoaderCircle className="h-4 w-4 animate-spin" />} Buy now
      </button>

      {!compact && bulk?.tiers && variant && variant.bulkTiers.length > 0 && (
        <div className="rounded-2xl border border-line p-4">
          <p className="text-sm font-semibold">Buy more, save more</p>
          <table className="mt-2 w-full text-sm">
            <tbody>
              {tierRows(variant.bulkTiers, unit).map((t) => {
                const active = bulkTierFor(variant.bulkTiers, qty)?.minQty === t.minQty;
                return (
                  <tr key={t.minQty} className={`border-t border-line first:border-0 ${active ? "font-semibold text-success" : ""}`}>
                    <td className="py-1.5">{t.minQty}+ pieces</td>
                    <td className="py-1.5">{t.percent}% off</td>
                    <td className="py-1.5 text-right">{formatINR(t.unitPrice)} each</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="mt-2 text-xs text-muted">Applied in your cart. Pieces of this item add up across options and personalisations.</p>
        </div>
      )}
      {!compact && bulk?.quoteMin && (
        bulkOpen ? (
          <BulkQuoteForm productId={product.id} variantId={variant?.id ?? null} productName={product.name} minQty={bulk.quoteMin} initialQty={qty} onClose={() => setBulkOpen(false)} />
        ) : qty >= Math.min(bulk.quoteMin, maxQty) ? (
          <button type="button" onClick={() => setBulkOpen(true)} className="inline-flex h-12 w-full items-center justify-center rounded-full border-2 border-ink-900 font-semibold hover:bg-paper">Request bulk quote</button>
        ) : (
          <p className="text-sm text-muted">Need {bulk.quoteMin}+ pieces? <button type="button" onClick={() => setBulkOpen(true)} className="font-semibold text-accent-ink underline">Request a bulk quote</button></p>
        )
      )}

      {!compact && <DeliveryChecker leadDays={product.leadTimeDays} />}
      {!compact && (
        <ul className="grid gap-3 text-sm text-muted sm:grid-cols-3">
          <li className="flex items-center gap-2"><PackageCheck className="h-4 w-4 text-accent-ink" /> {product.leadTimeDays ? `Printed to order · ships in ~${product.leadTimeDays + 1} days` : "Ready to ship"}</li>
          {!hideSecure && <li className="flex items-center gap-2"><ShieldCheck className="h-4 w-4 text-accent-ink" /> Secure payment</li>}
          <li className="flex items-center gap-2"><Truck className="h-4 w-4 text-accent-ink" /> Pan-India delivery</li>
        </ul>
      )}
    </div>
  );
}

function DeliveryChecker({ leadDays }: { leadDays: number }) {
  const [st, dispatch] = useReducer(pinCheckReducer, initialPinCheck);
  const { pin, busy, result: res, error: err } = st;
  return (
    <div className="rounded-2xl border border-line bg-white p-4">
      <form
        className="flex gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          dispatch({ type: "submit" });
          if (!PINCODE_RE.test(pin)) return;
          try {
            dispatch({ type: "resolved", pin, result: await api<PinResult>(`/pincode?pin=${pin}&lead=${leadDays}`) });
          } catch (x) {
            dispatch({ type: "failed", pin, error: x instanceof ApiError ? x.message : "Couldn't check right now." });
          }
        }}
      >
        <label htmlFor="pdp-pin" className="sr-only">Delivery PIN code</label>
        <div className="relative flex-1">
          <MapPin className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
          <input id="pdp-pin" inputMode="numeric" maxLength={6} value={pin} onChange={(e) => dispatch({ type: "input", value: e.target.value })} placeholder="Enter PIN code for delivery date" className="input h-11 py-0 pl-9" />
        </div>
        <button type="submit" disabled={busy} className="h-11 rounded-full border border-line px-4 text-sm font-semibold hover:bg-paper">{busy ? "…" : "Check"}</button>
      </form>
      {err && <p className="mt-2 text-sm text-danger" role="alert">{err}</p>}
      {res && (
        <div className="mt-3 text-sm" role="status">
          {res.serviceable ? (
            <>
              <ul className="space-y-1">{res.options.map((o) => <li key={o.id}><span className="font-semibold">{o.label}:</span> get it {o.eta}</li>)}</ul>
              <p className="mt-1 text-muted">{res.cod ? "Cash on delivery available" : "Prepaid only for this PIN code"}</p>
            </>
          ) : (
            <p className="text-danger">{res.message}</p>
          )}
        </div>
      )}
    </div>
  );
}
