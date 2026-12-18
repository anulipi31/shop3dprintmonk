import { z } from "zod";
import { restoreCart } from "@/shop/server/cart-recovery";
import { ShopError } from "@/shop/server/db";
import { body, json, route } from "@/shop/server/http";

export const dynamic = "force-dynamic";

const input = z.object({ token: z.string().regex(/^[\w-]{20,100}$/) });

/** Cart reminder link → put the items back in this visitor's cart. POST (from the page's script) so link previews do nothing. */
export const POST = route(
  async (req) => {
    const { token } = input.parse(await body(req, 1024));
    if (!(await restoreCart(token))) throw new ShopError("This link has expired.", 404);
    return json({ ok: true });
  },
  { rate: ["cart-restore", 20, 10 * 60_000] },
);
