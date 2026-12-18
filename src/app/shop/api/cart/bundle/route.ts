import { z } from "zod";
import { bundleVariants } from "@/shop/server/bundles";
import { addToCart, getCartView } from "@/shop/server/cart";
import { ShopError } from "@/shop/server/db";
import { body, json, route } from "@/shop/server/http";
import { publicCart } from "@/shop/server/serialize";
import { getSettings } from "@/shop/server/settings";

export const dynamic = "force-dynamic";

/**
 * "Add all to cart" for a bundle. Each item goes through the normal add-to-cart checks (stock,
 * availability); the bundle discount is applied later by computeTotals only if every item is there.
 */
export const POST = route(
  async (req) => {
    const { bundleId } = z.object({ bundleId: z.uuid() }).parse(await body(req));
    if (!(await getSettings()).storefront.bundlesEnabled) throw new ShopError("Bundles aren't available right now.", 404);
    const items = await bundleVariants(bundleId);
    let added = 0;
    for (const it of items) {
      try {
        await addToCart(it.variantId, it.quantity, {});
        added++;
      } catch (e) {
        if (!(e instanceof ShopError)) throw e;
        const cart = publicCart(await getCartView());
        return json({ ...cart, error: added ? `Added ${added} of ${items.length} items. ${e.message}` : e.message }, 409);
      }
    }
    return json(publicCart(await getCartView()));
  },
  { rate: ["cart", 60, 60_000] },
);
