import "server-only";
import { createHash } from "node:crypto";
import { serverEnv } from "./env";

/**
 * Small in-memory sliding-window limiter. Adequate for a single Node process
 * (Hostinger Node.js hosting / one VPS). Quote submissions are additionally
 * limited against the database, which survives restarts.
 */
const buckets = new Map<string, number[]>();

export function rateLimit(key: string, limit: number, windowMs: number): { ok: boolean; retryAfterSec: number } {
  const now = Date.now();
  const hits = (buckets.get(key) ?? []).filter((t) => now - t < windowMs);
  if (hits.length >= limit) {
    buckets.set(key, hits);
    return { ok: false, retryAfterSec: Math.ceil((windowMs - (now - hits[0])) / 1000) };
  }
  hits.push(now);
  buckets.set(key, hits);
  if (buckets.size > 5000) {
    for (const [k, v] of buckets) if (!v.some((t) => now - t < windowMs)) buckets.delete(k);
  }
  return { ok: true, retryAfterSec: 0 };
}

const ipLike = (v: string | null | undefined) => {
  const s = v?.trim();
  return s && /^[0-9a-f:.]{3,45}$/i.test(s) ? s : null;
};

/**
 * Real visitor IP from headers set by the hosting proxy — never the client-controlled
 * left side of X-Forwarded-For (a visitor could put any value there and dodge per-IP
 * limits). TRUSTED_IP_HEADER pins the header for hosts not covered below.
 * Returns "unknown" when the host passes no IP; use clientKey() for rate-limit keys.
 */
export function clientIp(headers: Headers): string {
  const pinned = process.env.TRUSTED_IP_HEADER?.toLowerCase();
  if (pinned) return ipLike(headers.get(pinned)?.split(",").pop()) ?? "unknown";
  return (
    ipLike(headers.get("x-nf-client-connection-ip")) || // Netlify
    ipLike(headers.get("x-real-ip")) || // Nginx / Hostinger
    ipLike(headers.get("x-forwarded-for")?.split(",").pop()) || // entry appended by the nearest proxy
    "unknown"
  );
}

/**
 * Stable, private per-visitor key for rate limiting. When the host gives no IP,
 * visitors are told apart by browser headers instead of all sharing one bucket.
 */
export function clientKey(headers: Headers): string {
  const ip = clientIp(headers);
  return hashIp(ip !== "unknown" ? ip : `anon|${headers.get("user-agent") ?? ""}|${headers.get("accept-language") ?? ""}`);
}

/** We store a salted hash, never the raw IP address. */
export function hashIp(ip: string): string {
  return createHash("sha256").update(`${serverEnv.ipHashSalt}:${ip}`).digest("hex").slice(0, 32);
}
