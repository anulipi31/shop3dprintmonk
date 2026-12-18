import "server-only";
import { addWorkingDays, todayInIndia } from "@/shop/lib/delivery";
import type { OrderStatus } from "@/shop/lib/order-status";
import {
  BOARD_STATUSES, boardSort, colourOf, dueDate, matchesDue, personalisationLines, PRIORITIES, stageOf, STAGE_LABEL, statusForStage,
  type DueFilter, type Priority, type Stage,
} from "@/shop/lib/production";
import { db, must, ShopError } from "./db";
import { addEvent, updateOrderStatus } from "./orders";
import { getSettings } from "./settings";

/**
 * Production queue (Phase 6). Reads only what the print farm needs: no prices, and of the
 * customer only the name and city (the production role must not see contact details).
 */

export type BoardItem = {
  id: string; name: string; variant: string | null; sku: string | null; quantity: number; colour: string | null; material: string | null;
  grams: number | null; personalisation: string[]; printerId: string | null; spoolId: string | null; deducted: number | null;
  customPrint: { fileName: string; colour: string | null; material: string | null } | null;
};
export type BoardCard = {
  id: string; orderNumber: string; status: OrderStatus; stage: Stage; priority: Priority; dueOn: string; dueOverride: boolean; overdue: boolean;
  customerName: string; city: string; createdAt: string; codUnconfirmed: boolean; giftWrap: boolean; giftMessage: string | null; hidePrices: boolean; notes: string | null;
  items: BoardItem[];
};
export type BoardFilters = { printer?: string; material?: string; due?: DueFilter };

const SELECT = `id, order_number, status, created_at, customer_name, shipping_address, production_stage, production_priority, production_due_on,
  payment_method, cod_confirm_status, gift_message, gift_wrap, hide_prices, notes,
  items:shop_order_items (id, product_name, variant_title, sku, quantity, customization, custom_print_id, printer_id, spool_id, filament_deducted_g,
    variant:shop_variants (options, filament_material, filament_colour, filament_grams),
    print:shop_custom_prints (file_name, colour, material_name))`;

type Raw = {
  id: string; order_number: string; status: OrderStatus; created_at: string; customer_name: string; shipping_address: { city?: string } | null;
  production_stage: string | null; production_priority: Priority | null; production_due_on: string | null; payment_method: string; cod_confirm_status: string | null;
  gift_message: string | null; gift_wrap: boolean; hide_prices: boolean; notes: string | null;
  items: {
    id: string; product_name: string; variant_title: string | null; sku: string | null; quantity: number; customization: Record<string, unknown> | null; custom_print_id: string | null;
    printer_id: string | null; spool_id: string | null; filament_deducted_g: number | null;
    variant: { options: Record<string, unknown> | null; filament_material: string | null; filament_colour: string | null; filament_grams: number | null } | null;
    print: { file_name: string; colour: string | null; material_name: string | null } | null;
  }[];
};

function toCard(o: Raw, processingDays: number, today: string): BoardCard {
  const dueOn = dueDate(o.created_at, processingDays, o.production_due_on, addWorkingDays, todayInIndia);
  return {
    id: o.id, orderNumber: o.order_number, status: o.status, stage: stageOf(o.status, o.production_stage),
    priority: PRIORITIES.includes(o.production_priority as Priority) ? (o.production_priority as Priority) : "normal",
    dueOn, dueOverride: !!o.production_due_on, overdue: dueOn < today,
    customerName: o.customer_name, city: o.shipping_address?.city ?? "", createdAt: o.created_at,
    codUnconfirmed: o.cod_confirm_status === "pending", giftWrap: !!o.gift_wrap, giftMessage: o.gift_message, hidePrices: !!o.hide_prices, notes: o.notes,
    items: (o.items ?? []).map((i) => ({
      id: i.id, name: i.product_name, variant: i.variant_title, sku: i.sku, quantity: i.quantity,
      colour: i.print?.colour ?? colourOf(i.variant?.options, i.variant?.filament_colour),
      material: i.print?.material_name ?? i.variant?.filament_material ?? null,
      grams: i.variant?.filament_grams != null ? Number(i.variant.filament_grams) * i.quantity : null,
      personalisation: personalisationLines(i.customization),
      printerId: i.printer_id, spoolId: i.spool_id, deducted: i.filament_deducted_g != null ? Number(i.filament_deducted_g) : null,
      customPrint: i.custom_print_id && i.print ? { fileName: i.print.file_name, colour: i.print.colour, material: i.print.material_name } : null,
    })),
  };
}

export async function getBoard(f: BoardFilters = {}) {
  const settings = await getSettings();
  const { data } = await db().from("shop_orders").select(SELECT).in("status", BOARD_STATUSES).order("created_at").limit(500);
  const today = todayInIndia();
  let cards = ((data ?? []) as unknown as Raw[]).map((o) => toCard(o, settings.shipping.processingDays, today));
  if (f.printer) cards = cards.filter((c) => c.items.some((i) => (f.printer === "none" ? !i.printerId : i.printerId === f.printer)));
  if (f.material) cards = cards.filter((c) => c.items.some((i) => (i.material ?? "").toLowerCase() === f.material!.toLowerCase()));
  if (f.due) cards = cards.filter((c) => matchesDue(c.dueOn, today, f.due!));
  return cards.sort(boardSort);
}

export async function getBoardCards(ids: string[]) {
  if (!ids.length) return [];
  const settings = await getSettings();
  const { data } = await db().from("shop_orders").select(SELECT).in("id", ids.slice(0, 100));
  const today = todayInIndia();
  const byId = new Map(((data ?? []) as unknown as Raw[]).map((o) => [o.id, toCard(o, settings.shipping.processingDays, today)]));
  return ids.map((id) => byId.get(id)).filter((c): c is BoardCard => !!c);
}

export async function boardOptions() {
  const [{ data: printers }, { data: spools }] = await Promise.all([
    db().from("shop_printers").select("id, name, model, is_active").order("sort_order").order("name"),
    db().from("shop_filament_spools").select("id, material, colour, brand, weight_left_g, low_threshold_g, is_active").eq("is_active", true).order("material").order("colour"),
  ]);
  return {
    printers: (printers ?? []) as { id: string; name: string; model: string | null; is_active: boolean }[],
    spools: ((spools ?? []) as { id: string; material: string; colour: string; brand: string | null; weight_left_g: number; low_threshold_g: number }[]).map((s) => ({ ...s, weight_left_g: Number(s.weight_left_g), low_threshold_g: Number(s.low_threshold_g) })),
  };
}

/**
 * Moves an order to a stage. The order status follows (with the usual customer updates, e.g.
 * "Printing"), then the stage is saved and logged on the order history (team only).
 */
export async function moveToStage(orderId: string, stage: Stage, actor: string) {
  const { data: o } = await db().from("shop_orders").select("id, status, production_stage, cod_confirm_status").eq("id", orderId).maybeSingle();
  if (!o) throw new ShopError("Order not found.", 404);
  if (!BOARD_STATUSES.includes(o.status as OrderStatus)) throw new ShopError("This order isn't in production any more.", 409);
  const current = stageOf(o.status as OrderStatus, o.production_stage);
  if (current === stage && o.production_stage === stage) return { changed: false };
  if (stage !== "to_print" && o.cod_confirm_status === "pending") throw new ShopError("The customer hasn't confirmed this cash-on-delivery order yet.", 409);
  const target = statusForStage(stage);
  if (target !== o.status) await updateOrderStatus(orderId, target, actor, null);
  must(await db().from("shop_orders").update({ production_stage: stage, production_stage_at: new Date().toISOString() }).eq("id", orderId), "save stage");
  await addEvent(orderId, { note: `Production: ${STAGE_LABEL[current]} → ${STAGE_LABEL[stage]}`, actor, visible: false });
  return { changed: true };
}

export async function setCardDetails(orderId: string, d: { priority?: Priority; dueOn?: string | null }, actor: string) {
  const patch: Record<string, unknown> = {};
  if (d.priority) patch.production_priority = d.priority;
  if (d.dueOn !== undefined) patch.production_due_on = d.dueOn || null;
  if (!Object.keys(patch).length) return;
  const rows = must(await db().from("shop_orders").update(patch).eq("id", orderId).in("status", BOARD_STATUSES).select("id"), "save card");
  if (!rows?.length) throw new ShopError("This order isn't in production any more.", 409);
  const what = [d.priority ? `priority ${d.priority}` : null, d.dueOn !== undefined ? `due ${d.dueOn || "default"}` : null].filter(Boolean).join(", ");
  await addEvent(orderId, { note: `Production: ${what}`, actor, visible: false });
}

export async function assignItem(itemId: string, a: { printerId?: string | null; spoolId?: string | null }, actor: string) {
  const { data: it } = await db().from("shop_order_items").select("id, order_id, product_name, filament_deducted_g, order:shop_orders (status)").eq("id", itemId).maybeSingle();
  const row = it as unknown as { id: string; order_id: string; product_name: string; filament_deducted_g: number | null; order: { status: OrderStatus } | null } | null;
  if (!row || !row.order || !BOARD_STATUSES.includes(row.order.status)) throw new ShopError("This item isn't in production.", 409);
  const patch: Record<string, unknown> = {};
  if (a.printerId !== undefined) patch.printer_id = a.printerId;
  if (a.spoolId !== undefined) {
    if (row.filament_deducted_g != null) throw new ShopError("Filament was already taken off a spool for this item; adjust the spool on the Filament page instead.", 409);
    patch.spool_id = a.spoolId;
  }
  must(await db().from("shop_order_items").update(patch).eq("id", itemId), "assign");
  await addEvent(row.order_id, { note: `Production: ${row.product_name} assigned${a.printerId !== undefined ? " (printer)" : ""}${a.spoolId !== undefined ? " (spool)" : ""}`, actor, visible: false });
}

/** Called when an order starts printing: takes filament off the assigned spools (setting) and alerts on low spools. */
export async function deductFilamentForOrder(orderId: string, actor: string) {
  const settings = await getSettings();
  if (!settings.production.deductFilament) return { grams: 0 };
  const { data, error } = await db().rpc("shop_filament_deduct", { p_order_id: orderId, p_actor: actor });
  if (error) throw new Error(error.message);
  const r = data as { grams: number; low: { material: string; colour: string; left: number }[] };
  if (Number(r.grams) > 0) await addEvent(orderId, { note: `Filament used: ${Number(r.grams)} g`, actor: "system", visible: false });
  if (r.low?.length && settings.production.lowFilamentAlerts) {
    const { sendAdminLowFilament } = await import("./notifications");
    await sendAdminLowFilament(r.low).catch((e) => console.error("[shop] low filament email failed:", e));
  }
  return { grams: Number(r.grams) };
}

/** Signed, short-lived (1 hour) link to a custom print's 3D file, for the job sheet. */
export async function customPrintFileLinks(orderId: string) {
  const { data } = await db().from("shop_order_items").select("id, print:shop_custom_prints (storage_path, file_name)").eq("order_id", orderId).not("custom_print_id", "is", null);
  const { customPrintDownloadUrl } = await import("./custom-print");
  const out: Record<string, string> = {};
  for (const r of (data ?? []) as unknown as { id: string; print: { storage_path: string; file_name: string } | null }[]) {
    const url = r.print?.storage_path ? await customPrintDownloadUrl(r.print.storage_path, r.print.file_name) : null;
    if (url) out[r.id] = url;
  }
  return out;
}
