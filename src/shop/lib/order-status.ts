/** Order & payment status vocabulary shared by storefront, emails and admin. */
export const ORDER_STATUSES = [
  "pending_payment",
  "payment_confirmed",
  "processing",
  "printing",
  "ready_for_shipment",
  "shipped",
  "delivered",
  "cancelled",
  "refunded",
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const PAYMENT_STATUSES = ["pending", "cod_pending", "paid", "failed", "refunded", "partially_refunded"] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const ORDER_STATUS_LABEL: Record<OrderStatus, string> = {
  pending_payment: "Pending payment",
  payment_confirmed: "Payment confirmed",
  processing: "Processing",
  printing: "Printing",
  ready_for_shipment: "Ready for shipment",
  shipped: "Shipped",
  delivered: "Delivered",
  cancelled: "Cancelled",
  refunded: "Refunded",
};

export const PAYMENT_STATUS_LABEL: Record<PaymentStatus, string> = {
  pending: "Awaiting payment",
  cod_pending: "Cash on delivery",
  paid: "Paid",
  failed: "Payment failed",
  refunded: "Refunded",
  partially_refunded: "Partially refunded",
};

/** Which manual status changes the admin may make from each status. */
export const ORDER_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  pending_payment: ["payment_confirmed", "processing", "cancelled"],
  payment_confirmed: ["processing", "printing", "ready_for_shipment", "cancelled"],
  processing: ["printing", "ready_for_shipment", "shipped", "cancelled"],
  printing: ["processing", "ready_for_shipment", "shipped", "cancelled"],
  ready_for_shipment: ["processing", "printing", "shipped", "cancelled"],
  shipped: ["delivered"],
  delivered: ["refunded"],
  cancelled: [],
  refunded: [],
};

/** Steps shown on the customer's tracking timeline. */
export const TRACKING_STEPS: OrderStatus[] = ["payment_confirmed", "processing", "printing", "ready_for_shipment", "shipped", "delivered"];

/** Being made or about to leave: not shipped yet, not closed. */
export const IN_PRODUCTION: OrderStatus[] = ["payment_confirmed", "processing", "printing", "ready_for_shipment"];

export const statusTone = (s: string) =>
  s === "delivered" || s === "paid" || s === "payment_confirmed"
    ? "success"
    : s === "cancelled" || s === "failed" || s === "refunded"
      ? "danger"
      : s === "pending_payment" || s === "pending"
        ? "warning"
        : "info";

/** Customers may cancel themselves only before the order is being made. */
export const customerCanCancel = (s: OrderStatus) => s === "pending_payment" || s === "payment_confirmed";

/**
 * Shipment status to store when the admin also marks the order as shipped: a parcel that is still
 * "pending"/"packed" becomes "shipped"; a later courier status the admin picked is kept.
 */
export const shipmentStatusWhenOrderShipped = (picked: string) => (picked === "pending" || picked === "packed" ? "shipped" : picked);

/**
 * Label for a step of the customer's order timeline. For cash on delivery the first step isn't a
 * payment: it reads "Order confirmed · pay on delivery" until the cash is collected. For partial COD
 * it reads "Advance paid · rest on delivery" until the balance is collected.
 */
export function trackingStepLabel(step: OrderStatus, order: { payment_method: string; payment_status: PaymentStatus }): string {
  if (step === "payment_confirmed" && order.payment_method === "cod") return order.payment_status === "paid" ? "Payment received" : "Order confirmed · pay on delivery";
  if (step === "payment_confirmed" && order.payment_method === "cod_advance") return order.payment_status === "cod_pending" ? "Advance paid · rest on delivery" : ORDER_STATUS_LABEL[step];
  return ORDER_STATUS_LABEL[step];
}

/** Payment status label for one order: partial-COD orders awaiting the balance read "Advance paid · balance on delivery". */
export function paymentStatusLabel(order: { payment_method: string; payment_status: PaymentStatus }): string {
  if (order.payment_method === "cod_advance" && order.payment_status === "cod_pending") return "Advance paid · balance on delivery";
  return PAYMENT_STATUS_LABEL[order.payment_status];
}
