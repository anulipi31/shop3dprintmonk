import "server-only";
import { randomInt, randomUUID } from "node:crypto";
import { shopUrl } from "@/shop/config";
import { earnsPhotoReward, reviewRequestDue } from "@/shop/lib/after-sales";
import { firstName } from "@/shop/lib/messaging";
import { reviewSchema } from "@/shop/lib/validation";
import { randomToken, sha256 } from "./auth/crypto";
import { db, must, ShopError } from "./db";
import { channelsFor, sendMessage } from "./messaging";
import * as notify from "./notifications";
import { addEvent } from "./orders";
import { downloadPhoto, readPhotos, storePhoto } from "./photos";
import { getSettings } from "./settings";

/**
 * Review requests and photo reviews (Phase 4).
 *  - N days after delivery the customer gets one request (WhatsApp if they opted in to updates,
 *    else email) with a private link: /review/<token>. Only the token's hash is stored.
 *  - Only verified buyers can review: through that link, or signed in with a paid order of the product.
 *  - Review photos stay private until the review is approved, then a copy is published.
 *  - Approved photo reviews earn a one-use coupon when the store sets a reward percentage.
 */

export const reviewLink = (token: string) => shopUrl(`/review/${token}`);
const authorName = (full: string) => {
  const [a, b] = full.trim().split(/\s+/);
  return `${a || "Customer"}${b ? ` ${b[0]}.` : ""}`.slice(0, 60);
};

type DeliveredOrder = { id: string; order_number: string; customer_name: string; email: string; phone: string; delivered_at: string | null; whatsapp_updates: boolean; review_request_sent_at: string | null };

/** Cron: send review requests that are due. */
export async function sendReviewRequests(): Promise<{ sent: number }> {
  const settings = await getSettings();
  const s = settings.afterSales;
  if (!s.reviewRequestsEnabled) return { sent: 0 };
  const now = Date.now();
  // Due window: N days after delivery, up to 30 days late (so switching it on doesn't email old buyers).
  const { data } = await db()
    .from("shop_orders")
    .select("id, order_number, customer_name, email, phone, delivered_at, whatsapp_updates, review_request_sent_at")
    .eq("status", "delivered")
    .is("review_request_sent_at", null)
    .lte("delivered_at", new Date(now - s.reviewRequestDays * 86_400_000).toISOString())
    .gte("delivered_at", new Date(now - (s.reviewRequestDays + 30) * 86_400_000).toISOString())
    .limit(50);
  let sent = 0;
  for (const o of (data ?? []) as DeliveredOrder[]) {
    if (!reviewRequestDue(o.delivered_at, s.reviewRequestDays, o.review_request_sent_at)) continue;
    const token = randomToken(24);
    const { data: claimed } = await db()
      .from("shop_orders")
      .update({ review_request_sent_at: new Date().toISOString(), review_token_hash: sha256(token) })
      .eq("id", o.id)
      .is("review_request_sent_at", null)
      .select("id");
    if (!claimed?.length) continue;
    const link = reviewLink(token);
    let via = "email";
    if (settings.afterSales.whatsappOrderUpdates && o.whatsapp_updates && channelsFor("review_request").includes("whatsapp")) {
      const r = await sendMessage(o.phone, "review_request", [firstName(o.customer_name), o.order_number, link], ["whatsapp"]);
      if (r.ok) via = "WhatsApp";
    }
    if (via === "email") {
      const r = await notify.sendReviewRequest({ email: o.email, customerName: o.customer_name, orderNumber: o.order_number, link, rewardPercent: s.photoReviewRewardPercent });
      if (!r.ok) via = "email (failed)";
    }
    await addEvent(o.id, { note: `Review request sent (${via}).`, visible: false });
    sent++;
  }
  return { sent };
}

export type ReviewPage = {
  orderNumber: string; customerName: string; rewardPercent: number;
  products: { id: string; name: string; image: string | null; reviewed: boolean }[];
} | null;

async function orderByToken(token: string) {
  if (!/^[\w-]{20,64}$/.test(token)) return null;
  const { data } = await db()
    .from("shop_orders")
    .select("id, order_number, customer_id, customer_name, status, items:shop_order_items (product_id, product_name, image_url)")
    .eq("review_token_hash", sha256(token))
    .maybeSingle();
  if (!data || ["cancelled", "refunded"].includes(data.status as string)) return null;
  return data as { id: string; order_number: string; customer_id: string | null; customer_name: string; status: string; items: { product_id: string | null; product_name: string; image_url: string | null }[] };
}

/** What /review/<token> shows: the order's products and which are already reviewed. */
export async function reviewPageData(token: string): Promise<ReviewPage> {
  const o = await orderByToken(token);
  if (!o) return null;
  const ids = [...new Set(o.items.map((i) => i.product_id).filter(Boolean) as string[])];
  if (!ids.length) return { orderNumber: o.order_number, customerName: o.customer_name, rewardPercent: 0, products: [] };
  const [{ data: active }, { data: done }] = await Promise.all([
    db().from("shop_products").select("id").in("id", ids).eq("status", "active"),
    db().from("shop_reviews").select("product_id").eq("order_id", o.id),
  ]);
  const live = new Set((active ?? []).map((p) => p.id as string));
  const reviewed = new Set((done ?? []).map((r) => r.product_id as string));
  const settings = (await getSettings()).afterSales;
  return {
    orderNumber: o.order_number,
    customerName: o.customer_name,
    rewardPercent: settings.photoReviewRewardPercent,
    products: ids.filter((id) => live.has(id)).map((id) => {
      const it = o.items.find((i) => i.product_id === id)!;
      return { id, name: it.product_name, image: it.image_url, reviewed: reviewed.has(id) };
    }),
  };
}

/** Review from the emailed link (multipart: productId, rating, title, body, up to 3 photos). */
export async function submitOrderReview(token: string, form: FormData) {
  const o = await orderByToken(token);
  if (!o) throw new ShopError("This review link isn't valid any more.", 404);
  const input = reviewSchema.parse({ productId: form.get("productId"), rating: Number(form.get("rating")), title: String(form.get("title") ?? "") || null, body: String(form.get("body") ?? "") });
  if (!o.items.some((i) => i.product_id === input.productId)) throw new ShopError("That product isn't on this order.", 422);
  const photos = await readPhotos(form, "photos", 3);
  const { data: product } = await db().from("shop_products").select("id").eq("id", input.productId).eq("status", "active").maybeSingle();
  if (!product) throw new ShopError("Product not found.", 404);
  const id = randomUUID();
  const { error } = await db().from("shop_reviews").insert({
    id, product_id: input.productId, order_id: o.id, customer_id: o.customer_id, author_name: authorName(o.customer_name),
    rating: input.rating, title: input.title, body: input.body, verified_purchase: true,
  });
  if (error?.code === "23505") throw new ShopError("You've already reviewed this product.", 409);
  if (error) throw new ShopError("Couldn't save your review. Please try again.", 500);
  await attachPhotos(id, photos);
  return { photos: photos.length };
}

/** Signed-in review (product page): only customers with a paid order containing the product. */
export async function submitAccountReview(customer: { id: string; fullName: string }, input: { productId: string; rating: number; title: string | null; body: string }) {
  const { data: product } = await db().from("shop_products").select("id").eq("id", input.productId).eq("status", "active").maybeSingle();
  if (!product) throw new ShopError("Product not found.", 404);
  const { data: bought } = await db()
    .from("shop_order_items")
    .select("order_id, order:shop_orders!inner (customer_id, payment_status, status)")
    .eq("product_id", input.productId)
    .eq("order.customer_id", customer.id)
    .in("order.payment_status", ["paid", "cod_pending", "partially_refunded"])
    .neq("order.status", "cancelled")
    .limit(1);
  if (!bought?.length) throw new ShopError("Only customers who bought this product can review it.", 403);
  const { error } = await db().from("shop_reviews").insert({
    product_id: input.productId, customer_id: customer.id, order_id: bought[0].order_id, author_name: authorName(customer.fullName),
    rating: input.rating, title: input.title, body: input.body, verified_purchase: true,
  });
  if (error?.code === "23505") throw new ShopError("You've already reviewed this product.", 409);
  if (error) throw new ShopError("Couldn't save your review. Please try again.", 500);
}

async function attachPhotos(reviewId: string, photos: Awaited<ReturnType<typeof readPhotos>>) {
  if (!photos.length) return;
  const paths: string[] = [];
  try {
    for (const p of photos) paths.push(await storePhoto(`shop-reviews/${reviewId}`, p));
  } catch (e) {
    console.error("[shop] review photo upload failed:", e);
  }
  if (paths.length) await db().from("shop_reviews").update({ photo_paths: paths }).eq("id", reviewId);
}

/**
 * After moderation: publish approved photos (copy to the public media bucket) or take them down,
 * and send the photo-review reward once. Never throws (the moderation itself is saved).
 */
export async function afterModeration(reviewId: string) {
  try {
    const { data } = await db()
      .from("shop_reviews")
      .select("id, status, photo_paths, photo_urls, rewarded_at, author_name, order:shop_orders (email, customer_name)")
      .eq("id", reviewId)
      .maybeSingle();
    if (!data) return;
    const r = data as unknown as { id: string; status: string; photo_paths: string[]; photo_urls: string[]; rewarded_at: string | null; order: { email: string; customer_name: string } | null };
    const media = db().storage.from("shop-media");
    if (r.status === "approved" && r.photo_paths.length && !r.photo_urls.length) {
      const urls: string[] = [];
      for (const path of r.photo_paths) {
        const blob = await downloadPhoto(path);
        if (!blob) continue;
        const ext = path.split(".").pop() ?? "jpg";
        const pub = `reviews/${r.id}/${randomUUID()}.${ext}`;
        const up = await media.upload(pub, blob, { contentType: blob.type || "image/jpeg", cacheControl: "31536000", upsert: false });
        if (!up.error) urls.push(media.getPublicUrl(pub).data.publicUrl);
      }
      if (urls.length) await db().from("shop_reviews").update({ photo_urls: urls }).eq("id", r.id);
    }
    if (r.status !== "approved" && r.photo_urls.length) {
      const prefix = "/storage/v1/object/public/shop-media/";
      await media.remove(r.photo_urls.map((u) => decodeURIComponent(u.slice(u.indexOf(prefix) + prefix.length))).filter(Boolean)).catch(() => undefined);
      await db().from("shop_reviews").update({ photo_urls: [] }).eq("id", r.id);
    }
    const s = (await getSettings()).afterSales;
    if (r.order && earnsPhotoReward({ rewardPercent: s.photoReviewRewardPercent, photoCount: r.photo_paths.length, alreadyRewarded: !!r.rewarded_at, status: r.status })) {
      // Claim first so two moderators can't both send a coupon.
      const { data: claimed } = await db().from("shop_reviews").update({ rewarded_at: new Date().toISOString() }).eq("id", r.id).is("rewarded_at", null).select("id");
      if (!claimed?.length) return;
      const ends = new Date(Date.now() + s.photoReviewRewardDays * 86_400_000);
      for (let i = 0; i < 3; i++) {
        const code = rewardCode();
        const { error } = await db().from("shop_coupons").insert({
          code, description: "Photo review reward (single use)", type: "percent", value: s.photoReviewRewardPercent,
          usage_limit: 1, per_customer_limit: 1, ends_at: ends.toISOString(), is_active: true,
        });
        if (error) continue;
        must(await db().from("shop_reviews").update({ reward_coupon: code }).eq("id", r.id), "save reward");
        await notify.sendReviewReward({ email: r.order.email, customerName: r.order.customer_name, code, percent: s.photoReviewRewardPercent, until: ends.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }) });
        break;
      }
    }
  } catch (e) {
    console.error("[shop] review follow-up failed:", e);
  }
}

function rewardCode() {
  const abc = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let s = "";
  for (let i = 0; i < 8; i++) s += abc[randomInt(abc.length)];
  return `THANKS-${s}`;
}
