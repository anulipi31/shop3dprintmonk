import Image from "next/image";
import { FONT_STACKS, fitText } from "@/shop/lib/preview";
import type { TextPreview } from "@/shop/lib/types";

/**
 * A product photo with the customer's text drawn on it (SVG, coordinates in % of the photo).
 * Visual only: React escapes the text, and the order keeps the validated text, not this drawing.
 */
export function PersonalisationPreview({ url, preview, text, showBox, sizes = "200px", label }: { url?: string; preview: TextPreview; text: string; showBox?: boolean; sizes?: string; label?: string }) {
  const { size, squeeze } = fitText(text, preview);
  return (
    <figure className="relative aspect-square w-full overflow-hidden rounded-lg bg-paper-2" aria-label={label}>
      {url && <Image src={url} alt="" fill sizes={sizes} className="object-cover" />}
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 h-full w-full" aria-hidden="true">
        {showBox && <rect x={preview.x} y={preview.y} width={preview.w} height={preview.h} fill="none" stroke="#f97316" strokeWidth="0.5" strokeDasharray="2 1" />}
        <text
          x={preview.x + preview.w / 2}
          y={preview.y + preview.h / 2}
          textAnchor="middle"
          dominantBaseline="central"
          fontFamily={FONT_STACKS[preview.font]}
          fontSize={size}
          fill={preview.color}
          {...(squeeze ? { textLength: preview.w, lengthAdjust: "spacingAndGlyphs" } : {})}
        >
          {text}
        </text>
      </svg>
    </figure>
  );
}
