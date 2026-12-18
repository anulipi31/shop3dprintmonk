import { assertAdmin } from "@/shop/server/auth/admin";
import { db } from "@/shop/server/db";
import { errorResponse } from "@/shop/server/http";
import { labelFile } from "@/shop/server/labels";

export const dynamic = "force-dynamic";

/** The courier label PDF saved when the shipment was booked (private storage, streamed to admins only). */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    await assertAdmin("orders");
    const id = (await ctx.params).id;
    if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("Not found", { status: 404 });
    const { data } = await db().from("shop_shipments").select("label_path, tracking_number").eq("order_id", id).not("label_path", "is", null).neq("status", "cancelled").order("created_at", { ascending: false }).limit(1).maybeSingle();
    const pdf = await labelFile(data?.label_path);
    if (!pdf) return new Response("No label yet", { status: 404 });
    return new Response(pdf as BodyInit, { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="label-${String(data?.tracking_number ?? "awb").replace(/[^A-Za-z0-9-]/g, "")}.pdf"`, "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } });
  } catch (e) {
    return errorResponse(e);
  }
}
