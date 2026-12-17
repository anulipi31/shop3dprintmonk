import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
let configured = true;
vi.mock("./db", () => ({
  db: () => ({ rpc }),
  shopConfigured: () => configured,
  ShopError: class ShopError extends Error {
    constructor(message: string, public status = 400) {
      super(message);
    }
  },
}));

const { shopRateLimit, reserveLoginAttempt } = await import("./limits");

describe("durable shop rate limit", () => {
  beforeEach(() => {
    rpc.mockReset();
    configured = true;
  });

  it("uses the database decision (shared by all serverless instances)", async () => {
    rpc.mockResolvedValueOnce({ data: { allowed: false, retry_after: 42 }, error: null });
    expect(await shopRateLimit("t1", "k", 10, 60_000)).toEqual({ ok: false, retryAfterSec: 42 });
    expect(rpc).toHaveBeenCalledWith("shop_rate_limit_hit", expect.objectContaining({ p_limit: 10, p_window_seconds: 60 }));
    expect(rpc.mock.calls[0][1].p_key).toMatch(/^[0-9a-f]{32}$/); // hashed key, never the raw IP/email
  });

  it("falls back to the in-memory limiter when the database call fails", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "function shop_rate_limit_hit does not exist" } });
    expect((await shopRateLimit("t2", "k", 2, 60_000)).ok).toBe(true);
    expect((await shopRateLimit("t2", "k", 2, 60_000)).ok).toBe(true);
    expect((await shopRateLimit("t2", "k", 2, 60_000)).ok).toBe(false); // memory limit still enforced
  });

  it("blocks on the in-memory limit first, without a database round trip", async () => {
    rpc.mockResolvedValue({ data: { allowed: true, retry_after: 0 }, error: null });
    await shopRateLimit("t3", "k", 1, 60_000);
    rpc.mockClear();
    expect((await shopRateLimit("t3", "k", 1, 60_000)).ok).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("login attempt reservation (lockout after 5)", () => {
  beforeEach(() => rpc.mockReset());

  it("returns the database decision", async () => {
    rpc.mockResolvedValueOnce({ data: true, error: null });
    expect(await reserveLoginAttempt("admin", "id", 5, 30, null)).toEqual({ allowed: true, reserved: true });
    rpc.mockResolvedValueOnce({ data: false, error: null });
    expect(await reserveLoginAttempt("customer", "id", 5, 15, null)).toEqual({ allowed: false, reserved: true });
    expect(rpc).toHaveBeenLastCalledWith("shop_login_attempt", { p_kind: "customer", p_id: "id", p_max: 5, p_lock_minutes: 15 });
  });

  it("falls back to the row's locked_until if the database function is missing", async () => {
    rpc.mockResolvedValue({ data: null, error: { message: "missing" } });
    const future = new Date(Date.now() + 60_000).toISOString();
    expect(await reserveLoginAttempt("admin", "id", 5, 30, future)).toEqual({ allowed: false, reserved: false });
    expect(await reserveLoginAttempt("admin", "id", 5, 30, null)).toEqual({ allowed: true, reserved: false });
  });
});
