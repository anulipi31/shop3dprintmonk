import { ShopError } from "@/shop/server/db";
import { json, route } from "@/shop/server/http";
import { submitOrderReview } from "@/shop/server/reviews";

export const dynamic = "force-dynamic";

/** Review from the private link in the review-request email (multipart, up to 3 photos shrunk in the browser). */
export const POST = route(
  async (req) => {
    const size = Number(req.headers.get("content-length") ?? 0);
    if (!size || size > 5_500_000) throw new ShopError("The photos are too large. Please use smaller photos (up to 3).", 413, "photos");
    let form: FormData;
    try { form = await req.formData(); } catch { throw new ShopError("Invalid request", 400); }
    const r = await submitOrderReview(String(form.get("token") ?? ""), form);
    return json({ ok: true, message: r.photos ? "Thanks! Your review and photos will appear once they're approved." : "Thanks! Your review will appear once it's approved." }, 201);
  },
  { rate: ["review", 10, 60 * 60_000] },
);
