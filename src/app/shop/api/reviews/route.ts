import { getCustomer } from "@/shop/server/auth/customer";
import { ShopError } from "@/shop/server/db";
import { body, json, route } from "@/shop/server/http";
import { reviewSchema } from "@/shop/lib/validation";
import { submitAccountReview } from "@/shop/server/reviews";

/**
 * Signed-in customers who bought the product can review it once (verified buyers only).
 * Guests review from the link in their review-request email (/api/reviews/order).
 * Reviews are published after moderation.
 */
export const POST = route(
  async (req) => {
    const customer = await getCustomer();
    if (!customer) throw new ShopError("Please sign in to write a review.", 401);
    const input = reviewSchema.parse(await body(req));
    await submitAccountReview(customer, { productId: input.productId, rating: input.rating, title: input.title ?? null, body: input.body });
    return json({ ok: true, message: "Thanks! Your review will appear once it's approved." }, 201);
  },
  { rate: ["review", 5, 60 * 60_000] },
);
