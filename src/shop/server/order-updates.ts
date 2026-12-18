import "server-only";
import { orderUpdateRoute, ORDER_UPDATE_LABEL, type OrderUpdateKind } from "@/shop/lib/after-sales";
import { firstName } from "@/shop/lib/messaging";
import { channelsFor, sendMessage } from "./messaging";
import * as notify from "./notifications";
import { addEvent, getOrderById, toEmailOrder, type OrderRow } from "./orders";
import { photoUrl } from "./photos";
import { getSettings } from "./settings";

/**
 * WhatsApp order updates (Phase 4). Each update goes by WhatsApp when the store setting is on,
 * the customer opted in at checkout and an approved template is set for that update; otherwise the
 * new updates (printing, photo, out for delivery) fall back to email. Confirmation, shipped and
 * delivered keep their existing emails either way. Every send and failure is logged on the order
 * history (internal notes). Never throws.
 */
export async function notifyOrderUpdate(orderOrId: OrderRow | string, kind: OrderUpdateKind): Promise<void> {
  try {
    const o = typeof orderOrId === "string" ? await getOrderById(orderOrId) : orderOrId;
    if (!o || ["cancelled", "refunded"].includes(o.status)) return;
    // Phase 8: devices that turned on notifications for this order get every update (own opt-in).
    const { sendOrderPush } = await import("./push");
    const pushed = await sendOrderPush(o, kind);
    if (pushed) await addEvent(o.id, { note: `Notification “${ORDER_UPDATE_LABEL[kind]}” sent to ${pushed} device${pushed > 1 ? "s" : ""}.`, visible: false });
    const settings = await getSettings();
    const route = orderUpdateRoute({
      kind,
      enabled: settings.afterSales.whatsappOrderUpdates,
      optedIn: Boolean(o.whatsapp_updates),
      whatsappReady: channelsFor(kind).includes("whatsapp"),
      codAskedOnWhatsApp: o.cod_confirm_channel === "whatsapp",
    });
    if (route === "skip") return;
    const label = ORDER_UPDATE_LABEL[kind];
    // The photo travels as a signed link (WhatsApp fetches it once; the email shows it for a week).
    const image = kind === "order_photo" ? await photoUrl(o.printing_photo_path, 7 * 86_400) : null;

    if (route === "whatsapp") {
      const link = notify.orderLink(o);
      const last = o.shipments.at(-1);
      const values =
        kind === "order_shipped"
          ? [firstName(o.customer_name), o.order_number, last?.carrier ?? "Courier", last?.tracking_url || link]
          : [firstName(o.customer_name), o.order_number, link];
      if (kind === "order_photo" && !image) {
        await addEvent(o.id, { note: `WhatsApp update “${label}” not sent: photo link unavailable.`, visible: false });
        return;
      }
      const r = await sendMessage(o.phone, kind, values, ["whatsapp"], image ? { imageUrl: image } : {});
      await addEvent(o.id, { note: r.ok ? `WhatsApp update “${label}” sent.` : `WhatsApp update “${label}” failed: ${r.error.slice(0, 160)}`, visible: false });
      if (r.ok) return;
      // A failed WhatsApp send still reaches the customer by email for the new updates.
      if (!["order_printing", "order_photo", "order_out_for_delivery"].includes(kind)) return;
    }

    const email = toEmailOrder(o);
    const res =
      kind === "order_printing" ? await notify.sendOrderPrinting(email)
      : kind === "order_photo" ? await notify.sendOrderPhoto(email, image)
      : kind === "order_out_for_delivery" ? await notify.sendOrderOutForDelivery(email)
      : null;
    if (res) await addEvent(o.id, { note: res.ok ? `Email update “${label}” sent.` : `Email update “${label}” failed: ${res.error.slice(0, 160)}`, visible: false });
  } catch (e) {
    console.error(`[shop] order update ${kind} failed:`, e);
  }
}
