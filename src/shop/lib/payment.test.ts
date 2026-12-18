import { describe, expect, it } from "vitest";
import { computeTotals, type PricingInput } from "./pricing";
import { paymentStatusLabel, trackingStepLabel } from "./order-status";
import { advanceReceived, advanceSplit, amountReceived, cashDueOnDelivery, collectsCash, onlineAmountDue, paysOnline } from "./payment";

const order = (over: Partial<Parameters<typeof amountReceived>[0]> = {}) => ({
  payment_method: "cod_advance",
  payment_status: "pending" as const,
  grand_total: 1099,
  advance_amount: 550,
  paid_at: null,
  ...over,
});

describe("advanceSplit", () => {
  it("splits 50/50 with the advance rounded up to whole rupees", () => {
    expect(advanceSplit(1000, 50)).toEqual({ advance: 500, balance: 500 });
    expect(advanceSplit(1099, 50)).toEqual({ advance: 550, balance: 549 });
    expect(advanceSplit(999.5, 50)).toEqual({ advance: 500, balance: 499.5 });
  });
  it("supports other percentages and never exceeds the total", () => {
    expect(advanceSplit(1000, 30)).toEqual({ advance: 300, balance: 700 });
    expect(advanceSplit(0.5, 90)).toEqual({ advance: 0.5, balance: 0 });
    expect(advanceSplit(1000, 150)).toEqual({ advance: 1000, balance: 0 });
  });
});

describe("method helpers", () => {
  it("knows which methods collect cash and which start online", () => {
    expect(["razorpay", "cod", "cod_advance"].map(collectsCash)).toEqual([false, true, true]);
    expect(["razorpay", "cod", "cod_advance"].map(paysOnline)).toEqual([true, false, true]);
  });
  it("charges only the advance online for partial COD", () => {
    expect(onlineAmountDue(order())).toBe(550);
    expect(onlineAmountDue({ payment_method: "razorpay", grand_total: 1099 })).toBe(1099);
  });
});

describe("partial COD money tracking", () => {
  it("nothing received before the advance is paid", () => {
    expect(advanceReceived(order())).toBe(false);
    expect(amountReceived(order())).toBe(0);
    expect(cashDueOnDelivery(order())).toBe(0);
  });
  it("advance received, balance due on delivery", () => {
    const o = order({ payment_status: "cod_pending" });
    expect(advanceReceived(o)).toBe(true);
    expect(amountReceived(o)).toBe(550);
    expect(cashDueOnDelivery(o)).toBe(549);
  });
  it("fully paid once the balance is collected", () => {
    const o = order({ payment_status: "paid", paid_at: "2026-12-18T10:00:00Z" });
    expect(amountReceived(o)).toBe(1099);
    expect(cashDueOnDelivery(o)).toBe(0);
  });
  it("leaves full COD and prepaid orders as before", () => {
    expect(cashDueOnDelivery({ ...order({ payment_status: "cod_pending" }), payment_method: "cod" })).toBe(1099);
    expect(amountReceived({ ...order({ payment_status: "cod_pending" }), payment_method: "cod" })).toBe(0);
    expect(amountReceived({ ...order({ payment_status: "paid" }), payment_method: "razorpay" })).toBe(1099);
  });
  it("labels the status and timeline step", () => {
    expect(paymentStatusLabel(order({ payment_status: "cod_pending" }))).toBe("Advance paid · balance on delivery");
    expect(paymentStatusLabel({ payment_method: "cod", payment_status: "cod_pending" })).toBe("Cash on delivery");
    expect(trackingStepLabel("payment_confirmed", order({ payment_status: "cod_pending" }))).toBe("Advance paid · rest on delivery");
  });
});

describe("COD fee", () => {
  const base: PricingInput = {
    lines: [{ key: "a", productId: "p1", categoryIds: [], unitPrice: 500, quantity: 1, gstRate: 18 }],
    coupon: null,
    shipping: null,
    paymentMethod: "cod_advance",
    codFee: 49,
    pricesIncludeTax: true,
    shippingGstRate: 18,
    storeStateCode: "07",
    destinationStateCode: "07",
  };
  it("applies to partial COD as well as full COD, not to prepaid", () => {
    expect(computeTotals(base).codFee).toBe(49);
    expect(computeTotals({ ...base, paymentMethod: "cod" }).codFee).toBe(49);
    expect(computeTotals({ ...base, paymentMethod: "razorpay" }).codFee).toBe(0);
  });
});
