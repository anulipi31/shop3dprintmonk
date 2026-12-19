import { shopHref } from "@/shop/config";
import { SOCIAL_LABELS, type SocialProvider } from "@/shop/lib/social";

/** Brand marks drawn inline (no external images or scripts). */
const ICONS: Record<SocialProvider, React.ReactNode> = {
  google: (
    <svg viewBox="0 0 48 48" className="h-5 w-5" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9 3.5l6.7-6.7C35.6 2.4 30.2 0 24 0 14.6 0 6.6 5.4 2.6 13.3l7.8 6.1C12.3 13.6 17.7 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 6.9l7.4 5.8c4.3-4 6.9-9.9 6.9-17.2z" />
      <path fill="#FBBC05" d="M10.4 28.6c-.5-1.4-.7-3-.7-4.6s.3-3.2.7-4.6l-7.8-6.1C.9 16.6 0 20.2 0 24s.9 7.4 2.6 10.7l7.8-6.1z" />
      <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.4-5.8c-2.1 1.4-4.7 2.3-8.5 2.3-6.3 0-11.7-4.1-13.6-9.9l-7.8 6.1C6.6 42.6 14.6 48 24 48z" />
    </svg>
  ),
  facebook: (
    <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true"><path fill="#1877F2" d="M24 12a12 12 0 1 0-13.9 11.9v-8.4h-3V12h3V9.4c0-3 1.8-4.7 4.5-4.7 1.3 0 2.7.2 2.7.2v3h-1.5c-1.5 0-2 .9-2 1.9V12h3.4l-.5 3.5h-2.9v8.4A12 12 0 0 0 24 12z" /></svg>
  ),
  microsoft: (
    <svg viewBox="0 0 23 23" className="h-5 w-5" aria-hidden="true"><path fill="#F25022" d="M1 1h10v10H1z" /><path fill="#7FBA00" d="M12 1h10v10H12z" /><path fill="#00A4EF" d="M1 12h10v10H1z" /><path fill="#FFB900" d="M12 12h10v10H12z" /></svg>
  ),
};

/** "Continue with …" links (full page navigations to /api/auth/<provider>/start). Renders nothing when none is set up. */
export function SocialButtons({ providers, next }: { providers: SocialProvider[]; next?: string }) {
  if (!providers.length) return null;
  const q = next ? `?next=${encodeURIComponent(next)}` : "";
  return (
    <div className="space-y-3">
      {providers.map((p) => (
        <a key={p} href={shopHref(`/api/auth/${p}/start${q}`)} className="flex h-12 w-full items-center justify-center gap-3 rounded-full border border-line bg-white font-semibold hover:border-ink-300 hover:bg-paper">
          {ICONS[p]} Continue with {SOCIAL_LABELS[p]}
        </a>
      ))}
      <p className="flex items-center gap-3 text-xs uppercase tracking-wide text-muted before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line">or use your email</p>
    </div>
  );
}
