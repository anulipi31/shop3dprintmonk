import { round2 } from "./money";
import { normaliseTiers, type BulkTier } from "./pricing";

/**
 * Bulk / B2B quantity tiers. Admins type them as "10:5, 50:12" (10+ pieces = 5% off,
 * 50+ = 12% off). The discount itself is applied only in computeTotals(). Unit tested.
 */
export function parseTiersText(text: string): { ok: true; tiers: BulkTier[] } | { ok: false; error: string } {
  const parts = text.split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean);
  const tiers: BulkTier[] = [];
  for (const p of parts) {
    const m = /^(\d{1,6})\s*\+?\s*[:=]\s*(\d{1,2}(?:\.\d{1,2})?)\s*%?$/.exec(p);
    if (!m) return { ok: false, error: `“${p}” isn't a tier. Use quantity:percent, e.g. 10:5, 50:12` };
    const minQty = Number(m[1]);
    const percent = Number(m[2]);
    if (minQty < 2) return { ok: false, error: "Tiers start at 2 pieces or more." };
    if (percent <= 0 || percent > 90) return { ok: false, error: "Tier discounts must be between 0 and 90%." };
    tiers.push({ minQty, percent });
  }
  if (new Set(tiers.map((t) => t.minQty)).size !== tiers.length) return { ok: false, error: "Each quantity can only have one tier." };
  return { ok: true, tiers: normaliseTiers(tiers) };
}

export const formatTiers = (tiers: BulkTier[] | null | undefined) => normaliseTiers(tiers).map((t) => `${t.minQty}:${t.percent}`).join(", ");

/** Rows for the product page: "10+ pieces — 5% off — ₹x each". */
export function tierRows(tiers: BulkTier[] | null | undefined, unitPrice: number) {
  return normaliseTiers(tiers).map((t) => ({ ...t, unitPrice: round2(unitPrice * (1 - t.percent / 100)) }));
}

/** From which quantity "Request bulk quote" is offered (product setting, else store default; 0 = never). */
export function bulkQuoteThreshold(productMin: number | null | undefined, storeDefault: number) {
  const n = productMin ?? storeDefault;
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : null;
}

/** Variant tiers override the product's; empty = no bulk pricing. */
export function effectiveTiers(variantTiers: unknown, productTiers: unknown): { tiers: BulkTier[]; fromVariant: boolean } {
  const v = Array.isArray(variantTiers) ? normaliseTiers(variantTiers as BulkTier[]) : null;
  if (v && v.length) return { tiers: v, fromVariant: true };
  return { tiers: Array.isArray(productTiers) ? normaliseTiers(productTiers as BulkTier[]) : [], fromVariant: false };
}
