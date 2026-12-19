import { shopUrl } from "@/shop/config";
import { isSocialProvider, SOCIAL_ERRORS } from "@/shop/lib/social";
import { clientKey } from "@/lib/rate-limit";
import { ShopError } from "@/shop/server/db";
import { shopRateLimit } from "@/shop/server/limits";
import { finishSocialLogin } from "@/shop/server/social";

export const dynamic = "force-dynamic";

const go = (location: string) => new Response(null, { status: 302, headers: { Location: location, "Cache-Control": "no-store" } });
const back = (code: string) => go(shopUrl(`/account/login?social_error=${code in SOCIAL_ERRORS ? code : "failed"}`));

/** The provider sends the shopper back here with a one-time code; the state cookie must match. */
export async function GET(req: Request, { params }: { params: Promise<{ provider: string }> }) {
  const { provider } = await params;
  if (!isSocialProvider(provider)) return back("unavailable");
  if (!(await shopRateLimit("social-callback", clientKey(req.headers), 20, 10 * 60_000)).ok) return back("failed");
  try {
    const next = await finishSocialLogin(provider, new URL(req.url).searchParams);
    return go(new URL(next, shopUrl("/")).toString());
  } catch (e) {
    if (!(e instanceof ShopError)) console.error(`[shop] ${provider} sign-in error:`, e);
    return back(e instanceof ShopError && e.code ? e.code : "failed");
  }
}
