import { z } from "zod";
import { getProductsByIds } from "@/shop/server/catalog";
import { json, route } from "@/shop/server/http";

/** Product cards for "Recently viewed" (ids come from the customer's own device). */
export const GET = route(
  async (req) => {
    const raw = (new URL(req.url).searchParams.get("ids") ?? "").split(",").filter(Boolean).slice(0, 12);
    const ids = z.array(z.uuid()).max(12).safeParse(raw);
    if (!ids.success || !ids.data.length) return json({ items: [] });
    return json({ items: await getProductsByIds(ids.data) }, 200, { "Cache-Control": "private, max-age=60" });
  },
  { rate: ["cards", 120, 60_000] },
);
