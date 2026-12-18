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
};
