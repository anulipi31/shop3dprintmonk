import type { VariantView } from "./types";

/** "120 × 80 × 15 mm" (missing sides are skipped; whole numbers shown without decimals). */
export function formatDims(d: VariantView["dimensionsMm"]): string | null {
  if (!d) return null;
  const parts = [d.length, d.width, d.height].filter((n): n is number => n != null && n > 0).map((n) => (Number.isInteger(n) ? String(n) : n.toFixed(1)));
  return parts.length ? `${parts.join(" × ")} mm` : null;
}

/** Rows for the "Compare sizes" table — only when at least two variants have dimensions. */
export function sizeRows(variants: Pick<VariantView, "id" | "title" | "dimensionsMm">[]) {
  const rows = variants.map((v) => ({ id: v.id, title: v.title, dims: formatDims(v.dimensionsMm), d: v.dimensionsMm })).filter((r) => r.dims);
  return rows.length >= 2 ? rows : [];
}
