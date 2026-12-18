import { assertAdmin } from "@/shop/server/auth/admin";
import { errorResponse } from "@/shop/server/http";
import { renderJobSheets } from "@/shop/server/jobsheet";

export const dynamic = "force-dynamic";

/** Job sheets: ?ids=<order id>,<order id>…&size=a5|a4 (up to 100 orders). */
export async function GET(req: Request) {
  try {
    await assertAdmin("production");
    const url = new URL(req.url);
    const ids = (url.searchParams.get("ids") ?? "").split(",").filter((id) => /^[0-9a-f-]{36}$/i.test(id)).slice(0, 100);
    const size = url.searchParams.get("size") === "a4" ? "a4" : "a5";
    // The inline print button is the only script on the page.
    return new Response(await renderJobSheets(ids, size), {
      headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex", "Referrer-Policy": "no-referrer" },
    });
  } catch (e) {
    return errorResponse(e);
  }
}
