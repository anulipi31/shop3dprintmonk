"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { SHOP_ROUTE } from "@/shop/config";
import { parseAwbSheet } from "@/shop/lib/bulk-orders";
import { IN_PRODUCTION, shipmentStatusWhenOrderShipped } from "@/shop/lib/order-status";
import { db, ShopError } from "../db";
import { getOrderByNumber, updateOrderStatus, upsertShipment } from "../orders";
import { adminAction } from "./action";

/**
 * Bulk order actions (Phase 6). Each order is handled on its own: one failure doesn't stop the
 * others, and the result lists what happened to every order.
 */

const ids = z.array(z.uuid()).min(1, "Select at least one order").max(100, "At most 100 orders at a time");
const refresh = () => {
  revalidatePath(`${SHOP_ROUTE}/admin/orders`);
  revalidatePath(`${SHOP_ROUTE}/admin/production`);
};
const summary = (ok: number, failed: string[], verb: string) =>
  `${ok} order${ok === 1 ? "" : "s"} ${verb}.${failed.length ? ` Not done: ${failed.slice(0, 8).join(" · ")}${failed.length > 8 ? ` (+${failed.length - 8} more)` : ""}` : ""}`;

const numbers = async (list: string[]) => {
  const { data } = await db().from("shop_orders").select("id, order_number").in("id", list);
  return new Map((data ?? []).map((o) => [o.id as string, o.order_number as string]));
};
const why = (e: unknown) => (e instanceof ShopError || e instanceof Error ? e.message : "failed");

export async function bulkReadyAction(input: string[]) {
  return adminAction("orders", "bulk.ready", async (admin) => {
    const list = ids.parse(input);
    const names = await numbers(list);
    let ok = 0;
    const failed: string[] = [];
    for (const id of list) {
      try {
        await updateOrderStatus(id, "ready_for_shipment", `admin:${admin.fullName}`, null);
        ok++;
      } catch (e) {
        failed.push(`${names.get(id) ?? id}: ${why(e)}`);
      }
    }
    refresh();
    return { message: summary(ok, failed, "marked ready for shipment"), details: { ok, failed: failed.length } };
  });
}

/** Paste or upload "order_number, courier, awb": saves each shipment and marks the order shipped (customer emailed). */
export async function bulkShipAction(sheet: string) {
  return adminAction("orders", "bulk.shipped", async (admin) => {
    const { rows, errors } = parseAwbSheet(z.string().max(200_000).parse(sheet));
    if (!rows.length) throw new ShopError(errors[0] ?? "No rows found. Use: order_number, courier, AWB", 422);
    let ok = 0;
    const failed = [...errors];
    for (const r of rows) {
      try {
        const o = await getOrderByNumber(r.orderNumber);
        if (!o) throw new ShopError("not found", 404);
        if (!IN_PRODUCTION.includes(o.status)) throw new ShopError(`is ${o.status.replace(/_/g, " ")}`, 409);
        const open = o.shipments.filter((s) => s.status !== "cancelled" && !s.tracking_number).at(-1);
        await upsertShipment(o.id, { id: open?.id ?? null, carrier: r.carrier, trackingNumber: r.awb, trackingUrl: null, status: shipmentStatusWhenOrderShipped("packed") }, `admin:${admin.fullName}`);
        await updateOrderStatus(o.id, "shipped", `admin:${admin.fullName}`, null);
        ok++;
      } catch (e) {
        failed.push(`${r.orderNumber}: ${why(e)}`);
      }
    }
    refresh();
    return { message: summary(ok, failed, "marked shipped"), details: { ok, failed: failed.length } };
  });
}

export async function bulkBookAction(input: string[], provider: string) {
  return adminAction("orders", "bulk.courier_booking", async (admin) => {
    const list = ids.parse(input).slice(0, 50);
    const p = z.enum(["shiprocket", "delhivery"]).parse(provider);
    const { bookShipment } = await import("../labels");
    const names = await numbers(list);
    let ok = 0;
    const failed: string[] = [];
    for (const id of list) {
      try {
        await bookShipment(id, p, `admin:${admin.fullName}`);
        ok++;
      } catch (e) {
        failed.push(`${names.get(id) ?? id}: ${why(e).replace(/^[A-Z]{2}-\d{6}-[A-Z0-9]{5}:?\s*/, "")}`);
      }
    }
    refresh();
    return { message: summary(ok, failed, `booked with ${p === "delhivery" ? "Delhivery" : "Shiprocket"}`), details: { ok, failed: failed.length } };
  });
}
