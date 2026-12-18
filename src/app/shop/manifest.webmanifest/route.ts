import { shopHref } from "@/shop/config";
import { webManifest } from "@/shop/lib/pwa";
import { getSettings } from "@/shop/server/settings";

// Rendered on request so switching the feed on or off applies at once; CDNs and Google cache it for an hour.
export const dynamic = "force-dynamic";

/** Phase 8: web app manifest (installable shop). */
export async function GET() {
  const s = (await getSettings().catch(() => null))?.app;
  const m = webManifest({ name: s?.appName ?? "3D PRINTMONK Shop", shortName: s?.appShortName ?? "PRINTMONK", startUrl: shopHref("/"), scope: shopHref("/"), iconBase: "/shop-icons" });
  return new Response(JSON.stringify(m), { headers: { "Content-Type": "application/manifest+json", "Cache-Control": "public, max-age=3600" } });
}
