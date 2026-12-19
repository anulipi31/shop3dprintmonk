import Image from "next/image";
import { FONT_STACKS, fitText } from "@/shop/lib/preview";
import type { TextPreview } from "@/shop/lib/types";

/**
 * The customer's text drawn over a photo (SVG, coordinates in % of the photo). Place it inside a
 * positioned box the same size as the photo. Visual only: React escapes the text, and the order keeps
 * the validated text, not this drawing.
 */
export function PreviewText({ preview, text, showBox, plate, color }: { preview: TextPreview; text: string; showBox?: boolean; /** Recolour: a plate drawn behind the text, and the text colour. */ plate?: string | null; color?: string | null }) {
  const { size, squeeze } = fitText(text || " ", preview);
  const pad = Math.min(preview.w, preview.h) * 0.12;
  return (
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden="true">
      {plate && <rect x={preview.x - pad} y={preview.y - pad} width={preview.w + pad * 2} height={preview.h + pad * 2} rx={pad * 1.5} fill={plate} />}
      {showBox && <rect x={preview.x} y={preview.y} width={preview.w} height={preview.h} fill="none" stroke="#f97316" strokeWidth="0.5" strokeDasharray="2 1" />}
      <text
        x={preview.x + preview.w / 2}
        y={preview.y + preview.h / 2}
        textAnchor="middle"
        dominantBaseline="central"
        fontFamily={FONT_STACKS[preview.font]}
        fontSize={size}
        fill={color ?? preview.color}
        {...(squeeze ? { textLength: preview.w, lengthAdjust: "spacingAndGlyphs" } : {})}
      >
        {text}
      </text>
    </svg>
  );
}

/** A product photo with the text on it (the admin's preview builder). */
export function PersonalisationPreview({ url, preview, text, showBox, sizes = "200px", label }: { url?: string; preview: TextPreview; text: string; showBox?: boolean; sizes?: string; label?: string }) {
  return (
    <figure className="relative aspect-square w-full overflow-hidden rounded-lg bg-paper-2" aria-label={label}>
      {url && <Image src={url} alt="" fill sizes={sizes} className="object-cover" />}
      <PreviewText preview={preview} text={text} showBox={showBox} />
    </figure>
  );
}
