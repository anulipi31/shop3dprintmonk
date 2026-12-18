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
};
export const FONT_LABELS: Record<PreviewFont, string> = { sans: "Clean sans", serif: "Classic serif", script: "Handwritten script", mono: "Typewriter", rounded: "Rounded" };

/** Average glyph width as a share of the font size, used to fit text in the box. */
const CHAR_WIDTH: Record<PreviewFont, number> = { sans: 0.58, serif: 0.56, script: 0.5, mono: 0.62, rounded: 0.6 };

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
