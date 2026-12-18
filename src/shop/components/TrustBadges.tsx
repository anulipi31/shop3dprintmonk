import { FileText, Lock, MapPin, RotateCcw } from "lucide-react";
import type { Badge } from "@/shop/lib/support";

const ICON = { made: MapPin, secure: Lock, returns: RotateCcw, invoice: FileText } as const;

/** Phase 7: short trust messages (text from Store settings → Help & trust). */
export function TrustBadges({ badges, compact = false }: { badges: Badge[]; compact?: boolean }) {
  if (!badges.length) return null;
  return (
    <ul aria-label="Why shop with us" className={`grid gap-2 text-sm ${compact ? "" : "sm:grid-cols-2"}`}>
      {badges.map((b) => {
        const Icon = ICON[b.key];
        return (
          <li key={b.key} className="flex items-start gap-2 rounded-xl border border-line bg-white px-3 py-2">
            <Icon className="mt-0.5 h-4 w-4 shrink-0 text-accent-ink" aria-hidden="true" />
            <span>{b.text}</span>
          </li>
        );
      })}
    </ul>
  );
}
