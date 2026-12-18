"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { SHOP_ROUTE } from "@/shop/config";
import { payLinkCreateSchema } from "@/shop/lib/pay-link";
import { cancelPayLink, createPayLink, rotatePayLink } from "../pay-links";
import { adminAction } from "./action";

/** Pay links set a price, so they need the "quotes" permission (owner, manager). All audited. */
const refresh = () => revalidatePath(`${SHOP_ROUTE}/admin/pay-links`);
const uuid = z.uuid();

export async function createPayLinkAction(input: unknown) {
  return adminAction("quotes", "paylink.create", async (admin) => {
    const d = payLinkCreateSchema.parse(input);
    const r = await createPayLink(d, admin.id);
    refresh();
    return {
      message: r.emailed ? `Link created and emailed to ${r.link.email}.` : "Link created. Copy it now — it is shown only once.",
      data: { url: r.url, reference: r.link.reference },
      entity: "pay_link",
      entityId: r.link.id,
      details: { reference: r.link.reference, total: r.link.total, items: d.items.length, validDays: d.validDays, enquiry: d.enquiryReference },
    };
  });
}

export async function rotatePayLinkAction(id: string, sendEmail: boolean) {
  return adminAction("quotes", "paylink.rotate", async () => {
    const r = await rotatePayLink(uuid.parse(id), !!sendEmail);
    refresh();
    return { message: r.emailed ? "New link emailed. The old link no longer works." : "New link created. The old link no longer works.", data: { url: r.url, reference: r.link.reference }, entity: "pay_link", entityId: id };
  });
}

export async function cancelPayLinkAction(id: string) {
  return adminAction("quotes", "paylink.cancel", async () => {
    const ref = await cancelPayLink(uuid.parse(id));
    refresh();
    return { message: `Link ${ref} cancelled.`, entity: "pay_link", entityId: id };
  });
}
