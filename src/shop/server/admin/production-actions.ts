"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { SHOP_ROUTE } from "@/shop/config";
import { PRIORITIES, STAGES } from "@/shop/lib/production";
import { adjustSpool, printerSchema, saveSpool, saveVariantUsage, savePrinter, spoolSchema, usageSchema } from "../filament";
import { assignItem, moveToStage, setCardDetails } from "../production";
import { adminAction } from "./action";

/** Phase 6: production board, printers, spools and material usage. */

const uuid = z.uuid();
const refreshBoard = () => revalidatePath(`${SHOP_ROUTE}/admin/production`);
const refreshFilament = () => revalidatePath(`${SHOP_ROUTE}/admin/filament`);
const actor = (a: { fullName: string }) => `admin:${a.fullName}`;

export async function moveStageAction(orderId: string, stage: string) {
  return adminAction("production", "production.move", async (admin) => {
    const id = uuid.parse(orderId);
    const s = z.enum(STAGES).parse(stage);
    const r = await moveToStage(id, s, actor(admin));
    refreshBoard();
    revalidatePath(`${SHOP_ROUTE}/admin/orders/${id}`);
    return { message: r.changed ? "Moved." : "Already there.", entity: "order", entityId: id, details: { stage: s } };
  });
}

export async function cardDetailsAction(orderId: string, input: { priority?: string; dueOn?: string | null }) {
  return adminAction("production", "production.card", async (admin) => {
    const id = uuid.parse(orderId);
    const d = z.object({ priority: z.enum(PRIORITIES).optional(), dueOn: z.union([z.literal(""), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]).nullable().optional() }).parse(input);
    await setCardDetails(id, d, actor(admin));
    refreshBoard();
    return { message: "Saved.", entity: "order", entityId: id, details: d };
  });
}

export async function assignItemAction(itemId: string, input: { printerId?: string | null; spoolId?: string | null }) {
  return adminAction("production", "production.assign", async (admin) => {
    const id = uuid.parse(itemId);
    const a = z.object({ printerId: uuid.nullable().optional(), spoolId: uuid.nullable().optional() }).parse(input);
    await assignItem(id, a, actor(admin));
    refreshBoard();
    return { message: "Assigned.", entity: "order_item", entityId: id, details: a };
  });
}

export async function savePrinterAction(input: z.input<typeof printerSchema>) {
  return adminAction("filament", "printer.save", async () => {
    const id = await savePrinter(input);
    refreshFilament();
    refreshBoard();
    return { message: "Printer saved.", entity: "printer", entityId: id };
  });
}

export async function saveSpoolAction(input: z.input<typeof spoolSchema>) {
  return adminAction("filament", "spool.save", async (admin) => {
    const id = await saveSpool(input, actor(admin));
    refreshFilament();
    return { message: "Spool saved.", entity: "spool", entityId: id };
  });
}

export async function adjustSpoolAction(spoolId: string, input: { delta: number; reason: string }) {
  return adminAction("filament", "spool.adjust", async (admin) => {
    const id = uuid.parse(spoolId);
    const a = z.object({ delta: z.coerce.number().refine((n) => n !== 0 && Math.abs(n) <= 100000, "Enter grams to add (+) or remove (−)"), reason: z.string().trim().min(2, "Say why").max(200) }).parse(input);
    const left = await adjustSpool(id, a.delta, a.reason, actor(admin));
    refreshFilament();
    return { message: `Done. ${left} g left.`, entity: "spool", entityId: id, details: a };
  });
}

export async function saveUsageAction(input: z.input<typeof usageSchema>) {
  return adminAction("filament", "filament.usage", async () => {
    const n = await saveVariantUsage(input);
    refreshFilament();
    return { message: `Saved ${n} variant${n === 1 ? "" : "s"}.`, entity: "variants", details: { count: n } };
  });
}
