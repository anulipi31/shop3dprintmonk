import { PREVIEW_FONTS, type PreviewFont, type TextPreview } from "./types";

/**
 * Live personalisation preview: pure helpers shared by the product page and the admin builder.
 * The preview is visual only — the order stores the validated text, never anything drawn here.
 */

export const FONT_STACKS: Record<PreviewFont, string> = {
  sans: "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif",
  serif: "Georgia, 'Times New Roman', serif",
  script: "'Brush Script MT', 'Segoe Script', 'Lucida Handwriting', cursive",
  mono: "ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace",
  rounded: "ui-rounded, 'Arial Rounded MT Bold', 'Nunito', system-ui, sans-serif",
  stencil: "'Stencil Std', 'Stencil', 'Impact', 'Arial Black', sans-serif",
};
export const FONT_LABELS: Record<PreviewFont, string> = { sans: "Clean sans", serif: "Classic serif", script: "Handwritten script", mono: "Typewriter", rounded: "Rounded", stencil: "Stencil" };

/** Average glyph width as a share of the font size, used to fit text in the box. */
const CHAR_WIDTH: Record<PreviewFont, number> = { sans: 0.58, serif: 0.56, script: 0.5, mono: 0.62, rounded: 0.6, stencil: 0.62 };

export const DEFAULT_PREVIEW: TextPreview = { image: 0, x: 20, y: 40, w: 60, h: 20, font: "sans", color: "#1a1a1a", maxSize: 12 };

const clamp = (n: unknown, min: number, max: number, d: number) => {
  const v = Number(n);
  return Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : d;
};

/** Validates a stored preview config (anything malformed → undefined, so the option still works). */
export function parsePreview(raw: unknown): TextPreview | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  const x = clamp(r.x, 0, 99, DEFAULT_PREVIEW.x);
  const y = clamp(r.y, 0, 99, DEFAULT_PREVIEW.y);
  return {
    image: Math.floor(clamp(r.image, 0, 19, 0)),
    x,
    y,
    w: clamp(r.w, 1, 100 - x, Math.min(DEFAULT_PREVIEW.w, 100 - x)),
    h: clamp(r.h, 1, 100 - y, Math.min(DEFAULT_PREVIEW.h, 100 - y)),
    font: PREVIEW_FONTS.includes(r.font as PreviewFont) ? (r.font as PreviewFont) : "sans",
    color: typeof r.color === "string" && /^#[0-9a-fA-F]{6}$/.test(r.color) ? r.color.toLowerCase() : DEFAULT_PREVIEW.color,
    maxSize: clamp(r.maxSize, 2, 50, DEFAULT_PREVIEW.maxSize),
  };
}

/**
 * Font size (in % of the photo) that fits `text` on one line inside the box, never above maxSize
 * or the box height. `squeeze` is true when even the smallest size is too wide, so the renderer
 * compresses the text to the box width instead of overflowing.
 */
export function fitText(text: string, p: TextPreview): { size: number; squeeze: boolean } {
  const len = Math.max(1, [...text].length);
  const byWidth = p.w / (len * CHAR_WIDTH[p.font]);
  const size = Math.max(1.5, Math.min(p.maxSize, p.h * 0.9, byWidth));
  return { size: Math.round(size * 100) / 100, squeeze: byWidth < 1.5 };
}

/**
 * The preview font for a shopper's font choice. Products often offer a "Font" / "Style" select
 * ("Script", "Stencil", "Clean sans" …): its chosen label is matched by keywords, so the preview
 * follows the choice. Returns null when nothing matches (the admin's preview font is used).
 */
export function fontForChoice(label: string | null | undefined): PreviewFont | null {
  const l = (label ?? "").toLowerCase();
  if (!l) return null;
  if (/stencil|army|military/.test(l)) return "stencil";
  if (/script|cursive|hand|calligraph|signature/.test(l)) return "script";
  if (/mono|typewriter|code/.test(l)) return "mono";
  if (/round|bubble|soft|comic/.test(l)) return "rounded";
  if (/sans|clean|modern|simple|plain|block|bold/.test(l)) return "sans";
  if (/serif|classic|times|elegant|roman/.test(l)) return "serif";
  return null;
}

/** Is this select option a font / lettering style choice? */
export const isFontOption = (label: string) => /\b(font|fonts|lettering|typeface|text style|font style|style)\b/i.test(label);

/** Common colour names → hex, for colour choices like "White on Blue". Unknown names give null. */
const COLOUR_HEX: Record<string, string> = {
  black: "#141414", white: "#f7f7f5", orange: "#f97316", red: "#dc2626", blue: "#2563eb", navy: "#1e3a8a", sky: "#38bdf8",
  green: "#16a34a", lime: "#84cc16", teal: "#0d9488", yellow: "#facc15", gold: "#d4a017", silver: "#c0c0c0",
  grey: "#6b7280", gray: "#6b7280", pink: "#ec4899", purple: "#7c3aed", violet: "#7c3aed", brown: "#8b5a2b",
  beige: "#e8dcc4", cream: "#f3ead3", maroon: "#7f1d1d", cyan: "#06b6d4", magenta: "#d946ef",
};
const hexOf = (name: string) => {
  const words = name.toLowerCase().match(/[a-z]+/g) ?? [];
  for (let k = words.length - 1; k >= 0; k--) if (COLOUR_HEX[words[k]]) return COLOUR_HEX[words[k]];
  return null;
};

/**
 * Plate and lettering colours for the preview from a two-colour choice "A on B" (plate A on base B, the
 * lettering showing B). Null colours mean "use the photo as it is": when the photo already shows this
 * colour (a photo tagged with it, or the default colour the main photo shows), or the name isn't "A on B".
 */
export function previewColours(colour: string | null | undefined, opts: { defaultColour?: string | null; photoShowsColour?: boolean } = {}): { plate: string | null; text: string | null } {
  const none = { plate: null, text: null };
  if (!colour || opts.photoShowsColour || (opts.defaultColour && colour.trim().toLowerCase() === opts.defaultColour.trim().toLowerCase())) return none;
  const m = colour.match(/^(.+?)\s+on\s+(.+)$/i);
  if (!m) return none;
  const plate = hexOf(m[1]);
  const text = hexOf(m[2]);
  return plate && text ? { plate, text } : none;
}

/** Index of the product photo for a colour: the first photo whose description (alt text) names it. -1 if none. */
export function photoForColour(images: { alt: string | null }[], colour: string | null | undefined): number {
  const c = colour?.trim().toLowerCase();
  if (!c) return -1;
  return images.findIndex((im) => (im.alt ?? "").toLowerCase().includes(c));
}
