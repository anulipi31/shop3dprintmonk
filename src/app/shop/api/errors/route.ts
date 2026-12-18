import { z } from "zod";
import { captureError, monitoringEnabled } from "@/lib/monitoring-server";
import { body, json, route } from "@/shop/server/http";

const schema = z.object({
  name: z.string().max(100).default("Error"),
  message: z.string().max(2000),
  stack: z.string().max(8000).nullable().optional(),
  path: z.string().max(500).nullable().optional(),
  kind: z.enum(["error", "unhandledrejection", "boundary"]).default("error"),
});

/** Phase 8: browser errors from shop pages, forwarded to Sentry (scrubbed) when SENTRY_DSN is set. */
export const POST = route(
  async (req) => {
    if (!monitoringEnabled()) return json({ ok: true, sent: false });
    const e = schema.parse(await body(req, 16 * 1024));
    const err = Object.assign(new Error(e.message), { name: e.name, stack: e.stack ?? `${e.name}: ${e.message}` });
    await captureError(err, { source: "client", kind: e.kind, path: e.path ?? null });
    return json({ ok: true, sent: true });
  },
  { rate: ["client-errors", 20, 60_000] },
);
