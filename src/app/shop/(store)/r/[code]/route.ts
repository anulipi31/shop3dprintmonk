import { NextResponse } from "next/server";
import { shopUrl } from "@/shop/config";
import { REFERRAL_COOKIE } from "@/shop/cookies";
import { getCustomer } from "@/shop/server/auth/customer";
import { shopConfigured } from "@/shop/server/db";
import { shopRateLimit } from "@/shop/server/limits";
import { clientKey } from "@/lib/rate-limit";
import { referralCodeInfo } from "@/shop/server/referrals";
import { getSettings } from "@/shop/server/settings";

export const dynamic = "force-dynamic";

/**
 * Referral link: /r/<code>. Remembers the code for 30 days (httpOnly cookie, read only at
 * checkout) and sends the visitor to the shop. Nothing is changed server-side.
 */
export async function GET(req: Request, ctx: { params: Promise<{ code: string }> }) {
  const home = new URL(shopUrl("/"));
  try {
    if (!shopConfigured() || !(await getSettings()).marketing.referralsEnabled) return NextResponse.redirect(home, 303);
    if (!(await shopRateLimit("referral-link", clientKey(req.headers), 30, 60_000)).ok) return NextResponse.redirect(home, 303);
    const info = await referralCodeInfo((await ctx.params).code);
    const me = await getCustomer();
    if (!info) return NextResponse.redirect(home, 303);
    home.searchParams.set("referred", "1");
    const res = NextResponse.redirect(home, 303);
    // A signed-in referrer opening their own link gets nothing.
    if (me?.id !== info.referrerId)
      res.cookies.set(REFERRAL_COOKIE, info.code, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: 30 * 86_400 });
    return res;
  } catch {
    return NextResponse.redirect(home, 303);
  }
}
