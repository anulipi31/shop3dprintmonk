import { z } from "zod";
import { normaliseOrderNumber } from "@/shop/lib/support";
import { body, json, route } from "@/shop/server/http";
import { shopRateLimit } from "@/shop/server/limits";
import { getSettings } from "@/shop/server/settings";
import { trackOrder } from "@/shop/server/track";

const schema = z.object({ orderNumber: z.string().max(40), mobile: z.string().max(20) });
const NOT_FOUND = "We couldn't find an order with those details. Check the order number in your confirmation email and use the mobile number you gave at checkout.";

/** Phase 7: order number + mobile → status. 10 tries per visitor per 15 minutes, 10 per order number per hour. */
export const POST = route(
  async (req) => {
    if (!(await getSettings()).support.trackEnabled) return json({ error: "Order tracking isn't available right now." }, 404);
    const { orderNumber, mobile } = schema.parse(await body(req));
    const number = normaliseOrderNumber(orderNumber);
    if (number) {
      const rl = await shopRateLimit("track-order", number, 10, 3_600_000);
      if (!rl.ok) return json({ error: "Too many tries for this order. Please wait and try again later." }, 429, { "Retry-After": String(rl.retryAfterSec) });
    }
    const result = await trackOrder(orderNumber, mobile);
    // A small fixed delay so a hit and a miss take about as long.
    await new Promise((r) => setTimeout(r, 150));
    if (!result) return json({ error: NOT_FOUND }, 404);
    return json({ order: result }, 200, { "Cache-Control": "no-store" });
  },
  { rate: ["track", 10, 15 * 60_000] },
);
export const dynamic = "force-dynamic";
