import "server-only";
import { randomUUID } from "node:crypto";
import { buildEvent, envelope, parseDsn, sentryAuthHeader, type ErrorInfo } from "./monitoring";

/**
 * Sends an error to Sentry when SENTRY_DSN is set (no-op otherwise). Fire-and-forget with a short
 * timeout and at most 30 events a minute per server instance, so a failing page can't flood
 * Sentry or slow the request. The existing console.error logging stays as it is.
 */
let windowStart = 0;
let sentInWindow = 0;

export function monitoringEnabled() {
  return parseDsn(process.env.SENTRY_DSN) !== null;
}

export function captureError(err: unknown, ctx: Omit<ErrorInfo, "name" | "message" | "stack" | "source"> & { source?: ErrorInfo["source"] } = {}): Promise<void> {
  const dsn = parseDsn(process.env.SENTRY_DSN);
  if (!dsn) return Promise.resolve();
  const now = Date.now();
  if (now - windowStart > 60_000) { windowStart = now; sentInWindow = 0; }
  if (++sentInWindow > 30) return Promise.resolve();
  const e = err instanceof Error ? err : new Error(typeof err === "string" ? err : "Non-error thrown");
  const event = buildEvent({
    name: e.name, message: e.message, stack: e.stack ?? null, source: ctx.source ?? "server", kind: ctx.kind, route: ctx.route, path: ctx.path, method: ctx.method,
    environment: process.env.SENTRY_ENVIRONMENT || (process.env.NODE_ENV === "production" ? "production" : "development"), release: process.env.SENTRY_RELEASE || null, extra: ctx.extra,
  }, randomUUID().replace(/-/g, ""));
  return fetch(dsn.envelopeUrl, {
    method: "POST",
    headers: { "Content-Type": "application/x-sentry-envelope", "X-Sentry-Auth": sentryAuthHeader(dsn) },
    body: envelope(dsn, event),
    signal: AbortSignal.timeout(3000),
  }).then(() => undefined, () => undefined);
}
