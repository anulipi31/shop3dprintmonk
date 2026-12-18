import { z } from "zod";
import { addressSchema, gstinSchema } from "@/shop/lib/validation";
import { body, json, route } from "@/shop/server/http";
import { placePayLinkOrder } from "@/shop/server/pay-links";

export const dynamic = "force-dynamic";

const schema = z
  .object({
    token: z.string().regex(/^[\w-]{20,64}$/),
    idempotencyKey: z.uuid(),
    shippingAddress: addressSchema,
    billingSameAsShipping: z.boolean().default(true),
    billingAddress: addressSchema.optional().nullable(),
    gstin: gstinSchema,
    businessName: z.string().trim().max(160).optional().nullable().transform((v) => v || null),
    notes: z.string().trim().max(1000).optional().nullable().transform((v) => v || null),
    acceptTerms: z.literal(true, { error: "Please accept the terms to continue" }),
  })
  .superRefine((d, ctx) => {
    if (!d.billingSameAsShipping && !d.billingAddress) ctx.addIssue({ code: "custom", path: ["billingAddress"], message: "Enter a billing address" });
    if (d.gstin && !d.businessName) ctx.addIssue({ code: "custom", path: ["businessName"], message: "Enter the registered business name for the GST invoice" });
  });

/** Pay a quote link: the items and price come from the stored link, never from the browser. */
export const POST = route(
  async (req, { ip }) => {
    const d = schema.parse(await body(req, 32 * 1024));
    const result = await placePayLinkOrder(
      d.token,
      { idempotencyKey: d.idempotencyKey, shippingAddress: d.shippingAddress, billingAddress: d.billingSameAsShipping ? null : (d.billingAddress ?? null), gstin: d.gstin, businessName: d.businessName, notes: d.notes },
      ip,
    );
    return json(result, 201);
  },
  { rate: ["pay-link", 10, 10 * 60_000] },
);
