import { getCustomer } from "@/shop/server/auth/customer";
import { ShopError } from "@/shop/server/db";
import { json, route } from "@/shop/server/http";
import { getOrderForViewer } from "@/shop/server/orders";
import { requestReturn } from "@/shop/server/returns";

export const dynamic = "force-dynamic";

/** Hosting caps request bodies at ~6 MB; the browser shrinks photos before sending. */
const MAX_BODY = 5_500_000;

/**
 * Customer return / replacement request (multipart form). Allowed for the signed-in owner of the
 * order or anyone holding the order's secret link (guest orders). Window, quantities and the
 * personalised-item rule are checked on the server (and quantities again under a lock in SQL).
 */
export const POST = route(
  async (req) => {
    const size = Number(req.headers.get("content-length") ?? 0);
    if (!size || size > MAX_BODY) throw new ShopError("The photos are too large. Please use smaller photos (up to 4).", 413, "photos");
    let form: FormData;
    try { form = await req.formData(); } catch { throw new ShopError("Invalid request", 400); }
    const customer = await getCustomer();
    const order = await getOrderForViewer(String(form.get("orderNumber") ?? ""), String(form.get("key") ?? "") || null, customer?.id ?? null);
    if (!order) throw new ShopError("Order not found.", 404);
    const r = await requestReturn(order, form);
    return json({ returnNumber: r.return_number }, 201);
  },
  { rate: ["returns", 8, 60 * 60_000] },
);
