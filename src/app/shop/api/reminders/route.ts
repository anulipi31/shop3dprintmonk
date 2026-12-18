import { z } from "zod";
import { getCustomer } from "@/shop/server/auth/customer";
import { ShopError } from "@/shop/server/db";
import { body, json, route } from "@/shop/server/http";
import { getOrderForViewer } from "@/shop/server/orders";
import { subscribeReminders } from "@/shop/server/reminders";
import { getSettings } from "@/shop/server/settings";

const input = z.object({ orderNumber: z.string().max(40), key: z.string().max(100).nullable().optional() });

/** Opt in to "order again" and occasion reminders from an order page (owner or secret link). */
export const POST = route(
  async (req) => {
    if (!(await getSettings()).afterSales.remindersEnabled) throw new ShopError("Reminders aren't available right now.", 403);
    const r = input.parse(await body(req, 2048));
    const customer = await getCustomer();
    const order = await getOrderForViewer(r.orderNumber, r.key ?? null, customer?.id ?? null);
    if (!order) throw new ShopError("Order not found.", 404);
    await subscribeReminders({ email: order.email, name: order.customer_name, customerId: order.customer_id, source: `order:${order.order_number}` });
    return json({ ok: true });
  },
  { rate: ["reminders", 10, 60 * 60_000] },
);
