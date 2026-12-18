import "server-only";
import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { readJson } from "@/lib/http";
import { clientIp, clientKey } from "@/lib/rate-limit";
import { fieldErrors } from "@/shop/lib/validation";
import { ShopError } from "./db";
import { shopRateLimit } from "./limits";
import { sameOrigin } from "./origin";

export { sameOrigin };

export function json(data: unknown, status = 200, headers?: HeadersInit) {
  return NextResponse.json(data, { status, headers: { "Cache-Control": "no-store", ...headers } });
}

type Handler = (request: Request, ctx: { ip: string }) => Promise<Response>;

/**
 * Wraps a route: CSRF same-origin check on every non-GET request (see ./origin.ts),
 * optional durable rate limit (./limits.ts), uniform error responses.
 */
export function route(handler: Handler, opts: { rate?: [string, number, number]; csrf?: boolean } = {}) {
  return async (request: Request) => {
    try {
      if (opts.csrf !== false && request.method !== "GET" && !sameOrigin(request)) return json({ error: "Invalid origin" }, 403);
      const ip = clientIp(request.headers);
      if (opts.rate) {
        const [name, limit, windowMs] = opts.rate;
        const rl = await shopRateLimit(name, clientKey(request.headers), limit, windowMs);
        if (!rl.ok) return json({ error: "Too many requests. Please wait a moment and try again." }, 429, { "Retry-After": String(rl.retryAfterSec) });
      }
      return await handler(request, { ip });
    } catch (err) {
      return errorResponse(err);
    }
  };
}

export function errorResponse(err: unknown) {
  if (err instanceof ShopError) return json({ error: err.message, code: err.code, fields: err.fields }, err.status);
  if (err instanceof ZodError) return json({ error: "Please check the highlighted fields.", fields: fieldErrors(err) }, 422);
  console.error("[shop] unhandled error:", err);
  void import("@/lib/monitoring-server").then(({ captureError }) => captureError(err, { kind: "api" })).catch(() => {});
  return json({ error: "Something went wrong. Please try again." }, 500);
}

export async function body(request: Request, maxBytes = 32 * 1024): Promise<unknown> {
  try {
    return await readJson(request, maxBytes);
  } catch {
    throw new ShopError("Invalid request", 400);
  }
}
