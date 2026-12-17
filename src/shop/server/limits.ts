import "server-only";
import { hashIp, rateLimit } from "@/lib/rate-limit";
import { db, shopConfigured } from "./db";

/**
 * Rate limits and login lockout that work on serverless hosts.
 *
 * The in-memory limiter answers instantly but is per process; on Netlify many
 * short-lived instances each have their own memory. So every hit is also counted
 * in Supabase (shop_rate_limits via shop_rate_limit_hit), which all instances share.
 * If the database is unavailable — or shop-schema.sql hasn't been re-run yet — the
 * in-memory limiter is used on its own as a fallback.
 */
export async function shopRateLimit(scope: string, key: string, limit: number, windowMs: number): Promise<{ ok: boolean; retryAfterSec: number }> {
  const bucket = `shop:${scope}:${key}`;
  const mem = rateLimit(bucket, limit, windowMs);
  if (!mem.ok || !shopConfigured()) return mem;
  try {
    const { data, error } = await db().rpc("shop_rate_limit_hit", {
      p_key: hashIp(bucket),
      p_limit: limit,
      p_window_seconds: Math.max(1, Math.ceil(windowMs / 1000)),
    });
    if (error) throw error;
    const r = data as { allowed: boolean; retry_after: number };
    return { ok: r.allowed, retryAfterSec: r.retry_after };
  } catch (err) {
    console.error("[shop] durable rate limit unavailable, using in-memory fallback:", (err as { message?: string })?.message ?? err);
    return mem;
  }
}

/**
 * Reserves one login attempt for an account before its password is checked
 * (atomic in the database, so parallel requests can't exceed `max`).
 * `allowed` is false while the account is locked. `reserved` is false when the
 * database function isn't available — the caller then counts the failure itself
 * (legacy behaviour) and `allowed` reflects the row's locked_until.
 */
export async function reserveLoginAttempt(
  kind: "admin" | "customer",
  id: string,
  max: number,
  lockMinutes: number,
  lockedUntil: string | null,
): Promise<{ allowed: boolean; reserved: boolean }> {
  try {
    const { data, error } = await db().rpc("shop_login_attempt", { p_kind: kind, p_id: id, p_max: max, p_lock_minutes: lockMinutes });
    if (error) throw error;
    return { allowed: data === true, reserved: true };
  } catch (err) {
    console.error("[shop] login attempt reservation unavailable, using row lock state:", (err as { message?: string })?.message ?? err);
    return { allowed: !(lockedUntil && new Date(lockedUntil) > new Date()), reserved: false };
  }
}
