"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { SHOP_ROUTE } from "@/shop/config";
import { deleteFaq, faqSchema, saveFaq } from "../faqs";
import { adminAction, revalidateStore } from "./action";

/** Phase 7: product and category FAQs (Products permission). */

export async function saveFaqAction(input: z.input<typeof faqSchema>) {
  return adminAction("products", "faq.save", async () => {
    const id = await saveFaq(input);
    revalidatePath(`${SHOP_ROUTE}/admin/faqs`);
    revalidateStore();
    return { message: "Question saved.", entity: "faq", entityId: id };
  });
}

export async function deleteFaqAction(id: string) {
  return adminAction("products", "faq.delete", async () => {
    const fid = z.uuid().parse(id);
    await deleteFaq(fid);
    revalidatePath(`${SHOP_ROUTE}/admin/faqs`);
    revalidateStore();
    return { message: "Question deleted.", entity: "faq", entityId: fid };
  });
}
