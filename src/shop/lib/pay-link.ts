import { z } from "zod";
import { computeTotals, type PricingLine, type Totals } from "./pricing";

/**
 * Quote-to-order pay links: the team fixes the items, price and validity; the customer only
 * adds an address and pays. Shared by the admin form and the server. Unit tested.
 */
export const payLinkItemSchema = z.object({
  description: z.string().trim().min(2, "Describe the item").max(200),
  quantity: z.number().int().min(1).max(100000),
  /** Per piece, in the store's price convention (incl. GST when prices include tax). */
  unitPrice: z.number().positive("Enter a price").max(10_000_000),
  gstRate: z.number().min(0).max(28),
  hsnCode: z.string().trim().max(12).optional().nullable().transform((v) => v || null),
});
export type PayLinkItem = z.infer<typeof payLinkItemSchema>;

export const payLinkCreateSchema = z.object({
  customerName: z.string().trim().min(2, "Enter the customer's name").max(120),
  email: z.email("Enter a valid email").max(200).transform((v) => v.trim().toLowerCase()),
  phone: z.string().trim().regex(/^(\+?91)?[6-9]\d{9}$/, "Enter a 10-digit Indian mobile number"),
  enquiryReference: z.string().trim().toUpperCase().max(30).optional().nullable().transform((v) => v || null),
  items: z.array(payLinkItemSchema).min(1, "Add at least one item").max(30),
  shippingAmount: z.number().min(0).max(100000).default(0),
  validDays: z.number().int().min(1).max(90).default(7),
  note: z.string().trim().max(1000).optional().nullable().transform((v) => v || null),
  sendEmail: z.boolean().default(true),
});
export type PayLinkCreate = z.infer<typeof payLinkCreateSchema>;

export const payLinkLines = (items: PayLinkItem[]): PricingLine[] =>
  items.map((it, i) => ({ key: `pl${i}`, productId: "", categoryIds: [], unitPrice: it.unitPrice, quantity: it.quantity, gstRate: it.gstRate, noCoupon: true }));

/** Totals for a pay link: fixed items and shipping, no coupons, online payment only. */
export function payLinkTotals(
  items: PayLinkItem[],
  shippingAmount: number,
  tax: { pricesIncludeTax: boolean; shippingGstRate: number; storeStateCode: string | null; destinationStateCode: string | null },
): Totals {
  return computeTotals({
    lines: payLinkLines(items),
    coupon: null,
    shipping: { id: "quote", label: "Delivery", rate: shippingAmount, freeAbove: null },
    paymentMethod: "razorpay",
    codFee: 0,
    pricesIncludeTax: tax.pricesIncludeTax,
    shippingGstRate: tax.shippingGstRate,
    storeStateCode: tax.storeStateCode,
    destinationStateCode: tax.destinationStateCode,
  });
}

export type PayLinkState = "active" | "expired" | "used" | "cancelled";
export function payLinkState(l: { status: string; valid_until: string }, now = new Date()): PayLinkState {
  if (l.status === "used" || l.status === "cancelled") return l.status;
  return new Date(l.valid_until) <= now ? "expired" : "active";
}
