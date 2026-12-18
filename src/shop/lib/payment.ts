/**
 * Payment methods.
 *
 *  razorpay     paid in full online before the order is confirmed
 *  cod          paid in full in cash on delivery
 *  cod_advance  "partial COD": an advance (a % of the total, set in Admin → Settings → Payments)
 *               is paid online, the balance in cash on delivery
 *
 * For cod_advance, payment_status moves pending → cod_pending (advance received, balance due)
 * → paid (balance collected on delivery), so the existing COD delivery flow applies unchanged.
 */
import type { PaymentStatus } from "./order-status";

export const PAYMENT_METHODS = ["razorpay", "cod", "cod_advance"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

/** Methods where cash is collected on delivery (courier COD handling, COD fee, PIN COD rules). */
export const collectsCash = (m: string) => m === "cod" || m === "cod_advance";
/** Methods that start with an online (Razorpay) payment. */
export const paysOnline = (m: string) => m === "razorpay" || m === "cod_advance";

/**
 * Splits a total into the advance paid online and the balance collected in cash.
 * The advance is rounded up to whole rupees so the cash part is always a round amount.
 */
export function advanceSplit(grandTotal: number, percent: number): { advance: number; balance: number } {
  const pct = Math.min(100, Math.max(0, percent));
  const total = Math.round(grandTotal * 100) / 100;
  const advance = Math.min(total, Math.ceil((total * pct) / 100));
  return { advance, balance: Math.round((total - advance) * 100) / 100 };
}

type OrderLike = { payment_method: string; payment_status: PaymentStatus; grand_total: number; advance_amount?: number | null; paid_at: string | null };

/** Has the advance of a partial-COD order been received (whether or not the balance has)? */
export const advanceReceived = (o: OrderLike) => o.payment_method === "cod_advance" && !["pending", "failed"].includes(o.payment_status);

/** Money received so far (before refunds). */
export function amountReceived(o: OrderLike): number {
  if (o.payment_method === "cod_advance") {
    if (o.paid_at) return o.grand_total; // balance collected on delivery
    return advanceReceived(o) ? Number(o.advance_amount ?? 0) : 0;
  }
  return ["paid", "partially_refunded", "refunded"].includes(o.payment_status) ? o.grand_total : 0;
}

/** Cash the courier must collect on delivery (0 when nothing is due). */
export function cashDueOnDelivery(o: OrderLike): number {
  if (o.payment_status !== "cod_pending") return 0;
  if (o.payment_method === "cod_advance") return Math.round((o.grand_total - Number(o.advance_amount ?? 0)) * 100) / 100;
  return o.payment_method === "cod" ? o.grand_total : 0;
}

/** Amount the customer pays online for this order (the whole total, or just the advance). */
export const onlineAmountDue = (o: { payment_method: string; grand_total: number; advance_amount?: number | null }) =>
  o.payment_method === "cod_advance" ? Number(o.advance_amount ?? 0) : o.grand_total;

export const PAYMENT_METHOD_LABEL: Record<PaymentMethod, string> = {
  razorpay: "Online payment",
  cod: "Cash on delivery",
  cod_advance: "Part online, part cash on delivery",
};
export const PAYMENT_METHOD_SHORT: Record<PaymentMethod, string> = { razorpay: "Online", cod: "COD", cod_advance: "Part COD" };
export const methodLabel = (m: string) => PAYMENT_METHOD_LABEL[m as PaymentMethod] ?? m;
export const methodShort = (m: string) => PAYMENT_METHOD_SHORT[m as PaymentMethod] ?? m;
