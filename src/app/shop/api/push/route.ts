import { z } from "zod";
import { validSubscription } from "@/shop/lib/pwa";
import { getCustomer } from "@/shop/server/auth/customer";
import { ShopError } from "@/shop/server/db";
import { body, json, route } from "@/shop/server/http";
import { getOrderForViewer } from "@/shop/server/orders";
import { isSubscribed, pushAvailable, removePushSubscription, savePushSubscription } from "@/shop/server/push";

const schema = z.object({
  action: z.enum(["subscribe", "unsubscribe", "status"]),
  orderNumber: z.string().max(30),
  key: z.string().max(100).nullable().optional(),
  subscription: z.unknown(),
});

/**
 * Phase 8: turn order notifications on or off for this device. Only someone who can see the order
 * (its owner signed in, or holding the secret link) can follow it.
 */
export const POST = route(
  async (req) => {
    if (!(await pushAvailable())) throw new ShopError("Notifications aren't available right now.", 404);
    const b = schema.parse(await body(req));
    const sub = validSubscription(b.subscription);
    if (!sub) throw new ShopError("This browser didn't give a valid notification subscription.", 422);
    const customer = await getCustomer();
    const o = await getOrderForViewer(b.orderNumber, b.key ?? null, customer?.id ?? null);
    if (!o) throw new ShopError("Order not found.", 404);
    if (b.action === "status") return json({ subscribed: await isSubscribed(o.id, sub.endpoint) });
    if (b.action === "unsubscribe") {
      await removePushSubscription(o.id, sub.endpoint);
      return json({ subscribed: false });
    }
    if (["cancelled", "refunded", "delivered"].includes(o.status)) throw new ShopError("This order has no more updates to send.", 409);
    await savePushSubscription(o.id, o.customer_id === customer?.id ? customer?.id ?? null : null, sub);
    return json({ subscribed: true });
  },
  { rate: ["push", 20, 10 * 60_000] },
);
