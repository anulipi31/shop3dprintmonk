import { z } from "zod";
import { saveCartContact } from "@/shop/server/cart-recovery";
import { body, json, route } from "@/shop/server/http";

export const dynamic = "force-dynamic";

const input = z.object({
  email: z.string().trim().max(254).email().nullable().optional().catch(null),
  phone: z.string().trim().max(20).nullable().optional(),
  name: z.string().trim().max(120).nullable().optional(),
  marketingOptIn: z.boolean().default(false),
  whatsappOptIn: z.boolean().default(false),
});

/** Checkout remembers how to reach the shopper about this cart — only with consent (or when signed in). */
export const POST = route(
  async (req) => {
    const d = input.parse(await body(req, 2048));
    const r = await saveCartContact({ email: d.email ?? null, phone: d.phone || null, name: d.name || null, marketingOptIn: d.marketingOptIn, whatsappOptIn: d.whatsappOptIn });
    return json(r);
  },
  { rate: ["cart-contact", 30, 10 * 60_000] },
);
