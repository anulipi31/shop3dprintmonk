import { pricingRules } from "@/config/pricing";
import { estimate, type RateOverride } from "@/lib/pricing/estimate";
import type { MeshAnalysis } from "@/lib/pricing/mesh";
import { round2 } from "./money";
import { MAX_TRIANGLES } from "./model-parse";

/**
 * Upload-to-buy pricing. Reuses the main site's instant estimate (src/config/pricing.ts and
 * src/lib/pricing/estimate.ts) so the shop and the quote form always agree. Pure: the server
 * feeds it the analysis of the stored file and live material rates. Unit tested.
 */

export const CUSTOM_PRINT_EXTENSIONS = ["stl", "obj", "3mf"] as const;
export const CUSTOM_PRINT_MAX_MB = 50;
export const CUSTOM_PRINT_MAX_QTY = pricingRules.maxQtyPerPart;

export const QUALITIES = {
  draft: { label: "Draft", detail: "0.28 mm layers — fastest, visible lines", multiplier: 0.9 },
  standard: { label: "Standard", detail: "0.2 mm layers — good for most parts", multiplier: 1 },
  fine: { label: "Fine", detail: "0.12 mm layers — smoother curves and detail", multiplier: 1.3 },
} as const;
export type Quality = keyof typeof QUALITIES;
export const isQuality = (q: unknown): q is Quality => typeof q === "string" && q in QUALITIES;

export type CustomPrintOptions = { technology: "fdm" | "sla"; materialSlug: string; colour: string; quality: Quality; quantity: number };

export type CustomPrintPrice =
  | {
      ok: true;
      /** Per piece, in the store's price convention (incl. GST when prices include tax). */
      unitPrice: number;
      quantity: number;
      lineTotal: number;
      /** Before GST. */
      priceExGst: number;
      grams: number;
      sizeMm: [number, number, number];
      materialName: string;
      notes: string[];
    }
  | { ok: false; quote: true; reasons: string[] };

/**
 * Price for a measured model. Falls back to "Request a quote" whenever the instant estimate
 * would (bulk quantities, high value, unreadable or empty models) or the mesh is too complex.
 */
export function priceCustomPrint(
  analysis: MeshAnalysis,
  o: CustomPrintOptions,
  ctx: { materials: RateOverride[]; pricesIncludeTax: boolean; gstRate: number },
): CustomPrintPrice {
  if (analysis.triangles > MAX_TRIANGLES) return { ok: false, quote: true, reasons: ["Very detailed models are reviewed by our team."] };
  const mat = ctx.materials.find((m) => m.slug === o.materialSlug && m.technology === o.technology);
  if (!mat) return { ok: false, quote: true, reasons: ["Pick one of the listed materials, or request a quote for others."] };
  const qty = Math.floor(o.quantity);
  if (!Number.isFinite(qty) || qty < 1) return { ok: false, quote: true, reasons: ["Choose a quantity."] };
  const e = estimate({
    parts: [{ name: "Model", analysis }],
    technology: o.technology,
    materialSlug: o.materialSlug,
    quantity: qty,
    finishing: [],
    enquiryType: "quote",
    needsDesign: false,
    unanalysedFiles: 0,
    materials: ctx.materials,
  });
  if (e.mode !== "instant" || !e.lines.length) return { ok: false, quote: true, reasons: e.reasons.length ? e.reasons : ["This model needs a manual quote."] };

  const q = QUALITIES[o.quality] ?? QUALITIES.standard;
  // Quality changes print time; the minimum charge still applies to the order line.
  const exGst = Math.max(pricingRules.minimumCharge, Math.round(e.printCost * q.multiplier));
  if (exGst > pricingRules.maxInstantTotal) return { ok: false, quote: true, reasons: ["Higher-value orders get a detailed manual quotation."] };
  const gross = ctx.pricesIncludeTax ? exGst * (1 + ctx.gstRate / 100) : exGst;
  const unitPrice = round2(Math.ceil((gross / qty) * 100) / 100);
  const line = e.lines[0];
  return {
    ok: true,
    unitPrice,
    quantity: qty,
    lineTotal: round2(unitPrice * qty),
    priceExGst: exGst,
    grams: line.grams,
    sizeMm: line.sizeMm,
    materialName: e.materialName,
    notes: e.notes.filter((n) => !/Minimum printing charge/.test(n)),
  };
}

/** Text shown on the cart line / order item for a custom print. */
export function customPrintLabels(p: { file_name: string; material_name: string; colour: string; quality: string; technology: string }) {
  return [
    { label: "File", value: p.file_name },
    { label: "Material", value: `${p.material_name} (${p.technology.toUpperCase()})` },
    { label: "Colour", value: p.colour },
    { label: "Quality", value: QUALITIES[p.quality as Quality]?.label ?? p.quality },
  ];
}
