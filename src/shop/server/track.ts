import "server-only";
import { formatDeliveryRange } from "@/shop/lib/delivery";
import { ORDER_STATUS_LABEL, TRACKING_STEPS, trackingStepLabel, type OrderStatus } from "@/shop/lib/order-status";
import { mobileKey, normaliseOrderNumber } from "@/shop/lib/support";
import { isHttpsUrl } from "@/shop/lib/url";
import { safeEqual } from "./auth/crypto";
import { getOrderByNumber } from "./orders";

/**
 * Track my order (Phase 7): order number + the mobile number used at checkout. Nothing is
 * returned unless both match, and every miss gets the same answer. Only what a delivery status
 * page needs: no address, phone, email or prices.
 */
export type TrackResult = {
  orderNumber: string; status: OrderStatus; statusLabel: string; placedAt: string; eta: string | null;
  steps: { label: string; done: boolean; current: boolean }[];
  items: { name: string; quantity: number }[];
  shipment: { carrier: string | null; trackingNumber: string | null; trackingUrl: string | null; lastStatus: string | null; lastLocation: string | null; lastEventAt: string | null } | null;
};

export async function trackOrder(rawNumber: string, rawMobile: string): Promise<TrackResult | null> {
  const number = normaliseOrderNumber(rawNumber);
  const mobile = mobileKey(rawMobile);
  if (!number || !mobile) return null;
  const o = await getOrderByNumber(number);
  // Compare against the contact and the delivery phone, in constant time, even when the order doesn't exist.
  const phones = [o?.phone, o?.shipping_address?.phone].map(mobileKey).filter((p): p is string => !!p);
  let match = false;
  for (const p of phones.length ? phones : ["0000000000"]) if (safeEqual(p, mobile)) match = true;
  if (!o || !match) return null;
  const cancelled = o.status === "cancelled" || o.status === "refunded";
  const idx = TRACKING_STEPS.indexOf(o.status);
  const s = o.shipments.filter((x) => x.status !== "cancelled").at(-1) ?? null;
  return {
    orderNumber: o.order_number,
    status: o.status,
    statusLabel: o.status === "pending_payment" ? "Waiting for payment" : ORDER_STATUS_LABEL[o.status],
    placedAt: o.created_at,
    eta: !cancelled && o.status !== "delivered" ? formatDeliveryRange(o.estimated_delivery_from, o.estimated_delivery_to, { weekday: false, longMonth: true }) ?? null : null,
    steps: cancelled ? [] : TRACKING_STEPS.map((st, i) => ({ label: trackingStepLabel(st, o), done: idx >= 0 && i <= idx, current: i === idx })),
    items: o.items.map((i) => ({ name: i.product_name, quantity: i.quantity })),
    shipment: s ? {
      carrier: s.carrier, trackingNumber: s.tracking_number, trackingUrl: s.tracking_url && isHttpsUrl(s.tracking_url) ? s.tracking_url : null,
      lastStatus: s.last_status, lastLocation: s.last_location, lastEventAt: s.last_event_at,
    } : null,
  };
}
