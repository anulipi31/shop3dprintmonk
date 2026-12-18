import "server-only";
import type { CartView } from "./cart";

/** What the browser receives about a cart — no internal ids beyond what it needs. */
export function publicCart(c: CartView) {
  const line = (l: CartView["lines"][number]) => ({
    id: l.id,
    variantId: l.variantId,
    productId: l.productId,
    slug: l.slug,
    name: l.name,
    variantTitle: l.variantTitle,
    imageUrl: l.imageUrl,
    unitPrice: l.unitPrice,
    compareAt: l.compareAt,
    quantity: l.quantity,
    maxQuantity: l.maxQuantity,
    customizationLabels: l.customizationLabels,
    lineTotal: l.lineTotal,
    issue: l.issue,
    kind: l.kind ?? "product",
    bulkPercent: l.bulkPercent ?? 0,
  });
  const t = c.totals;
  return {
    lines: c.lines.map(line),
    saved: c.saved.map(line),
    itemCount: c.itemCount,
    couponCode: c.couponCode,
    couponError: c.couponError,
    couponApplied: !!t.coupon?.applied,
    /** Set when the code wasn't used because a bundle saves more. */
    couponNotice: t.coupon?.superseded ? t.coupon.message : null,
    bundles: t.bundles.map((b) => ({ name: b.name, discount: b.discount })),
    hasIssues: c.hasIssues,
    personalisedBlocked: c.personalisedBlocked,
    /** Checkout only: points the customer has and could use here (null = loyalty off / guest). */
    loyalty: c.loyaltyBalance == null ? null : { balance: c.loyaltyBalance, available: t.loyaltyAvailable, used: t.loyaltyPoints },
    /** Checkout only: referral discount from a friend's link. */
    referral: c.referral.status === "none" ? null : c.referral.status === "ok"
      ? { status: "ok" as const, amount: c.referral.amount, applied: !!t.referral?.applied, message: t.referral?.message ?? null }
      : { status: "blocked" as const, amount: 0, applied: false, message: c.referral.message },
    totals: {
      subtotal: t.subtotal,
      discountTotal: t.discountTotal,
      bundleDiscount: t.bundleDiscount,
      bulkDiscount: t.bulkDiscount,
      prepaidDiscount: t.prepaidDiscount,
      referralDiscount: t.referralDiscount,
      loyaltyDiscount: t.loyaltyDiscount,
      loyaltyPoints: t.loyaltyPoints,
      giftWrapFee: t.giftWrapFee,
      shippingTotal: t.shippingTotal,
      shippingFreeReason: t.shippingFreeReason,
      amountForFreeShipping: t.amountForFreeShipping,
      codFee: t.codFee,
      taxTotal: t.taxTotal,
      grandTotal: t.grandTotal,
      taxBreakdown: t.taxBreakdown,
    },
  };
}
export type PublicCart = ReturnType<typeof publicCart>;
