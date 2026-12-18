import { round2 } from "./money";

type OrderMoney = {
  discount_total: number; coupon_code?: string | null; prepaid_discount?: number | null;
  loyalty_discount?: number | null; loyalty_points_redeemed?: number | null; referral_discount?: number | null;
};

/**
 * The discount rows of an order summary, each discount on its own line. "Discount" is whatever
 * isn't listed separately (coupon, bundle and bulk savings). Amounts are positive.
 */
export function discountRows(o: OrderMoney): { label: string; amount: number }[] {
  const prepaid = Number(o.prepaid_discount ?? 0);
  const loyalty = Number(o.loyalty_discount ?? 0);
  const referral = Number(o.referral_discount ?? 0);
  const other = round2(Number(o.discount_total) - prepaid - loyalty - referral);
  return [
    { label: `Discount${o.coupon_code ? ` (${o.coupon_code})` : ""}`, amount: other },
    { label: "Referral discount", amount: referral },
    { label: "Online payment discount", amount: prepaid },
    { label: `Loyalty points (${o.loyalty_points_redeemed ?? 0})`, amount: loyalty },
  ].filter((r) => r.amount > 0.004);
}
