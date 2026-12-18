import { requestBulkQuote } from "@/shop/server/bulk-quote";
import { body, json, route } from "@/shop/server/http";

export const dynamic = "force-dynamic";

/** "Request bulk quote" on product pages → an enquiry (type bulk) for the team. */
export const POST = route(
  async (req, { ip }) => json(await requestBulkQuote(await body(req, 8 * 1024), ip, req.headers.get("user-agent")), 201),
  { rate: ["bulk-quote", 5, 10 * 60_000] },
);
