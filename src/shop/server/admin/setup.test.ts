import { beforeEach, describe, expect, it, vi } from "vitest";

const state = { admins: 0, token: "correct-setup-token-0123456789" };
const rpc = vi.fn();
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-real-ip": "1.2.3.4" }) }));
vi.mock("next/navigation", () => ({ redirect: vi.fn(() => { throw new Error("NEXT_REDIRECT"); }) }));
vi.mock("../limits", () => ({ shopRateLimit: async () => ({ ok: true, retryAfterSec: 0 }) }));
vi.mock("../env", () => ({ shopEnv: { get adminSetupToken() { return state.token; }, isProd: false } }));
vi.mock("../notifications", () => ({ sendPasswordReset: vi.fn() }));
vi.mock("../db", () => ({ db: () => ({ rpc }), ShopError: class ShopError extends Error {} }));
vi.mock("../auth/admin", () => ({
  adminCount: async () => state.admins,
  authenticateAdmin: vi.fn(),
  createAdminResetToken: vi.fn(),
  endAdminSession: vi.fn(),
  resetAdminPassword: vi.fn(),
  startAdminSession: vi.fn(),
}));

const { adminSetup } = await import("./auth-actions");
const form = (token: string) => {
  const f = new FormData();
  f.set("token", token);
  f.set("fullName", "Owner Name");
  f.set("email", "owner@example.com");
  f.set("password", "a-strong-pass-123");
  return f;
};

describe("admin first-time setup", () => {
  beforeEach(() => {
    state.admins = 0;
    rpc.mockReset();
  });

  it("is permanently disabled once an admin exists — even with the correct token still set", async () => {
    state.admins = 1;
    expect(await adminSetup(null, form(state.token))).toEqual({ error: "Setup is already complete. Sign in instead." });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("does not reveal whether a token is right after setup (same answer for any token)", async () => {
    state.admins = 1;
    expect(await adminSetup(null, form("wrong"))).toEqual(await adminSetup(null, form(state.token)));
  });

  it("rejects a wrong token while setup is open", async () => {
    expect(await adminSetup(null, form("wrong-token"))).toEqual({ error: "Setup token is incorrect." });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("creates the owner atomically and refuses if another request won the race", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: null }); // database already has an admin
    expect(await adminSetup(null, form(state.token))).toEqual({ error: "Setup is already complete. Sign in instead." });
    expect(rpc).toHaveBeenCalledWith("shop_create_first_admin", expect.objectContaining({ p_email: "owner@example.com" }));
    expect(rpc.mock.calls[0][1].p_password_hash).toMatch(/^scrypt\$/); // never the plain password
  });
});

describe("safeEqual (timing-safe token compare)", async () => {
  const { safeEqual } = await import("../auth/crypto");
  it("compares correctly regardless of length", () => {
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abd")).toBe(false);
    expect(safeEqual("abc", "abcd")).toBe(false);
    expect(safeEqual("", "x")).toBe(false);
  });
});
