import "server-only";
import { estimateDelivery, formatDeliveryRange, type DeliveryEstimate } from "@/shop/lib/delivery";
import { PINCODE_RE } from "@/shop/lib/india";
import type { ShippingMethod, ShopSettings } from "@/shop/lib/settings-schema";
import { shopIntegrations } from "../env";
import * as shiprocket from "./shiprocket";

/**
 * Shipping rules come from Admin → Settings → Shipping. Shipments are managed
 * manually by default (carrier + tracking number entered in the admin). When
 * Shiprocket credentials are configured and the provider is set to "shiprocket",
 * serviceability checks and shipment creation use its API instead.
 */

/**
 * `cod`: full cash on delivery can be offered here (courier collects cash and COD is switched on).
 * `courierCod`: the courier can collect cash at this PIN at all — used by partial COD, which works
 * even when full COD is switched off.
 */
export type Serviceability = { serviceable: boolean; local: boolean; message: string; cod: boolean; courierCod: boolean };

export async function checkPincode(pincode: string, settings: ShopSettings): Promise<Serviceability> {
  const s = settings.shipping;
  if (!PINCODE_RE.test(pincode)) return { serviceable: false, local: false, cod: false, courierCod: false, message: "Enter a valid 6-digit PIN code." };
  if (s.blockedPincodes.includes(pincode) || (s.serviceablePrefixes.length && !s.serviceablePrefixes.some((p) => pincode.startsWith(p))))
    return { serviceable: false, local: false, cod: false, courierCod: false, message: "Sorry, we don't deliver to this PIN code yet. Contact us for alternatives." };
  const local = s.localPrefixes.some((p) => pincode.startsWith(p));

  if (s.provider === "shiprocket" && shopIntegrations.shiprocket) {
    const r = await shiprocket.serviceability(pincode).catch((e) => {
      console.error("[shop] shiprocket serviceability failed:", e);
      return null;
    });
    if (r && !r.serviceable) return { serviceable: false, local, cod: false, courierCod: false, message: "Our courier partners don't serve this PIN code yet." };
    if (r) return { serviceable: true, local, cod: r.cod && settings.payments.codEnabled, courierCod: r.cod, message: local ? "Delivers fast in Delhi NCR" : "Delivery available" };
  }
  return { serviceable: true, local, cod: settings.payments.codEnabled, courierCod: true, message: local ? "Delivers fast in Delhi NCR" : "Delivery available across India" };
}

export const enabledMethods = (settings: ShopSettings) => settings.shipping.methods.filter((m) => m.enabled);

export function findMethod(settings: ShopSettings, id: string | null | undefined): ShippingMethod {
  const methods = enabledMethods(settings);
  return methods.find((m) => m.id === id) ?? methods[0] ?? settings.shipping.methods[0];
}

/** Delivery estimate for a method — see src/shop/lib/delivery.ts (the one shared calculation). */
export const deliveryEstimate = (method: ShippingMethod, settings: ShopSettings, opts: { leadDays?: number; local?: boolean; now?: Date } = {}): DeliveryEstimate =>
  estimateDelivery(method, settings.shipping, opts);

export const formatEta = (e: DeliveryEstimate) => formatDeliveryRange(e.from, e.to)!;

/** Courier tracking links for common Indian carriers (used when the admin enters a tracking number manually). */
export function trackingUrl(carrier: string | null, awb: string | null): string | null {
  if (!awb) return null;
  const c = (carrier ?? "").toLowerCase();
  const n = encodeURIComponent(awb);
  if (c.includes("delhivery")) return `https://www.delhivery.com/track-v2/package/${n}`;
  if (c.includes("blue")) return `https://www.bluedart.com/web/guest/trackdartresult?trackFor=0&trackNo=${n}`;
  if (c.includes("dtdc")) return `https://www.dtdc.in/tracking.asp?strCnno=${n}`;
  if (c.includes("india post") || c.includes("speed post")) return `https://www.indiapost.gov.in/_layouts/15/dop.portal.tracking/trackconsignment.aspx`;
  if (c.includes("xpress")) return `https://www.xpressbees.com/shipment/tracking?awbNo=${n}`;
  if (c.includes("ekart")) return `https://ekartlogistics.com/shipmenttrack/${n}`;
  if (c.includes("shiprocket")) return `https://shiprocket.co/tracking/${n}`;
  return null;
}

export { shiprocket };
