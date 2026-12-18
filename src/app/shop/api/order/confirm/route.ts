import { z } from "zod";
import { getCustomer } from "@/shop/server/auth/customer";
import { confirmByOrder, confirmByToken } from "@/shop/server/cod-confirm";
import { ShopError } from "@/shop/server/db";
import { body, json, route } from "@/shop/server/http";
import { getOrderForViewer } from "@/shop/server/orders";

export const dynamic = "force-dynamic";

const input = z.union([
  z.object({ token: z.string().regex(/^[\w-]{20,64}$/) }),
  z.object({ orderNumber: z.string().min(3).max(40), key: z.string().max(100).nullable().optional() }),
]);

/** Customer confirms a cash-on-delivery order (from the link page or their order page). POST only, so link previews can't confirm. */
export const POST = route(
  async (req) => {
    const d = input.parse(await body(req, 2048));
    let row: { order_number: string } | null;
    if ("token" in d) row = await confirmByToken(d.token);
    else {
      const customer = await getCustomer();
      const order = await getOrderForViewer(d.orderNumber, d.key ?? null, customer?.id ?? null);
      if (!order) throw new ShopError("Order not found.", 404);
      row = await confirmByOrder(order.id);
    }
    if (!row) throw new ShopError("This order is already confirmed, or can no longer be confirmed.", 409, "not_pending");
    return json({ ok: true, orderNumber: row.order_number });
  },
  { rate: ["cod-confirm", 20, 10 * 60_000] },
);
