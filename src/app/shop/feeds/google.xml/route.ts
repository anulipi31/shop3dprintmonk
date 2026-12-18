import { buildGoogleFeed } from "@/shop/server/feed";

// Rendered on request so switching the feed on or off applies at once; CDNs and Google cache it for an hour.
export const dynamic = "force-dynamic";

/** Phase 8: Google Merchant Center feed (Store settings → App, notifications & Google feed). */
export async function GET() {
  const xml = await buildGoogleFeed().catch((e) => {
    console.error("[shop] google feed failed:", e);
    return undefined;
  });
  if (xml === undefined) return new Response("Feed unavailable", { status: 503 });
  if (xml === null) return new Response("Not found", { status: 404 });
  return new Response(xml, { headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=3600" } });
}
