import { describe, expect, it } from "vitest";
import {
  campaignDue, earnsPhotoReward, isFaultReason, orderUpdateRoute, RETURN_TRANSITIONS, returnEligibility, reorderReminderDue, reviewRequestDue,
  suggestedRefund, validateReturnPick, whatsappUpdatesDefault, type ReturnableItem,
} from "./after-sales";
import { MESSAGE_KINDS } from "./messaging";
import { IN_PRODUCTION, ORDER_STATUSES, ORDER_TRANSITIONS, TRACKING_STEPS, customerCanCancel } from "./order-status";
import { settingsSchemas } from "./settings-schema";

const DAY = 86_400_000;
const delivered = "2026-12-01T10:00:00+05:30";
const at = (days: number) => new Date(Date.parse(delivered) + days * DAY);
const items: ReturnableItem[] = [
  { id: "a", quantity: 2, alreadyRequested: 0, personalised: false },
  { id: "b", quantity: 1, alreadyRequested: 0, personalised: true },
];

describe("Printing status", () => {
  it("sits between Processing and Ready for shipment", () => {
    const i = ORDER_STATUSES.indexOf("printing");
    expect(ORDER_STATUSES[i - 1]).toBe("processing");
    expect(ORDER_STATUSES[i + 1]).toBe("ready_for_shipment");
    expect(TRACKING_STEPS).toContain("printing");
    expect(IN_PRODUCTION).toContain("printing");
  });
  it("can be reached from processing and leads on to dispatch", () => {
    expect(ORDER_TRANSITIONS.processing).toContain("printing");
    expect(ORDER_TRANSITIONS.printing).toEqual(expect.arrayContaining(["ready_for_shipment", "shipped", "cancelled"]));
    expect(ORDER_TRANSITIONS.printing).not.toContain("delivered");
    expect(ORDER_TRANSITIONS.delivered).not.toContain("printing");
  });
  it("can no longer be cancelled by the customer once printing", () => {
    expect(customerCanCancel("printing")).toBe(false);
  });
});

describe("WhatsApp order updates", () => {
  const base = { enabled: true, optedIn: true, whatsappReady: true } as const;
  it("uses WhatsApp only when the setting is on, the customer opted in and a template exists", () => {
    expect(orderUpdateRoute({ ...base, kind: "order_shipped" })).toBe("whatsapp");
    expect(orderUpdateRoute({ ...base, kind: "order_shipped", enabled: false })).toBe("skip");
    expect(orderUpdateRoute({ ...base, kind: "order_shipped", optedIn: false })).toBe("skip");
    expect(orderUpdateRoute({ ...base, kind: "order_shipped", whatsappReady: false })).toBe("skip");
  });
  it("falls back to email for the new updates only (others already have their own email)", () => {
    for (const kind of ["order_printing", "order_photo", "order_out_for_delivery"] as const) expect(orderUpdateRoute({ ...base, kind, whatsappReady: false })).toBe("email");
    for (const kind of ["order_confirmed", "order_shipped", "order_delivered"] as const) expect(orderUpdateRoute({ ...base, kind, whatsappReady: false })).toBe("skip");
  });
  it("doesn't send 'confirmed' when the COD confirmation request already went on WhatsApp", () => {
    expect(orderUpdateRoute({ ...base, kind: "order_confirmed", codAskedOnWhatsApp: true })).toBe("skip");
    expect(orderUpdateRoute({ ...base, kind: "order_confirmed", codAskedOnWhatsApp: false })).toBe("whatsapp");
  });
  it("is ticked by default for cash on delivery only", () => {
    expect(whatsappUpdatesDefault("cod")).toBe(true);
    expect(whatsappUpdatesDefault("cod_advance")).toBe(true);
    expect(whatsappUpdatesDefault("razorpay")).toBe(false);
  });
  it("has a message kind for every update", () => {
    for (const k of ["order_confirmed", "order_printing", "order_photo", "order_shipped", "order_out_for_delivery", "order_delivered", "review_request"]) expect(MESSAGE_KINDS).toContain(k);
  });
});

describe("returns: eligibility", () => {
  it("opens only after delivery and inside the window", () => {
    expect(returnEligibility({ status: "shipped", deliveredAt: null, windowDays: 7, items }).ok).toBe(false);
    expect(returnEligibility({ status: "delivered", deliveredAt: null, windowDays: 7, items }).ok).toBe(false);
    const ok = returnEligibility({ status: "delivered", deliveredAt: delivered, windowDays: 7, items, now: at(6.9) });
    expect(ok.ok).toBe(true);
    const late = returnEligibility({ status: "delivered", deliveredAt: delivered, windowDays: 7, items, now: at(7.01) });
    expect(late).toMatchObject({ ok: false, reason: "The 7-day return window has closed." });
  });
  it("subtracts quantities already requested", () => {
    const e = returnEligibility({ status: "delivered", deliveredAt: delivered, windowDays: 7, now: at(1), items: [{ ...items[0], alreadyRequested: 1 }, { ...items[1], alreadyRequested: 1 }] });
    expect(e.ok && e.items).toEqual([{ id: "a", available: 1, personalised: false }]);
    const none = returnEligibility({ status: "delivered", deliveredAt: delivered, windowDays: 7, now: at(1), items: [{ ...items[0], alreadyRequested: 2 }] });
    expect(none.ok).toBe(false);
  });
});

describe("returns: the customer's pick", () => {
  const e = returnEligibility({ status: "delivered", deliveredAt: delivered, windowDays: 7, now: at(1), items });
  if (!e.ok) throw new Error("setup");
  it("needs at least one item, a valid quantity and no duplicates", () => {
    expect(validateReturnPick(e, [], "damaged")).toMatch(/at least one/);
    expect(validateReturnPick(e, [{ orderItemId: "a", quantity: 3 }], "damaged")).toMatch(/quantity/);
    expect(validateReturnPick(e, [{ orderItemId: "a", quantity: 1 }, { orderItemId: "a", quantity: 1 }], "damaged")).toMatch(/once/);
    expect(validateReturnPick(e, [{ orderItemId: "zzz", quantity: 1 }], "damaged")).toMatch(/can't be returned/);
    expect(validateReturnPick(e, [{ orderItemId: "a", quantity: 2 }], "changed_mind")).toBeNull();
  });
  it("only takes personalised items back when something is wrong with them", () => {
    expect(isFaultReason("damaged")).toBe(true);
    expect(isFaultReason("changed_mind")).toBe(false);
    expect(validateReturnPick(e, [{ orderItemId: "b", quantity: 1 }], "changed_mind")).toMatch(/Personalised/);
    expect(validateReturnPick(e, [{ orderItemId: "b", quantity: 1 }], "defective")).toBeNull();
  });
  it("suggests a refund from what was actually paid per unit", () => {
    const lines = [{ id: "a", quantity: 2, line_total: 999 }, { id: "b", quantity: 1, line_total: 450.5 }];
    expect(suggestedRefund(lines, [{ orderItemId: "a", quantity: 1 }])).toBe(499.5);
    expect(suggestedRefund(lines, [{ orderItemId: "a", quantity: 5 }, { orderItemId: "b", quantity: 1 }])).toBe(1449.5);
    expect(suggestedRefund(lines, [{ orderItemId: "x", quantity: 1 }])).toBe(0);
  });
});

describe("returns: admin steps", () => {
  it("follow requested → approved/rejected → received → refunded/replaced → closed", () => {
    expect(RETURN_TRANSITIONS.requested).toEqual(["approved", "rejected"]);
    expect(RETURN_TRANSITIONS.requested).not.toContain("refunded");
    expect(RETURN_TRANSITIONS.approved).toEqual(expect.arrayContaining(["received", "refunded", "replaced"]));
    expect(RETURN_TRANSITIONS.rejected).toEqual([]);
    expect(RETURN_TRANSITIONS.closed).toEqual([]);
    expect(RETURN_TRANSITIONS.refunded).toEqual(["closed"]);
  });
});

describe("review requests and rewards", () => {
  it("are due N days after delivery, once", () => {
    expect(reviewRequestDue(delivered, 5, null, at(4.9))).toBe(false);
    expect(reviewRequestDue(delivered, 5, null, at(5))).toBe(true);
    expect(reviewRequestDue(delivered, 5, "2026-12-06T00:00:00Z", at(6))).toBe(false);
    expect(reviewRequestDue(null, 5, null, at(10))).toBe(false);
  });
  it("reward approved photo reviews once, only when the store sets a reward", () => {
    const r = { rewardPercent: 10, photoCount: 1, alreadyRewarded: false, status: "approved" };
    expect(earnsPhotoReward(r)).toBe(true);
    expect(earnsPhotoReward({ ...r, rewardPercent: 0 })).toBe(false);
    expect(earnsPhotoReward({ ...r, photoCount: 0 })).toBe(false);
    expect(earnsPhotoReward({ ...r, alreadyRewarded: true })).toBe(false);
    expect(earnsPhotoReward({ ...r, status: "pending" })).toBe(false);
  });
});

describe("reminders", () => {
  it("'order again' fires N days after delivery, not for very old orders, and 0 = off", () => {
    expect(reorderReminderDue(delivered, 30, null, at(29))).toBe(false);
    expect(reorderReminderDue(delivered, 30, null, at(30))).toBe(true);
    expect(reorderReminderDue(delivered, 30, null, at(45))).toBe(false);
    expect(reorderReminderDue(delivered, 0, null, at(30))).toBe(false);
    expect(reorderReminderDue(delivered, 30, "2026-12-31T00:00:00Z", at(31))).toBe(false);
  });
  it("occasion campaigns go out from N days before until the day (India time)", () => {
    expect(campaignDue("2026-11-08", 7, new Date("2026-10-31T23:00:00+05:30"))).toBe(false);
    expect(campaignDue("2026-11-08", 7, new Date("2026-11-01T00:30:00+05:30"))).toBe(true);
    expect(campaignDue("2026-11-08", 7, new Date("2026-11-08T23:00:00+05:30"))).toBe(true);
    expect(campaignDue("2026-11-08", 7, new Date("2026-11-09T00:30:00+05:30"))).toBe(false);
    expect(campaignDue("not-a-date", 7)).toBe(false);
  });
});

describe("after-purchase settings", () => {
  it("are all off by default", () => {
    const d = settingsSchemas.afterSales.parse({});
    expect(d).toMatchObject({ whatsappOrderUpdates: false, returnsEnabled: false, reviewRequestsEnabled: false, remindersEnabled: false, photoReviewRewardPercent: 0, reorderReminderDays: 0 });
    expect(d.returnWindowDays).toBe(7);
  });
  it("reject out-of-range values", () => {
    expect(() => settingsSchemas.afterSales.parse({ returnWindowDays: 0 })).toThrow();
    expect(() => settingsSchemas.afterSales.parse({ photoReviewRewardPercent: 80 })).toThrow();
  });
});
