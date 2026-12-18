import "server-only";
import { shopEnv } from "../env";

/**
 * Delhivery B2C shipment booking (Phase 6). Needs DELHIVERY_API_TOKEN and DELHIVERY_PICKUP_LOCATION
 * (the warehouse name registered in Delhivery One). Same base URL as tracking.
 *   Create:  POST {base}/api/cmu/create.json   body: format=json&data=<JSON>   (waybill auto-assigned)
 *   Label:   GET  {base}/api/p/packing_slip?wbns=<AWB>&pdf=true   → { packages: [{ pdf_download_link }] }
 *   Pickup:  POST {base}/fm/request/new/   JSON { pickup_time, pickup_date, pickup_location, expected_package_count }
 */

const headers = () => ({ Authorization: `Token ${shopEnv.delhivery.token}`, Accept: "application/json" });

export type DelhiveryShipment = {
  orderNumber: string;
  address: { fullName: string; phone: string; line1: string; line2?: string | null; city: string; state: string; pincode: string };
  /** 0 for prepaid; otherwise the cash the courier collects. */
  codAmount: number;
  totalAmount: number;
  description: string;
  quantity: number;
  weightG: number;
  dimsCm: { l: number; b: number; h: number };
  hsn: string | null;
};

const clean = (v: string, max: number) => v.replace(/[&#%;\\"'<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

export async function createShipment(s: DelhiveryShipment): Promise<{ awb: string }> {
  const data = {
    shipments: [{
      name: clean(s.address.fullName, 60),
      add: clean([s.address.line1, s.address.line2].filter(Boolean).join(", "), 200),
      pin: s.address.pincode,
      city: clean(s.address.city, 60),
      state: clean(s.address.state, 60),
      country: "India",
      phone: s.address.phone.replace(/\D/g, "").slice(-10),
      order: s.orderNumber,
      payment_mode: s.codAmount > 0 ? "COD" : "Prepaid",
      cod_amount: s.codAmount > 0 ? s.codAmount.toFixed(2) : "0",
      total_amount: s.totalAmount.toFixed(2),
      products_desc: clean(s.description, 200),
      quantity: String(s.quantity),
      weight: String(Math.max(1, Math.round(s.weightG))),
      shipment_length: String(s.dimsCm.l),
      shipment_width: String(s.dimsCm.b),
      shipment_height: String(s.dimsCm.h),
      shipping_mode: shopEnv.delhivery.shippingMode,
      hsn_code: s.hsn ?? "",
      waybill: "",
    }],
    pickup_location: { name: shopEnv.delhivery.pickupLocation },
  };
  const res = await fetch(`${shopEnv.delhivery.apiBase}/api/cmu/create.json`, {
    method: "POST",
    headers: { ...headers(), "Content-Type": "application/x-www-form-urlencoded" },
    body: `format=json&data=${encodeURIComponent(JSON.stringify(data))}`,
    signal: AbortSignal.timeout(20_000),
  });
  const body = (await res.json().catch(() => ({}))) as { success?: boolean; packages?: { waybill?: string; status?: string; remarks?: unknown }[]; rmk?: string };
  const pkg = body.packages?.[0];
  if (!res.ok || !pkg?.waybill || (pkg.status && pkg.status !== "Success")) {
    const why = Array.isArray(pkg?.remarks) ? pkg!.remarks.join("; ") : typeof pkg?.remarks === "string" ? pkg.remarks : body.rmk ?? `HTTP ${res.status}`;
    throw new Error(`Delhivery booking failed: ${String(why).slice(0, 200)}`);
  }
  return { awb: String(pkg.waybill) };
}

export async function labelUrl(awb: string): Promise<string | null> {
  const res = await fetch(`${shopEnv.delhivery.apiBase}/api/p/packing_slip?wbns=${encodeURIComponent(awb)}&pdf=true`, { headers: headers(), signal: AbortSignal.timeout(20_000) });
  const body = (await res.json().catch(() => ({}))) as { packages?: { pdf_download_link?: string }[] };
  return res.ok ? body.packages?.[0]?.pdf_download_link ?? null : null;
}

export async function schedulePickup(date: string, count = 1): Promise<{ ref: string | null; date: string }> {
  const res = await fetch(`${shopEnv.delhivery.apiBase}/fm/request/new/`, {
    method: "POST",
    headers: { ...headers(), "Content-Type": "application/json" },
    body: JSON.stringify({ pickup_time: "14:00:00", pickup_date: date, pickup_location: shopEnv.delhivery.pickupLocation, expected_package_count: count }),
    signal: AbortSignal.timeout(15_000),
  });
  const body = (await res.json().catch(() => ({}))) as { pickup_id?: string | number; incoming_center_name?: string; error?: unknown; pr_exist?: boolean };
  // An existing pickup request for the same day is fine: the courier collects every parcel.
  if (!res.ok && !body.pr_exist) throw new Error(`Delhivery pickup failed: HTTP ${res.status}`);
  return { ref: body.pickup_id != null ? String(body.pickup_id) : null, date };
}
