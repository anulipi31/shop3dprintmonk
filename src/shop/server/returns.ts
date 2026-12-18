import "server-only";
import { z } from "zod";
import { generateReference } from "@/lib/reference";
import {
  OPEN_OR_DONE_RETURN, RETURN_REASON_VALUES, RETURN_STATUS_LABEL, RETURN_TRANSITIONS, returnEligibility, returnReasonLabel, suggestedRefund, validateReturnPick,
  type ReturnEligibility, type ReturnStatus,
} from "@/shop/lib/after-sales";
import { formatINR } from "@/shop/lib/money";
import { db, must, ShopError } from "./db";
import * as notify from "./notifications";
import { addEvent, getOrderById, refundOrder, type OrderRow } from "./orders";
import { photoUrls, readPhotos, storePhoto } from "./photos";
import { getSettings } from "./settings";

/**
 * Self-service returns and replacements (Phase 4). The customer asks from the order page within the
 * store's window; the team approves or rejects, then refunds, sends a replacement or restocks from
 * the admin order page. Each step is logged on the order and emailed to the customer.
 */

export type ReturnRow = {
  id: string; return_number: string; order_id: string; type: "return" | "replacement"; status: ReturnStatus; reason: string; details: string | null; admin_note: string | null;
  refund_amount: number | null; restocked_at: string | null; replacement_sent_at: string | null; created_at: string; updated_at: string;
  items: { order_item_id: string; quantity: number }[];
  photos: { id: string; storage_path: string }[];
};

export async function listReturns(orderId: string): Promise<ReturnRow[]> {
  const { data } = await db()
    .from("shop_returns")
    .select("*, items:shop_return_items (order_item_id, quantity), photos:shop_return_photos (id, storage_path)")
    .eq("order_id", orderId)
    .order("created_at", { ascending: false });
  return ((data ?? []) as ReturnRow[]).map((r) => ({ ...r, refund_amount: r.refund_amount == null ? null : Number(r.refund_amount) }));
}

/** Signed links (1 hour) for the photos on these returns. */
export async function returnPhotoUrls(returns: ReturnRow[]) {
  return photoUrls(returns.flatMap((r) => r.photos.map((p) => p.storage_path)));
}

const personalised = (i: OrderRow["items"][number]) => Boolean(i.custom_print_id) || Object.keys(i.customization ?? {}).length > 0;

/** What the customer may still return on this order (and until when). */
export async function returnContext(o: OrderRow, returns?: ReturnRow[]) {
  const settings = (await getSettings()).afterSales;
  const list = returns ?? (await listReturns(o.id));
  const taken = new Map<string, number>();
  for (const r of list) if (OPEN_OR_DONE_RETURN.includes(r.status)) for (const it of r.items) taken.set(it.order_item_id, (taken.get(it.order_item_id) ?? 0) + it.quantity);
  const eligibility: ReturnEligibility = returnEligibility({
    status: o.status,
    deliveredAt: o.delivered_at ?? null,
    windowDays: settings.returnWindowDays,
    items: o.items.map((i) => ({ id: i.id, quantity: i.quantity, alreadyRequested: taken.get(i.id) ?? 0, personalised: personalised(i) })),
  });
  return { enabled: settings.returnsEnabled, replacements: settings.replacementsEnabled, windowDays: settings.returnWindowDays, eligibility, returns: list };
}

const requestSchema = z.object({
  type: z.enum(["return", "replacement"]),
  reason: z.enum(RETURN_REASON_VALUES),
  details: z.string().trim().max(2000).optional().default(""),
  items: z.array(z.object({ orderItemId: z.uuid(), quantity: z.number().int().min(1).max(1000) })).min(1).max(100),
});

const SQL_ERRORS: Record<string, string> = {
  SHOP_RETURN_NOT_DELIVERED: "Returns open once the order has been delivered.",
  SHOP_RETURN_QUANTITY: "Some of those items already have a return request.",
  SHOP_RETURN_ITEMS: "Choose at least one item.",
};

/** Customer request (multipart form: type, reason, details, items JSON, up to 4 photos). */
export async function requestReturn(o: OrderRow, form: FormData) {
  const ctx = await returnContext(o);
  if (!ctx.enabled) throw new ShopError("Returns aren't available right now. Please contact us.", 403);
  let items: unknown;
  try { items = JSON.parse(String(form.get("items") ?? "[]")); } catch { throw new ShopError("Choose at least one item.", 422, "items"); }
  const input = requestSchema.parse({ type: form.get("type"), reason: form.get("reason"), details: form.get("details") ?? "", items });
  if (input.type === "replacement" && !ctx.replacements) throw new ShopError("Replacements aren't available — please ask for a return instead.", 422, "type");
  if (!ctx.eligibility.ok) throw new ShopError(ctx.eligibility.reason, 409);
  const problem = validateReturnPick(ctx.eligibility, input.items, input.reason);
  if (problem) throw new ShopError(problem, 422, "items");
  const photos = await readPhotos(form, "photos", 4);

  let placed: { id: string; return_number: string } | null = null;
  for (let attempt = 0; attempt < 4 && !placed; attempt++) {
    const { data, error } = await db().rpc("shop_request_return", {
      p_order_id: o.id,
      p_return: { return_number: generateReference("RT"), type: input.type, reason: input.reason, details: input.details },
      p_items: input.items.map((i) => ({ order_item_id: i.orderItemId, quantity: i.quantity })),
    });
    if (error) {
      if (error.code === "23505") continue;
      const code = (error.message ?? "").split(":")[0];
      if (SQL_ERRORS[code]) throw new ShopError(SQL_ERRORS[code], 409);
      console.error("[shop] return request failed:", error.message);
      throw new ShopError("We couldn't save your request. Please try again.", 500);
    }
    placed = data as { id: string; return_number: string };
  }
  if (!placed) throw new ShopError("We couldn't save your request. Please try again.", 500);

  const stored: string[] = [];
  try {
    for (const p of photos) stored.push(await storePhoto(`shop-returns/${placed.id}`, p));
    if (stored.length) must(await db().from("shop_return_photos").insert(stored.map((storage_path) => ({ return_id: placed!.id, storage_path }))), "save return photos");
  } catch (e) {
    console.error("[shop] return photos failed:", e);
    await addEvent(o.id, { note: `Return ${placed.return_number}: some photos couldn't be saved.`, visible: false });
  }
  const what = input.type === "replacement" ? "Replacement" : "Return";
  await addEvent(o.id, { note: `${what} requested (${placed.return_number}): ${returnReasonLabel(input.reason)}.`, actor: "customer" });
  await notify.sendReturnUpdate(returnEmail(o, { return_number: placed.return_number, type: input.type }), "requested");
  await notifyTeam(o, placed.return_number, input.type, input.reason);
  return placed;
}

function returnEmail(o: OrderRow, r: { return_number: string; type: "return" | "replacement" }): notify.ReturnEmail {
  return { email: o.email, customerName: o.customer_name, orderNumber: o.order_number, returnNumber: r.return_number, type: r.type, link: notify.orderLink(o) };
}

async function notifyTeam(o: OrderRow, number: string, type: string, reason: string) {
  await notify.sendAdminReturnRequested({ orderNumber: o.order_number, returnNumber: number, type, reason: returnReasonLabel(reason), customer: o.customer_name, orderId: o.id }).catch((e: unknown) => console.error("[shop] admin return email failed:", e));
}

// ── Admin steps ────────────────────────────────────────────────────────────
export const returnStepSchema = z.object({
  returnId: z.uuid(),
  to: z.enum(["approved", "rejected", "received", "refunded", "replaced", "closed"]),
  note: z.string().trim().max(1000).optional().default(""),
  refundAmount: z.number().min(0).max(10_000_000).optional(),
  restock: z.boolean().optional().default(false),
});
export type ReturnStep = z.input<typeof returnStepSchema>;

export async function advanceReturn(input: ReturnStep, admin: { id: string; fullName: string }) {
  const s = returnStepSchema.parse(input);
  const { data: row } = await db().from("shop_returns").select("*, items:shop_return_items (order_item_id, quantity)").eq("id", s.returnId).maybeSingle();
  if (!row) throw new ShopError("Return not found.", 404);
  const r = row as ReturnRow;
  if (!RETURN_TRANSITIONS[r.status].includes(s.to)) throw new ShopError(`A ${RETURN_STATUS_LABEL[r.status].toLowerCase()} request can't be marked ${RETURN_STATUS_LABEL[s.to].toLowerCase()}.`, 409);
  if (s.to === "rejected" && !s.note) throw new ShopError("Add a short reason for the customer.", 422, "note");
  if (s.to === "replaced" && r.type !== "replacement") throw new ShopError("This is a return, not a replacement.", 409);
  const o = await getOrderById(r.order_id);
  if (!o) throw new ShopError("Order not found.", 404);
  const actor = `admin:${admin.fullName}`;

  // Money first: if the refund fails nothing else changes.
  let amount: number | null = null;
  if (s.to === "refunded") {
    amount = s.refundAmount ?? suggestedRefund(o.items, r.items.map((i) => ({ orderItemId: i.order_item_id, quantity: i.quantity })));
    if (!(amount > 0)) throw new ShopError("Enter the refund amount.", 422, "refundAmount");
    await refundOrder(o.id, { amount, reason: `Return ${r.return_number}`, actor, adminId: admin.id, silent: true });
  }
  // Conditional on the status we read, so a double click can't apply a step twice.
  const patch: Record<string, unknown> = { status: s.to, ...(s.note ? { admin_note: s.note } : {}) };
  if (amount != null) patch.refund_amount = amount;
  if (s.to === "approved" || s.to === "rejected") patch.decided_at = new Date().toISOString();
  if (s.to === "closed") patch.closed_at = new Date().toISOString();
  const upd = must(await db().from("shop_returns").update(patch).eq("id", r.id).eq("status", r.status).select("id"), "update return");
  if (!upd?.length) throw new ShopError("This request was just updated by someone else. Refresh the page.", 409);

  if (s.restock && ["received", "refunded", "closed"].includes(s.to))
    must(await db().rpc("shop_return_stock", { p_return_id: r.id, p_action: "restock", p_admin_id: admin.id }), "restock");
  if (s.to === "replaced") must(await db().rpc("shop_return_stock", { p_return_id: r.id, p_action: "replace", p_admin_id: admin.id }), "replacement stock");

  const label = RETURN_STATUS_LABEL[s.to];
  await addEvent(o.id, { note: `${r.type === "replacement" ? "Replacement" : "Return"} ${r.return_number}: ${label.toLowerCase()}${amount != null ? ` (${formatINR(amount)})` : ""}${s.note ? ` — ${s.note}` : ""}.`, actor });
  await notify.sendReturnUpdate(returnEmail(o, r), s.to, { note: s.note || null, amount: amount != null ? formatINR(amount) : null });
  return { status: s.to, amount };
}
