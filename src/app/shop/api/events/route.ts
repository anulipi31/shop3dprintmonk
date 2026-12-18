import { z } from "zod";
import { cleanSearch, EVENT_NAMES, SESSION_RE } from "@/shop/lib/events";
import { db } from "@/shop/server/db";
import { body, json, route } from "@/shop/server/http";
import { getSettings } from "@/shop/server/settings";

const schema = z.object({
  name: z.enum(EVENT_NAMES),
  sid: z.string().regex(SESSION_RE),
  productId: z.uuid().optional(),
  q: z.string().max(200).optional(),
  results: z.number().int().min(0).max(100000).optional(),
});

/**
 * First-party analytics (Phase 6). The browser sends events only after the visitor accepts
 * analytics cookies; nothing personal is stored. Quietly ignored when switched off.
 */
export const POST = route(
  async (req) => {
    if (!(await getSettings()).production.analyticsEnabled) return json({ ok: true, stored: false });
    const e = schema.parse(await body(req));
    const query = e.name === "search" ? cleanSearch(e.q) : null;
    if (e.name === "search" && !query) return json({ ok: true, stored: false });
    await db().from("shop_events").insert({ name: e.name, session_id: e.sid, product_id: e.productId ?? null, query, results: e.name === "search" ? e.results ?? null : null });
    return json({ ok: true, stored: true });
  },
  { rate: ["events", 120, 60_000] },
);
