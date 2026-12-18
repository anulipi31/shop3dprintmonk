import type { Instrumentation } from "next";

/**
 * Logs every uncaught server error (page renders, route handlers and server actions) with the
 * route and request path, so they always show up as errors in the hosting function logs.
 */
export const onRequestError: Instrumentation.onRequestError = (err, request, context) => {
  const e = err as Error & { digest?: string };
  console.error(
    `[server error] ${context.routeType} ${context.routePath} (${request.method} ${request.path})${context.renderSource ? ` [${context.renderSource}]` : ""}${e.digest ? ` digest=${e.digest}` : ""}:`,
    e,
  );
  // Phase 8: also to Sentry when SENTRY_DSN is set (personal data stripped; Node runtime only).
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.SENTRY_DSN) {
    void import("./lib/monitoring-server").then(({ captureError }) =>
      captureError(err, { kind: context.routeType, route: context.routePath, path: request.path, method: request.method, extra: { digest: e.digest ?? null, renderSource: context.renderSource ?? null } }),
    ).catch(() => {});
  }
};
