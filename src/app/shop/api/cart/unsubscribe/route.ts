import { z } from "zod";
import { unsubscribeCartReminders } from "@/shop/server/cart-recovery";
import { ShopError } from "@/shop/server/db";
import { body, json, route } from "@/shop/server/http";

export const dynamic = "force-dynamic";

const input = z.object({ token: z.string().regex(/^[\w-]{20,100}$/) });

/** "Don't send me cart reminders" — POST from the unsubscribe page's button. */
export const POST = route(
  async (req) => {
    const { token } = input.parse(await body(req, 1024));
    if (!(await unsubscribeCartReminders(token))) throw new ShopError("This link has expired.", 404);
    return json({ ok: true });
  },
  { rate: ["cart-unsubscribe", 20, 10 * 60_000] },
);
