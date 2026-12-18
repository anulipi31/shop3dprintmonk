/**
 * Pure rules for Phase 4 "after purchase" features (no I/O, unit-tested):
 * WhatsApp order-update routing, return/replacement eligibility, review rewards and reminders.
 */

// ── Order updates ──────────────────────────────────────────────────────────
export const ORDER_UPDATE_KINDS = ["order_confirmed", "order_printing", "order_photo", "order_shipped", "order_out_for_delivery", "order_delivered"] as const;
export type OrderUpdateKind = (typeof ORDER_UPDATE_KINDS)[number];

export const ORDER_UPDATE_LABEL: Record<OrderUpdateKind, string> = {
  order_confirmed: "Order confirmed",
  order_printing: "Printing",
  order_photo: "Photo of your item",
  order_shipped: "Shipped",
  order_out_for_delivery: "Out for delivery",
  order_delivered: "Delivered",
};

/**
 * Updates that already have their own email (confirmation, shipped, delivered) keep it.
 * The new ones (printing, photo, out for delivery) are emailed only when WhatsApp can't carry them.
 */
export const EMAIL_FALLBACK_KINDS: OrderUpdateKind[] = ["order_printing", "order_photo", "order_out_for_delivery"];

export type UpdateRoute = "whatsapp" | "email" | "skip";

export function orderUpdateRoute(i: {
  kind: OrderUpdateKind;
  /** Store setting "WhatsApp order updates". */
  enabled: boolean;
  /** The customer ticked "Send me order updates on WhatsApp". */
  optedIn: boolean;
  /** WhatsApp is configured and this kind has an approved template. */
  whatsappReady: boolean;
  /** The COD confirmation request already went out on WhatsApp (it doubles as the "confirmed" message). */
  codAskedOnWhatsApp?: boolean;
}): UpdateRoute {
  if (i.kind === "order_confirmed" && i.codAskedOnWhatsApp) return "skip";
  if (i.enabled && i.optedIn && i.whatsappReady) return "whatsapp";
  return EMAIL_FALLBACK_KINDS.includes(i.kind) ? "email" : "skip";
}

/** Default for the checkout checkbox: on for cash on delivery, off otherwise. */
export const whatsappUpdatesDefault = (paymentMethod: string) => paymentMethod === "cod" || paymentMethod === "cod_advance";

// ── Returns and replacements ───────────────────────────────────────────────
export const RETURN_REASONS = [
  { value: "damaged", label: "Arrived damaged or broken", fault: true },
  { value: "defective", label: "Print defect (layers, warping, missing detail)", fault: true },
  { value: "wrong_item", label: "Wrong item, colour or size", fault: true },
  { value: "missing_part", label: "Part of the order is missing", fault: true },
  { value: "not_as_described", label: "Not as described", fault: false },
  { value: "changed_mind", label: "Changed my mind", fault: false },
] as const;
export type ReturnReason = (typeof RETURN_REASONS)[number]["value"];
export const RETURN_REASON_VALUES = RETURN_REASONS.map((r) => r.value) as [ReturnReason, ...ReturnReason[]];
export const returnReasonLabel = (v: string) => RETURN_REASONS.find((r) => r.value === v)?.label ?? v;
/** Personalised and custom-printed items can only come back when something is wrong with them. */
export const isFaultReason = (v: string) => RETURN_REASONS.some((r) => r.value === v && r.fault);

export const RETURN_STATUSES = ["requested", "approved", "rejected", "received", "refunded", "replaced", "closed"] as const;
export type ReturnStatus = (typeof RETURN_STATUSES)[number];
export const RETURN_STATUS_LABEL: Record<ReturnStatus, string> = {
  requested: "Requested",
  approved: "Approved",
  rejected: "Rejected",
  received: "Item received",
  refunded: "Refunded",
  replaced: "Replacement sent",
  closed: "Closed",
};
/** Admin steps allowed from each status. */
export const RETURN_TRANSITIONS: Record<ReturnStatus, ReturnStatus[]> = {
  requested: ["approved", "rejected"],
  approved: ["received", "refunded", "replaced", "rejected", "closed"],
  received: ["refunded", "replaced", "closed"],
  rejected: [],
  refunded: ["closed"],
  replaced: ["closed"],
  closed: [],
};
/** Statuses that still hold items (they can't be requested again). */
export const OPEN_OR_DONE_RETURN: ReturnStatus[] = ["requested", "approved", "received", "refunded", "replaced", "closed"];

export type ReturnableItem = { id: string; quantity: number; alreadyRequested: number; personalised: boolean };

export type ReturnEligibility =
  | { ok: true; until: Date; items: { id: string; available: number; personalised: boolean }[] }
  | { ok: false; reason: string; until: Date | null };

const DAY = 86_400_000;

/** Can this order still be returned, and how many of each item? */
export function returnEligibility(i: { status: string; deliveredAt: string | null; windowDays: number; now?: Date; items: ReturnableItem[] }): ReturnEligibility {
  const now = i.now ?? new Date();
  if (i.status !== "delivered") return { ok: false, reason: "Returns open once the order has been delivered.", until: null };
  const delivered = i.deliveredAt ? new Date(i.deliveredAt) : null;
  if (!delivered || Number.isNaN(delivered.getTime())) return { ok: false, reason: "Returns open once the order has been delivered.", until: null };
  const until = new Date(delivered.getTime() + i.windowDays * DAY);
  if (now > until) return { ok: false, reason: `The ${i.windowDays}-day return window has closed.`, until };
  const items = i.items.map((x) => ({ id: x.id, available: Math.max(0, x.quantity - x.alreadyRequested), personalised: x.personalised })).filter((x) => x.available > 0);
  if (!items.length) return { ok: false, reason: "All items on this order already have a return request.", until };
  return { ok: true, until, items };
}

export type ReturnPick = { orderItemId: string; quantity: number };

/** Checks a customer's pick against the eligibility result. Returns an error message or null. */
export function validateReturnPick(e: Extract<ReturnEligibility, { ok: true }>, picks: ReturnPick[], reason: string): string | null {
  const wanted = picks.filter((p) => p.quantity > 0);
  if (!wanted.length) return "Choose at least one item.";
  const seen = new Set<string>();
  for (const p of wanted) {
    if (seen.has(p.orderItemId)) return "Each item can be picked once.";
    seen.add(p.orderItemId);
    const it = e.items.find((x) => x.id === p.orderItemId);
    if (!it) return "One of the items can't be returned.";
    if (!Number.isInteger(p.quantity) || p.quantity > it.available) return "That quantity can't be returned.";
    if (it.personalised && !isFaultReason(reason)) return "Personalised and custom-printed items can only be returned if they arrived damaged, defective, wrong or incomplete.";
  }
  return null;
}

/** Suggested refund for the picked items: their share of what was paid (line total incl. GST, after discounts). */
export function suggestedRefund(items: { id: string; quantity: number; line_total: number }[], picks: { orderItemId: string; quantity: number }[]): number {
  let sum = 0;
  for (const p of picks) {
    const it = items.find((x) => x.id === p.orderItemId);
    if (it && it.quantity > 0) sum += (Number(it.line_total) / it.quantity) * Math.min(p.quantity, it.quantity);
  }
  return Math.round(sum * 100) / 100;
}

// ── Reviews ────────────────────────────────────────────────────────────────
/** A review request is due N days after delivery (once). */
export function reviewRequestDue(deliveredAt: string | null, days: number, sentAt: string | null, now = new Date()): boolean {
  if (!deliveredAt || sentAt) return false;
  const d = new Date(deliveredAt).getTime();
  return !Number.isNaN(d) && now.getTime() >= d + days * DAY;
}

/** Photo reviews earn a reward coupon once approved, if the store turned it on. */
export const earnsPhotoReward = (i: { rewardPercent: number; photoCount: number; alreadyRewarded: boolean; status: string }) =>
  i.rewardPercent > 0 && i.photoCount > 0 && !i.alreadyRewarded && i.status === "approved";

// ── Reminders ──────────────────────────────────────────────────────────────
/** "Order again" reminder: N days after delivery (0 = off), once per order. */
export function reorderReminderDue(deliveredAt: string | null, days: number, sentAt: string | null, now = new Date()): boolean {
  if (days <= 0 || !deliveredAt || sentAt) return false;
  const d = new Date(deliveredAt).getTime();
  // Don't send very old ones when the setting is first switched on.
  return !Number.isNaN(d) && now.getTime() >= d + days * DAY && now.getTime() < d + (days + 14) * DAY;
}

/** An occasion campaign goes out `daysBefore` days before its date, until the date itself. */
export function campaignDue(occasionDate: string, daysBefore: number, now = new Date()): boolean {
  const day = Date.parse(`${occasionDate}T00:00:00+05:30`);
  if (Number.isNaN(day)) return false;
  return now.getTime() >= day - daysBefore * DAY && now.getTime() < day + DAY;
}
