/**
 * Error monitoring helpers (Phase 8) — pure, no I/O. Events are sent to Sentry's envelope
 * endpoint (https://develop.sentry.dev/sdk/envelopes/) without the Sentry SDK. Personal data is
 * stripped before anything leaves the server: no cookies, headers, request bodies, query strings
 * or user/IP fields are ever sent, and emails, phone numbers and secrets in text are masked.
 */

export type Dsn = { publicKey: string; host: string; projectId: string; envelopeUrl: string; dsn: string };

/** https://<key>@<host>/<projectId> → its parts (null when malformed or not https). */
export function parseDsn(raw: string | null | undefined): Dsn | null {
  const v = (raw ?? "").trim();
  if (!v) return null;
  try {
    const u = new URL(v);
    const projectId = u.pathname.replace(/^\/+|\/+$/g, "").split("/").pop() ?? "";
    if (u.protocol !== "https:" || !u.username || !/^\d+$/.test(projectId)) return null;
    const prefix = u.pathname.replace(/\/?\d+\/?$/, "");
    return { publicKey: u.username, host: u.host, projectId, envelopeUrl: `https://${u.host}${prefix}/api/${projectId}/envelope/`, dsn: v };
  } catch {
    return null;
  }
}

const SECRET_PARAM = /([?&;](?:key|token|access_key|accesskey|code|sig|signature|secret|password|otp|session|sid|razorpay_[a-z_]+)=)[^&#\s"']+/gi;

/** Masks emails, phone numbers, long digit runs, bearer tokens and secret-looking URL parameters. */
export function scrub(text: string | null | undefined, max = 2000): string {
  return String(text ?? "")
    .replace(SECRET_PARAM, "$1[redacted]")
    .replace(/\b(Bearer|Basic|Token)\s+[A-Za-z0-9._~+/=-]{8,}/gi, "$1 [redacted]")
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email]")
    .replace(/(?:\+?91[\s-]?)?\b[6-9]\d{4}[\s-]?\d{5}\b/g, "[phone]")
    .replace(/\b\d{11,}\b/g, "[number]")
    .slice(0, max);
}

/** Only the path of a URL (query strings and fragments can carry keys and personal data). */
export function scrubUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw, "https://x.invalid");
    // Secret order links (/order/<number>?key=…) and tokens in paths stay out too.
    return scrub(u.pathname.replace(/\/(confirm|review|cart\/restore|cart\/unsubscribe|reminders\/unsubscribe|r)\/[^/]+/g, "/$1/[token]"), 300);
  } catch {
    return null;
  }
}

export type ErrorInfo = {
  name: string; message: string; stack?: string | null;
  source: "server" | "client"; kind?: string | null; route?: string | null; path?: string | null; method?: string | null;
  environment?: string | null; release?: string | null; extra?: Record<string, string | number | boolean | null>;
};

/** A Sentry event built only from the fields above (all scrubbed). */
export function buildEvent(e: ErrorInfo, eventId: string, now = new Date()) {
  const frames = (e.stack ?? "")
    .split("\n")
    .slice(1, 30)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const m = l.match(/(?:at\s+)?(?:(.*?)\s+\()?(.*?):(\d+):(\d+)\)?$/);
      return m ? { function: scrub(m[1] || "?", 200), filename: scrubUrl(m[2]) ?? scrub(m[2], 300), lineno: Number(m[3]), colno: Number(m[4]) } : { function: scrub(l, 200) };
    })
    .reverse();
  const tags: Record<string, string> = { source: e.source };
  if (e.kind) tags.kind = scrub(e.kind, 50);
  if (e.route) tags.route = scrub(e.route, 200);
  return {
    event_id: eventId,
    timestamp: now.toISOString(),
    platform: "javascript",
    level: "error",
    logger: e.source,
    environment: e.environment || "production",
    ...(e.release ? { release: scrub(e.release, 100) } : {}),
    tags,
    ...(e.path ? { request: { url: scrubUrl(e.path) ?? undefined, method: e.method ?? undefined } } : {}),
    exception: { values: [{ type: scrub(e.name || "Error", 100), value: scrub(e.message, 2000), ...(frames.length ? { stacktrace: { frames } } : {}) }] },
    ...(e.extra ? { extra: Object.fromEntries(Object.entries(e.extra).map(([k, v]) => [k, typeof v === "string" ? scrub(v, 500) : v])) } : {}),
  };
}

export function envelope(dsn: Dsn, event: ReturnType<typeof buildEvent>) {
  return `${JSON.stringify({ event_id: event.event_id, sent_at: new Date().toISOString(), dsn: dsn.dsn })}\n${JSON.stringify({ type: "event" })}\n${JSON.stringify(event)}\n`;
}

export const sentryAuthHeader = (dsn: Dsn) => `Sentry sentry_version=7, sentry_client=pm-shop/1.0, sentry_key=${dsn.publicKey}`;
