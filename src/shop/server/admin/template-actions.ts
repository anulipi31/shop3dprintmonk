"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { SHOP_ROUTE } from "@/shop/config";
import { resetTemplate, saveTemplate, templateInput } from "../templates";
import { adminAction } from "./action";

/** Phase 6: custom wording for customer emails and WhatsApp / SMS messages. */

export async function saveTemplateAction(input: z.input<typeof templateInput>) {
  return adminAction("templates", "template.save", async (admin) => {
    await saveTemplate(input, `admin:${admin.fullName}`);
    revalidatePath(`${SHOP_ROUTE}/admin/messages`);
    return { message: "Saved. New messages use this wording.", entity: "template", entityId: `${input.key}:${input.channel}` };
  });
}

export async function resetTemplateAction(key: string, channel: string) {
  return adminAction("templates", "template.reset", async () => {
    const k = z.string().regex(/^[a-z][a-z0-9_]{1,60}$/).parse(key);
    const c = z.enum(["email", "whatsapp", "sms"]).parse(channel);
    await resetTemplate(k, c);
    revalidatePath(`${SHOP_ROUTE}/admin/messages`);
    return { message: "Back to the built-in wording.", entity: "template", entityId: `${k}:${c}` };
  });
}
