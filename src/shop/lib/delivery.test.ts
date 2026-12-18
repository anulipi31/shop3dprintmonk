import { describe, expect, it } from "vitest";
import { addWorkingDays, estimateDelivery, formatDeliveryDate, formatDeliveryRange, todayInIndia } from "./delivery";
import { trackingStepLabel } from "./order-status";

const rules = { processingDays: 1, localMaxDays: 2 };
const standard = { minDays: 3, maxDays: 6 };

describe("todayInIndia", () => {
  it("uses the Indian calendar date, not the server's (UTC) date", () => {
    // 20:00 UTC on 17 Dec is 01:30 on 18 Dec in India.
    expect(todayInIndia(new Date("2026-12-17T20:00:00Z"))).toBe("2026-12-18");
    expect(todayInIndia(new Date("2026-12-17T10:00:00Z"))).toBe("2026-12-17");
  });
});

describe("addWorkingDays", () => {
  it("skips Sundays", () => {
    expect(addWorkingDays("2026-12-19", 1)).toBe("2026-12-21"); // Sat → Mon
    expect(addWorkingDays("2026-12-18", 2)).toBe("2026-12-21"); // Fri → Sat, (Sun), Mon
    expect(addWorkingDays("2026-12-18", 0)).toBe("2026-12-18");
  });
});

describe("estimateDelivery — one calculation for product page, checkout, order and emails", () => {
  const now = new Date("2026-12-17T20:00:00Z"); // Fri 18 Dec in India

  it("adds processing + lead time + shipping days in working days", () => {
    // prep 1 + lead 2 = 3; standard 3–6 → 6 and 9 working days from Fri 18 Dec.
    expect(estimateDelivery(standard, rules, { leadDays: 2, now })).toEqual({ from: "2026-12-25", to: "2026-12-29" });
  });

  it("caps shipping for local PIN codes", () => {
    // local: transit 2–2 → 1+2+2 = 5 working days either way.
    expect(estimateDelivery(standard, rules, { leadDays: 2, local: true, now })).toEqual({ from: "2026-12-24", to: "2026-12-24" });
  });

  it("gives the same answer whatever the server's timezone is", () => {
    // Same instant expressed two ways; the estimate depends only on the Indian calendar date.
    const a = estimateDelivery(standard, rules, { now: new Date("2026-12-18T01:30:00+05:30") });
    const b = estimateDelivery(standard, rules, { now: new Date("2026-12-17T20:00:00Z") });
    expect(a).toEqual(b);
  });

  it("never returns a Sunday", () => {
    for (let d = 1; d <= 28; d++) {
      const e = estimateDelivery(standard, rules, { now: new Date(`2026-02-${String(d).padStart(2, "0")}T06:00:00Z`) });
      for (const x of [e.from, e.to]) expect(new Date(`${x}T12:00:00Z`).getUTCDay()).not.toBe(0);
    }
  });
});

describe("formatDeliveryRange", () => {
  it("collapses a range whose start and end are the same day", () => {
    expect(formatDeliveryRange("2026-12-25", "2026-12-25")).toBe(formatDeliveryDate("2026-12-25"));
    expect(formatDeliveryRange("2026-12-25", "2026-12-25")).not.toContain("–");
  });
  it("shows both ends otherwise", () => {
    const r = formatDeliveryRange("2026-12-25", "2026-12-29")!;
    expect(r).toContain("–");
    expect(r).toMatch(/25 Dec.*–.*29 Dec/);
  });
  it("formats the calendar date as-is (no timezone shift)", () => {
    expect(formatDeliveryDate("2026-12-26")).toMatch(/Sat.*26 Dec/);
    expect(formatDeliveryDate("2026-12-26", { weekday: false, longMonth: true })).toBe("26 December");
  });
  it("handles a missing start, and nothing at all", () => {
    expect(formatDeliveryRange(null, "2026-12-25")).toBe(formatDeliveryDate("2026-12-25"));
    expect(formatDeliveryRange(null, null)).toBeNull();
  });
});

describe("COD order timeline label", () => {
  it("doesn't claim payment before the cash is collected", () => {
    expect(trackingStepLabel("payment_confirmed", { payment_method: "cod", payment_status: "cod_pending" })).toBe("Order confirmed · pay on delivery");
    expect(trackingStepLabel("payment_confirmed", { payment_method: "cod", payment_status: "paid" })).toBe("Payment received");
    expect(trackingStepLabel("payment_confirmed", { payment_method: "razorpay", payment_status: "paid" })).toBe("Payment confirmed");
    expect(trackingStepLabel("shipped", { payment_method: "cod", payment_status: "cod_pending" })).toBe("Shipped");
  });
});
