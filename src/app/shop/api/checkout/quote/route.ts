import { z } from "zod";
import { checkoutQuote } from "@/shop/server/checkout";
import { body, json, route } from "@/shop/server/http";
import { publicCart } from "@/shop/server/serialize";
import { STATE_NAMES } from "@/shop/lib/india";

export const dynamic = "force-dynamic";

const schema = z.object({
  shippingMethod: z.string().max(30).optional(),
  state: z.enum(STATE_NAMES).optional().catch(undefined),
  pincode: z.string().regex(/^\d{6}$/).optional().catch(undefined),
  paymentMethod: z.enum(["razorpay", "cod", "cod_advance"]).nullable().optional(),
  email: z.email().nullable().optional().catch(null),
  phone: z.string().max(20).nullable().optional().catch(null),
  line1: z.string().max(200).nullable().optional().catch(null),
  redeemPoints: z.boolean().optional().catch(false),
  giftWrap: z.boolean().optional().catch(false),
});

/** Server-calculated totals for the checkout summary (the browser never calculates prices). */
export const POST = route(
  async (req, { ip }) => {
    // Coupons are applied only through /api/cart/coupon (strictly rate-limited), never here.
    const q = await checkoutQuote({ ...schema.parse(await body(req)), couponCode: undefined, ip });
    return json({ cart: publicCart(q.cart), service: q.service, methods: q.methods, makingDays: q.makingDays, cod: q.cod, partialCod: q.partialCod, razorpayAvailable: q.razorpayAvailable, prepaid: q.prepaid, upiFirst: q.upiFirst });
  },
  { rate: ["quote", 120, 60_000] },
);
