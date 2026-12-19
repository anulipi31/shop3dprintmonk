import { shopUrl } from "@/shop/config";
import { isSocialProvider } from "@/shop/lib/social";
import { clientKey } from "@/lib/rate-limit";
import { ShopError } from "@/shop/server/db";
import { shopRateLimit } from "@/shop/server/limits";
import { startSocialLogin } from "@/shop/server/social";

export const dynamic = "force-dynamic";

const back = (code: string) => new Response(null, { status: 302, headers: { Location: shopUrl(`/account/login?social_error=${code}`), "Cache-Control": "no-store" } });

/** "Continue with Google / Facebook / Microsoft": sends the shopper to the provider. */
export async function GET(req: Request, { params }: { params: Promise<{ provider: string }> }) {
  const { provider } = await params;
  if (!isSocialProvider(provider)) return back("unavailable");
  if (!(await shopRateLimit("social-start", clientKey(req.headers), 20, 10 * 60_000)).ok) return back("failed");
  const next = new URL(req.url).searchParams.get("next");
  try {
    const url = await startSocialLogin(provider, next && next.length <= 300 ? next : null);
    return new Response(null, { status: 302, headers: { Location: url, "Cache-Control": "no-store" } });
  } catch (e) {
    return back(e instanceof ShopError && e.code ? e.code : "failed");
  }
}
