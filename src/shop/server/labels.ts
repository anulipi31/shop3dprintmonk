import "server-only";
import { PDFDocument } from "pdf-lib";
import { serverEnv } from "@/lib/env";
import { addWorkingDays, todayInIndia } from "@/shop/lib/delivery";
import { IN_PRODUCTION } from "@/shop/lib/order-status";
import { cashDueOnDelivery } from "@/shop/lib/payment";
import { db, must, ShopError } from "./db";
import { shopIntegrations } from "./env";
import { addEvent, getOrderById, upsertShipment } from "./orders";
import { getSettings } from "./settings";
import * as delhivery from "./shipping/delhivery-ship";
import { shiprocket, trackingUrl } from "./shipping";

/**
 * Courier booking (Phase 6): books the parcel with Shiprocket or Delhivery, stores the AWB,
 * downloads the label PDF into private storage and books the pickup. Only one booking per order
 * can run at a time, and an order that already has a courier AWB isn't booked again.
 */

export type LabelProvider = "shiprocket" | "delhivery";
export const labelProviders = (): LabelProvider[] => [
  ...(shopIntegrations.shiprocket ? (["shiprocket"] as const) : []),
  ...(shopIntegrations.delhiveryShipments ? (["delhivery"] as const) : []),
];

const LABEL_ROOT = "shop-labels";
const bucket = () => db().storage.from(serverEnv.quoteBucket);
const MAX_LABEL_BYTES = 5 * 1024 * 1024;

/** Downloads a label PDF from the courier (https only, size-limited, must be a PDF). */
async function fetchLabel(url: string): Promise<Uint8Array> {
  const u = new URL(url);
  if (u.protocol !== "https:") throw new Error("label link isn't https");
  const res = await fetch(u, { signal: AbortSignal.timeout(20_000), redirect: "follow" });
  if (!res.ok) throw new Error(`label download failed: HTTP ${res.status}`);
  const buf = new Uint8Array(await res.arrayBuffer());
  if (buf.length > MAX_LABEL_BYTES) throw new Error("label is too large");
  if (String.fromCharCode(...buf.slice(0, 4)) !== "%PDF") throw new Error("label isn't a PDF");
  return buf;
}

async function storeLabel(orderId: string, awb: string, pdf: Uint8Array) {
  const path = `${LABEL_ROOT}/${orderId}/${awb.replace(/[^A-Za-z0-9_-]/g, "")}.pdf`;
  const up = await bucket().upload(path, pdf, { contentType: "application/pdf", upsert: true });
  if (up.error) throw new Error(`label upload failed: ${up.error.message}`);
  return path;
}

export async function labelFile(path: string | null | undefined): Promise<Uint8Array | null> {
  if (!path || !path.startsWith(`${LABEL_ROOT}/`)) return null;
  const { data } = await bucket().download(path);
  return data ? new Uint8Array(await data.arrayBuffer()) : null;
}

/** One PDF with every label (bulk printing). */
export async function mergedLabels(orderIds: string[]) {
  const { data } = await db().from("shop_shipments").select("order_id, label_path, created_at").in("order_id", orderIds).not("label_path", "is", null).neq("status", "cancelled").order("created_at");
  const out = await PDFDocument.create();
  let count = 0;
  for (const row of (data ?? []) as { order_id: string; label_path: string }[]) {
    const bytes = await labelFile(row.label_path);
    if (!bytes) continue;
    try {
      const doc = await PDFDocument.load(bytes);
      for (const page of await out.copyPages(doc, doc.getPageIndices())) out.addPage(page);
      count++;
    } catch (e) {
      console.error("[shop] label merge skipped a file:", e);
    }
  }
  return { pdf: count ? await out.save() : null, count };
}

export async function bookShipment(orderId: string, provider: LabelProvider, actor: string) {
  if (!labelProviders().includes(provider)) throw new ShopError(provider === "delhivery" ? "Delhivery booking isn't configured (DELHIVERY_API_TOKEN and DELHIVERY_PICKUP_LOCATION)." : "Shiprocket isn't configured (SHIPROCKET_EMAIL / SHIPROCKET_PASSWORD).", 400);
  const o = await getOrderById(orderId);
  if (!o) throw new ShopError("Order not found.", 404);
  if (!IN_PRODUCTION.includes(o.status)) throw new ShopError(`${o.order_number}: only orders that haven't shipped can be booked.`, 409);
  if (o.cod_confirm_status === "pending") throw new ShopError(`${o.order_number}: the customer hasn't confirmed this cash-on-delivery order yet.`, 409);
  if (o.shipments.some((s) => ["shiprocket", "delhivery"].includes(s.provider) && s.tracking_number && s.status !== "cancelled"))
    throw new ShopError(`${o.order_number} already has a courier AWB.`, 409);
  if (provider === "shiprocket" && o.payment_method === "cod_advance")
    throw new ShopError(`${o.order_number}: Shiprocket can't collect only the balance of a part-paid order. Use Delhivery or book it by hand.`, 409);

  // Claim (expires after 2 minutes in case the server stopped half-way).
  const stale = new Date(Date.now() - 120_000).toISOString();
  const nowIso = new Date().toISOString();
  // Two conditional updates (each atomic): a free order, or one whose earlier claim went stale.
  let claim = must(await db().from("shop_orders").update({ shipment_booking_at: nowIso }).eq("id", o.id).is("shipment_booking_at", null).select("id"), "claim booking");
  if (!claim?.length) claim = must(await db().from("shop_orders").update({ shipment_booking_at: nowIso }).eq("id", o.id).lt("shipment_booking_at", stale).select("id"), "claim booking");
  if (!claim?.length) throw new ShopError(`${o.order_number} is already being booked.`, 409);

  try {
    const settings = await getSettings();
    const p = settings.production;
    const { data: vs } = await db().from("shop_variants").select("id, weight_g").in("id", o.items.map((i) => i.variant_id).filter((v): v is string => !!v));
    const w = new Map((vs ?? []).map((v) => [v.id as string, Number(v.weight_g ?? 0)]));
    const itemsWeight = o.items.reduce((s, i) => s + (i.variant_id ? w.get(i.variant_id) ?? 0 : 0) * i.quantity, 0);
    const weightG = itemsWeight > 0 ? Math.max(itemsWeight + 50, 50) : p.parcelWeightG;
    const dims = { l: p.parcelLengthCm, b: p.parcelBreadthCm, h: p.parcelHeightCm };
    const cod = cashDueOnDelivery(o);

    let awb: string | null = null;
    let carrier = provider === "delhivery" ? "Delhivery" : "Shiprocket";
    let providerRef: string | null = null;
    if (provider === "shiprocket") {
      const r = await shiprocket.createShipment({
        orderNumber: o.order_number, createdAt: o.created_at, paymentMethod: o.payment_method === "cod" ? "cod" : "razorpay", grandTotal: o.grand_total, codAmount: cod, address: o.shipping_address, email: o.email,
        items: o.items.map((i) => ({ name: i.product_name, sku: i.sku, quantity: i.quantity, unitPrice: i.unit_price, hsn: i.hsn_code })), weightKg: Math.max(0.05, weightG / 1000), dimsCm: dims,
      });
      awb = r.trackingNumber;
      carrier = r.carrier;
      providerRef = r.providerRef;
    } else {
      const r = await delhivery.createShipment({
        orderNumber: o.order_number, address: o.shipping_address, codAmount: cod, totalAmount: o.grand_total,
        description: o.items.map((i) => `${i.quantity} x ${i.product_name}`).join(", "), quantity: o.items.reduce((s, i) => s + i.quantity, 0), weightG, dimsCm: dims, hsn: o.items[0]?.hsn_code ?? null,
      });
      awb = r.awb;
      providerRef = r.awb;
    }
    await upsertShipment(o.id, { carrier, trackingNumber: awb, trackingUrl: trackingUrl(carrier, awb), status: "packed", provider, providerRef }, actor);
    const { data: ship } = await db().from("shop_shipments").select("id").eq("order_id", o.id).eq("provider", provider).order("created_at", { ascending: false }).limit(1).maybeSingle();
    const notes: string[] = [`${carrier} booked${awb ? ` (AWB ${awb})` : ""}`];

    // Label: failures don't undo the booking — the team can retry from the order page.
    if (awb && ship) {
      try {
        const url = provider === "shiprocket" ? await shiprocket.generateLabel(providerRef!) : await delhivery.labelUrl(awb);
        if (!url) throw new Error("no label link returned");
        const path = await storeLabel(o.id, awb, await fetchLabel(url));
        must(await db().from("shop_shipments").update({ label_path: path }).eq("id", ship.id), "save label");
        notes.push("label saved");
      } catch (e) {
        console.error(`[shop] label for ${o.order_number} failed:`, e);
        notes.push(`label not available yet (${e instanceof Error ? e.message : "error"})`);
      }
      if (p.schedulePickup) {
        try {
          const r = provider === "shiprocket" ? await shiprocket.schedulePickup(providerRef!) : await delhivery.schedulePickup(addWorkingDays(todayInIndia(), 1));
          must(await db().from("shop_shipments").update({ pickup_ref: r.ref, pickup_on: r.date }).eq("id", ship.id), "save pickup");
          notes.push(`pickup booked${r.date ? ` for ${r.date}` : ""}`);
        } catch (e) {
          console.error(`[shop] pickup for ${o.order_number} failed:`, e);
          notes.push("pickup not booked — book it in the courier panel");
        }
      }
    }
    await addEvent(o.id, { note: notes.join(" · "), actor, visible: false });
    return { awb, message: `${o.order_number}: ${notes.join(", ")}.` };
  } finally {
    await db().from("shop_orders").update({ shipment_booking_at: null }).eq("id", o.id);
  }
}

/** Retry just the label for a booked shipment. */
export async function retryLabel(orderId: string, actor: string) {
  const o = await getOrderById(orderId);
  const s = o?.shipments.filter((x) => ["shiprocket", "delhivery"].includes(x.provider) && x.tracking_number && x.status !== "cancelled").at(-1) as (NonNullable<typeof o>["shipments"][number] & { provider_ref?: string | null }) | undefined;
  if (!o || !s) throw new ShopError("No courier shipment on this order.", 404);
  const { data: row } = await db().from("shop_shipments").select("provider_ref").eq("id", s.id).maybeSingle();
  const url = s.provider === "shiprocket" ? await shiprocket.generateLabel(String(row?.provider_ref ?? "")) : await delhivery.labelUrl(s.tracking_number!);
  if (!url) throw new ShopError("The courier hasn't made the label yet. Try again in a minute.", 409);
  const path = await storeLabel(o.id, s.tracking_number!, await fetchLabel(url));
  must(await db().from("shop_shipments").update({ label_path: path }).eq("id", s.id), "save label");
  await addEvent(o.id, { note: "Courier label saved", actor, visible: false });
}
