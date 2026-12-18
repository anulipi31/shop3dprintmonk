import { isStorageUrl } from "./url";
import type { Swatch } from "./types";

/** Built-in colours for common names, used when the admin hasn't set a swatch for a value. */
const NAMED: Record<string, string> = {
  orange: "#ff6a13", "monk orange": "#ff6a13", charcoal: "#36302c", black: "#111111", white: "#f5f5f5", grey: "#9ca3af", gray: "#9ca3af",
  "silk gold": "#d4a73c", gold: "#d4a73c", silver: "#c0c0c0", "galaxy black": "#1e1b2e", blue: "#2563eb", red: "#dc2626", green: "#16a34a",
  yellow: "#facc15", pink: "#ec4899", purple: "#7c3aed", brown: "#78350f", beige: "#e7d8b8", navy: "#1e3a8a", teal: "#0d9488",
};
const RAINBOW = "conic-gradient(red, orange, yellow, green, blue, violet, red)";

export const isColourAxis = (name: string) => /colou?r|shade|finish/i.test(name);

/** Validates stored swatches: { value: { hex } | { imageUrl } }. Bad entries are dropped. */
export function parseSwatches(raw: unknown): Record<string, Swatch> {
  const out: Record<string, Swatch> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>).slice(0, 100)) {
    if (!k || k.length > 60 || !v || typeof v !== "object") continue;
    const r = v as Record<string, unknown>;
    const s: Swatch = {};
    if (typeof r.hex === "string" && /^#[0-9a-fA-F]{6}$/.test(r.hex)) s.hex = r.hex.toLowerCase();
    if (typeof r.imageUrl === "string" && isStorageUrl(r.imageUrl)) s.imageUrl = r.imageUrl;
    if (s.hex || s.imageUrl) out[k] = s;
  }
  return out;
}

/**
 * CSS for a swatch: the admin's image or hex colour first, then a built-in colour for common
 * names ("Black", "Silk gold", "White on black" → white). null = no swatch, show the text chip.
 */
export function swatchStyle(value: string, swatches: Record<string, Swatch>): { background: string; image?: string } | null {
  const s = swatches[value];
  if (s?.imageUrl) return { background: s.hex ?? "#e5e7eb", image: s.imageUrl };
  if (s?.hex) return { background: s.hex };
  const v = value.trim().toLowerCase();
  if (v === "rainbow" || v === "multicolour" || v === "multicolor") return { background: RAINBOW };
  const named = NAMED[v] ?? NAMED[v.split(" on ")[0]];
  return named ? { background: named } : null;
}
