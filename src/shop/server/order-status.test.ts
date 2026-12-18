/**
 * Order status transitions against an in-memory database: "Mark delivered" on a shipped COD order
 * must record cash collected, issue one invoice and one email — and a repeat click (or a race with a
 * courier sync) must change nothing. Failures after the status is committed are logged, not thrown.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { shipmentStatusWhenOrderShipped } from "@/shop/lib/order-status";

type Row = Record<string, unknown>;
const state = vi.hoisted(() => ({
  order: null as Row | null,
  events: [] as Row[],
  shipments: [] as Row[],
  rpcCalls: [] as { fn: string; args: Row }[],
  failRpc: false,
}));
const notify = vi.hoisted(() => ({ sendOrderDelivered: vi.fn(async () => ({ ok: true })), sendOrderShipped: vi.fn(async () => ({ ok: true })), sendOrderConfirmation: vi.fn(async () => ({ ok: true })), sendPaymentSuccess: vi.fn(async () => ({ ok: true })), sendAdminNewOrder: vi.fn(async () => ({ ok: true })) }));

/** Minimal chainable stand-in for the supabase-js query builder (only what orders.ts uses here). */
function query(table: string) {
  const q = { op: "select" as "select" | "update" | "insert", patch: null as Row | null, filters: [] as [string, unknown][], returning: false };
  const run = () => {
    const match = (r: Row) => q.filters.every(([k, v]) => r[k] === v);
    if (table === "shop_orders") {
      const o = state.order!;
      if (q.op === "update") {
        if (!match(o)) return { data: q.returning ? [] : null, error: null };
        Object.assign(o, q.patch);
        return { data: q.returning ? [{ id: o.id }] : null, error: null };
      }
      return { data: { ...o, items: [], events: state.events, shipments: state.shipments, payments: [], refunds: [] }, error: null };
    }
    if (table === "shop_order_events" && q.op === "insert") {
      state.events.push({ id: `e${state.events.length}`, created_at: new Date(Date.now() + state.events.length).toISOString(), ...q.patch });
      return { data: null, error: null };
    }
    if (table === "shop_shipments" && q.op === "update") {
      state.shipments.filter(match).forEach((s) => Object.assign(s, q.patch));
      return { data: null, error: null };
    }
    return { data: null, error: null };
  };
  const b = {
    select: () => { if (q.op !== "select") q.returning = true; return b; },
    update: (patch: Row) => { q.op = "update"; q.patch = patch; return b; },
    insert: (patch: Row) => { q.op = "insert"; q.patch = patch; return b; },
    eq: (k: string, v: unknown) => { q.filters.push([k, v]); return b; },
    maybeSingle: () => b,
    then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(run()).then(res, rej),
  };
  return b;
}

vi.mock("./db", async (orig) => ({
  ...(await orig<typeof import("./db")>()),
  db: () => ({
    from: query,
    rpc: async (fn: string, args: Row) => {
      state.rpcCalls.push({ fn, args });
      if (state.failRpc) return { data: null, error: { message: "invoice counter locked" } };
      if (fn === "shop_assign_invoice_number") state.order!.invoice_number = "PM/2026-27/00001";
      return { data: null, error: null };
    },
  }),
}));
vi.mock("./notifications", () => notify);
vi.mock("./settings", () => ({ getSettings: async () => ({ tax: { enableGstInvoice: true }, store: { invoicePrefix: "PM" } }) }));
vi.mock("./cart", () => ({ clearCart: vi.fn() }));
vi.mock("./payments/razorpay", () => ({}));

const { updateOrderStatus } = await import("./orders");
const ID = "11111111-2222-3333-4444-555555555555";

beforeEach(() => {
  state.order = { id: ID, order_number: "SO-261218-ABCDE", status: "shipped", payment_status: "cod_pending", payment_method: "cod", grand_total: "278.00", invoice_number: null, paid_at: null, email: "b@example.test", created_at: "2026-12-18T00:00:00Z" };
  state.events = [];
  state.shipments = [{ id: "s1", status: "shipped", created_at: "2026-12-18T01:00:00Z" }];
  state.rpcCalls = [];
  state.failRpc = false;
  notify.sendOrderDelivered.mockClear();
  notify.sendOrderDelivered.mockImplementation(async () => ({ ok: true }));
});

describe("Mark delivered on a shipped COD order", () => {
  it("records cash collected, one history entry, one invoice, one email and a delivered shipment", async () => {
    const o = await updateOrderStatus(ID, "delivered", "admin:Owner");
    expect(o.status).toBe("delivered");
    expect(o.payment_status).toBe("paid");
    expect(o.paid_at).toBeTruthy();
    expect(state.events).toHaveLength(1);
    expect(state.events[0]).toMatchObject({ status: "delivered", payment_status: "paid", actor: "admin:Owner" });
    expect(state.rpcCalls.filter((c) => c.fn === "shop_assign_invoice_number")).toHaveLength(1);
    expect(notify.sendOrderDelivered).toHaveBeenCalledTimes(1);
    expect(state.shipments[0].status).toBe("delivered");
  });

  it("is idempotent: a second click changes nothing", async () => {
    await updateOrderStatus(ID, "delivered", "admin:Owner");
    const again = await updateOrderStatus(ID, "delivered", "admin:Owner");
    expect(again.status).toBe("delivered");
    expect(state.events).toHaveLength(1);
    expect(state.rpcCalls).toHaveLength(1);
    expect(notify.sendOrderDelivered).toHaveBeenCalledTimes(1);
  });

  it("does nothing when the order moved underneath us (concurrent click / courier sync)", async () => {
    // Our read says "shipped", but by the time the conditional update runs it is already delivered.
    const realThen = state.order!;
    let reads = 0;
    Object.defineProperty(realThen, "status", {
      configurable: true,
      get: () => (reads++ === 0 ? "shipped" : "delivered"),
      set: () => {},
    });
    await updateOrderStatus(ID, "delivered", "admin:Owner");
    expect(state.events).toHaveLength(0);
    expect(state.rpcCalls).toHaveLength(0);
    expect(notify.sendOrderDelivered).not.toHaveBeenCalled();
  });

  it("doesn't throw when the email or invoice fails after the status is saved, and logs it with the order", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    state.failRpc = true;
    notify.sendOrderDelivered.mockImplementation(async () => { throw new Error("Resend timeout"); });
    const o = await updateOrderStatus(ID, "delivered", "admin:Owner");
    expect(o.status).toBe("delivered");
    const lines = log.mock.calls.map((c) => String(c[0]));
    expect(lines.some((l) => l.includes("SO-261218-ABCDE") && l.includes(ID) && l.includes("assign invoice number"))).toBe(true);
    expect(lines.some((l) => l.includes("SO-261218-ABCDE") && l.includes("delivered email"))).toBe(true);
    log.mockRestore();
  });
});

describe("partial COD (advance online, balance on delivery)", () => {
  it("Mark delivered collects the balance: paid, invoice issued, one email", async () => {
    Object.assign(state.order!, { payment_method: "cod_advance", advance_amount: "139.00" });
    const o = await updateOrderStatus(ID, "delivered", "admin:Owner");
    expect(o.payment_status).toBe("paid");
    expect(o.paid_at).toBeTruthy();
    expect(state.rpcCalls.filter((c) => c.fn === "shop_assign_invoice_number")).toHaveLength(1);
    expect(notify.sendOrderDelivered).toHaveBeenCalledTimes(1);
  });

  it("confirming the advance by hand leaves the balance due on delivery (no invoice yet)", async () => {
    Object.assign(state.order!, { status: "pending_payment", payment_status: "pending", payment_method: "cod_advance", advance_amount: "139.00" });
    state.shipments = [];
    const o = await updateOrderStatus(ID, "payment_confirmed", "admin:Owner");
    expect(o.status).toBe("payment_confirmed");
    expect(o.payment_status).toBe("cod_pending");
    expect(o.paid_at).toBeNull();
    expect(state.events[0]).toMatchObject({ status: "payment_confirmed", payment_status: "cod_pending" });
    expect(state.rpcCalls.filter((c) => c.fn === "shop_assign_invoice_number")).toHaveLength(0);
  });

  it("can't skip the advance: an unpaid partial-COD order must have its payment confirmed first", async () => {
    Object.assign(state.order!, { status: "pending_payment", payment_status: "pending", payment_method: "cod_advance" });
    await expect(updateOrderStatus(ID, "processing", "admin:Owner")).rejects.toThrow(/Confirm the payment first/);
  });
});

describe("shipment status when the order is also marked shipped", () => {
  it("moves pending/packed to shipped and keeps a later courier status", () => {
    expect(shipmentStatusWhenOrderShipped("packed")).toBe("shipped");
    expect(shipmentStatusWhenOrderShipped("pending")).toBe("shipped");
    expect(shipmentStatusWhenOrderShipped("in_transit")).toBe("in_transit");
    expect(shipmentStatusWhenOrderShipped("out_for_delivery")).toBe("out_for_delivery");
    expect(shipmentStatusWhenOrderShipped("delivered")).toBe("delivered");
  });
});
