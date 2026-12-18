"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { SHOP_ROUTE } from "@/shop/config";
import { IN_PRODUCTION } from "@/shop/lib/order-status";
import { db, must, ShopError } from "../db";
import { notifyOrderUpdate } from "../order-updates";
import { addEvent, getOrderById } from "../orders";
import { readPhotos, removePhotos, storePhoto } from "../photos";
import { advanceReturn, type ReturnStep } from "../returns";
import { saveCampaign, setCampaignStatus, type CampaignInput } from "../reminders";
import { can } from "../auth/admin";
import { adminAction } from "./action";

const uuid = z.uuid();
const revalidateOrder = (orderId: string) => {
  revalidatePath(`${SHOP_ROUTE}/admin/orders/${orderId}`);
  revalidatePath(`${SHOP_ROUTE}/admin/orders`);
};

// ── Photo of the finished item (before dispatch) ───────────────────────────
export async function uploadPrintingPhotoAction(orderId: string, form: FormData) {
  return adminAction("orders", "order.printing_photo", async (admin) => {
    const id = uuid.parse(orderId);
    const o = await getOrderById(id);
    if (!o) throw new ShopError("Order not found.", 404);
    if (!IN_PRODUCTION.includes(o.status)) throw new ShopError("Add the photo before the order ships.", 409);
    const [photo] = await readPhotos(form, "photo", 1);
    if (!photo) throw new ShopError("Choose a photo.", 422);
    const path = await storePhoto(`shop-orders/${id}`, photo);
    must(await db().from("shop_orders").update({ printing_photo_path: path, printing_photo_at: new Date().toISOString() }).eq("id", id), "save photo");
    if (o.printing_photo_path && o.printing_photo_path !== path) await removePhotos([o.printing_photo_path]);
    await addEvent(id, { note: "Photo of your finished item added.", actor: `admin:${admin.fullName}` });
    if (form.get("notify") !== "0") await notifyOrderUpdate(id, "order_photo");
    revalidateOrder(id);
    return { message: form.get("notify") !== "0" ? "Photo saved and the customer was notified." : "Photo saved.", entity: "order", entityId: id };
  });
}

export async function removePrintingPhotoAction(orderId: string) {
  return adminAction("orders", "order.printing_photo_remove", async () => {
    const id = uuid.parse(orderId);
    const o = await getOrderById(id);
    if (!o?.printing_photo_path) throw new ShopError("There's no photo on this order.", 404);
    must(await db().from("shop_orders").update({ printing_photo_path: null, printing_photo_at: null }).eq("id", id), "remove photo");
    await removePhotos([o.printing_photo_path]);
    await addEvent(id, { note: "Photo of the finished item removed.", visible: false });
    revalidateOrder(id);
    return { message: "Photo removed.", entity: "order", entityId: id };
  });
}

// ── Returns and replacements ───────────────────────────────────────────────
export async function advanceReturnAction(input: ReturnStep) {
  return adminAction("orders", "return.update", async (admin) => {
    // Refunding money needs the refunds permission on top of orders.
    if (input.to === "refunded" && !can(admin.role, "refunds")) throw new ShopError("You don't have permission to refund.", 403);
    const r = await advanceReturn(input, admin);
    const { data } = await db().from("shop_returns").select("order_id").eq("id", input.returnId).maybeSingle();
    if (data) revalidateOrder(data.order_id as string);
    revalidatePath(`${SHOP_ROUTE}/admin/returns`);
    return { message: `Request marked ${r.status}.`, entity: "return", entityId: input.returnId, details: { to: r.status, amount: r.amount, restock: input.restock ?? false } };
  });
}

// ── Reminder campaigns ─────────────────────────────────────────────────────
export async function saveCampaignAction(input: CampaignInput) {
  return adminAction("discounts", "reminder.save", async () => {
    const id = await saveCampaign(input);
    revalidatePath(`${SHOP_ROUTE}/admin/reminders`);
    return { message: "Campaign saved.", entity: "reminder_campaign", entityId: id };
  });
}

export async function campaignStatusAction(id: string, status: "draft" | "scheduled" | "cancelled") {
  return adminAction("discounts", "reminder.status", async () => {
    const cid = uuid.parse(id);
    await setCampaignStatus(cid, z.enum(["draft", "scheduled", "cancelled"]).parse(status));
    revalidatePath(`${SHOP_ROUTE}/admin/reminders`);
    return { message: status === "scheduled" ? "Campaign scheduled. It goes out with the next cron runs once it's due." : status === "cancelled" ? "Campaign cancelled." : "Moved back to draft.", entity: "reminder_campaign", entityId: cid, details: { status } };
  });
}
