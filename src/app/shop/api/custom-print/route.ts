import { z } from "zod";
import { CUSTOM_PRINT_MAX_QTY, isQuality } from "@/shop/lib/custom-print";
import { addCustomPrintToCart, measureCustomPrint, quoteCustomPrint, signCustomPrintUpload } from "@/shop/server/custom-print";
import { getCartView } from "@/shop/server/cart";
import { body, json, route } from "@/shop/server/http";
import { publicCart } from "@/shop/server/serialize";

export const dynamic = "force-dynamic";

const options = z.object({
  technology: z.enum(["fdm", "sla"]),
  materialSlug: z.string().min(1).max(60),
  colour: z.string().trim().min(1).max(30),
  quality: z.string().refine(isQuality, "Pick a quality"),
  quantity: z.number().int().min(1).max(CUSTOM_PRINT_MAX_QTY * 50),
});

const input = z.discriminatedUnion("step", [
  z.object({ step: z.literal("sign"), name: z.string().min(1).max(200), size: z.number().int().positive() }),
  z.object({ step: z.literal("measure"), path: z.string().min(1).max(300), name: z.string().min(1).max(200) }),
  z.object({ step: z.literal("price"), id: z.uuid(), options }),
  z.object({ step: z.literal("add"), id: z.uuid(), options }),
]);

/**
 * Upload-to-buy: sign → (browser uploads to private storage) → measure → price → add.
 * Every price is computed here from the stored file; the browser never sends one.
 */
export const POST = route(
  async (req) => {
    const r = input.parse(await body(req, 8 * 1024));
    if (r.step === "sign") return json(await signCustomPrintUpload(r.name, r.size));
    if (r.step === "measure") return json(await measureCustomPrint(r.path, r.name));
    const o = { ...r.options, quality: r.options.quality as "draft" | "standard" | "fine" };
    if (r.step === "price") return json({ price: await quoteCustomPrint(r.id, o) });
    const price = await addCustomPrintToCart(r.id, o);
    return json({ price, cart: publicCart(await getCartView()) });
  },
  { rate: ["custom-print", 40, 10 * 60_000] },
);
