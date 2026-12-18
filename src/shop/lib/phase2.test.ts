import { describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import { analyzeTriangles } from "@/lib/pricing/mesh";
import { pricingRules } from "@/config/pricing";
import { bulkQuoteThreshold, effectiveTiers, formatTiers, parseTiersText, tierRows } from "./bulk";
import { customPrintLabels, priceCustomPrint } from "./custom-print";
import { MAX_TRIANGLES, ModelParseError, parse3mf, parseModel, parseObj, parseStl } from "./model-parse";
import { payLinkCreateSchema, payLinkState, payLinkTotals } from "./pay-link";
import { bulkAllocation, bulkTierFor, computeTotals, type BundleRule, type CouponRule, type PricingInput } from "./pricing";

// ── Bulk / B2B tiers in computeTotals ───────────────────────────────────────
const base: PricingInput = {
  lines: [],
  coupon: null,
  shipping: { id: "standard", label: "Standard", rate: 79, freeAbove: 999 },
  paymentMethod: "razorpay",
  codFee: 49,
  pricesIncludeTax: true,
  shippingGstRate: 18,
  storeStateCode: "07",
  destinationStateCode: "07",
};
const tiers = [{ minQty: 10, percent: 5 }, { minQty: 50, percent: 12 }];
const coupon = (c: Partial<CouponRule>): CouponRule => ({ id: "x", code: "C", type: "percent", value: 10, maxDiscount: null, minOrderValue: 0, appliesTo: "all", productIds: [], categoryIds: [], freeShipping: false, ...c });

describe("bulk tiers", () => {
  it("picks the highest tier reached", () => {
    expect(bulkTierFor(tiers, 9)).toBeNull();
    expect(bulkTierFor(tiers, 10)?.percent).toBe(5);
    expect(bulkTierFor(tiers, 49)?.percent).toBe(5);
    expect(bulkTierFor(tiers, 50)?.percent).toBe(12);
    expect(bulkTierFor([{ minQty: 10, percent: 95 }, { minQty: 1, percent: 5 }], 20)).toBeNull(); // invalid tiers ignored
  });

  it("applies the tier inside computeTotals and includes it in the discount", () => {
    const t = computeTotals({ ...base, lines: [{ key: "a", productId: "p", categoryIds: [], unitPrice: 100, quantity: 10, gstRate: 18, bulkTiers: tiers }] });
    expect(t.bulkDiscount).toBe(50);
    expect(t.discountTotal).toBe(50);
    expect(t.lines[0].bulkPercent).toBe(5);
    // 1000 − 5% = 950; free shipping starts at 999 after discounts, so ₹79 delivery is added.
    expect(t.shippingTotal).toBe(79);
    expect(t.grandTotal).toBe(1029);
  });

  it("pools quantities of the same key across lines (e.g. different engravings)", () => {
    const lines = [
      { key: "a", productId: "p", categoryIds: [], unitPrice: 100, quantity: 6, gstRate: 18, bulkTiers: tiers, bulkKey: "p:p" },
      { key: "b", productId: "p", categoryIds: [], unitPrice: 120, quantity: 4, gstRate: 18, bulkTiers: tiers, bulkKey: "p:p" },
      { key: "c", productId: "q", categoryIds: [], unitPrice: 100, quantity: 9, gstRate: 18, bulkTiers: tiers, bulkKey: "p:q" },
    ];
    const r = bulkAllocation(lines);
    expect(r.perLine.get("a")).toBe(30);
    expect(r.perLine.get("b")).toBe(24);
    expect(r.perLine.has("c")).toBe(false);
    expect(r.total).toBe(54);
  });

  it("is off when no tiers are passed (feature switched off)", () => {
    const t = computeTotals({ ...base, lines: [{ key: "a", productId: "p", categoryIds: [], unitPrice: 100, quantity: 60, gstRate: 18 }] });
    expect(t.bulkDiscount).toBe(0);
    expect(t.discountTotal).toBe(0);
  });

  it("applies coupons on the price after the bulk discount", () => {
    const t = computeTotals({ ...base, coupon: coupon({ value: 10 }), lines: [{ key: "a", productId: "p", categoryIds: [], unitPrice: 100, quantity: 50, gstRate: 18, bulkTiers: tiers }] });
    // 5000 − 12% = 4400, then 10% of 4400 = 440
    expect(t.bulkDiscount).toBe(600);
    expect(t.discountTotal).toBe(1040);
    expect(t.coupon?.applied).toBe(true);
  });

  it("checks a coupon's minimum order on the full item value, as before", () => {
    const t = computeTotals({ ...base, coupon: coupon({ minOrderValue: 1000 }), lines: [{ key: "a", productId: "p", categoryIds: [], unitPrice: 100, quantity: 10, gstRate: 18, bulkTiers: tiers }] });
    expect(t.coupon?.applied).toBe(true);
  });

  it("computes bundles on the bulk price and never discounts below zero", () => {
    const bundle: BundleRule = { id: "b", name: "Set", type: "percent", value: 50, items: [{ variantId: "v1", quantity: 1 }, { variantId: "v2", quantity: 1 }] };
    const t = computeTotals({
      ...base,
      bundles: [bundle],
      lines: [
        { key: "a", productId: "p1", variantId: "v1", categoryIds: [], unitPrice: 100, quantity: 10, gstRate: 18, bulkTiers: tiers },
        { key: "b", productId: "p2", variantId: "v2", categoryIds: [], unitPrice: 100, quantity: 1, gstRate: 18 },
      ],
    });
    expect(t.bulkDiscount).toBe(50);
    // one set: v1 at 95 (after bulk) + v2 at 100 → 50% of 195 = 97.5
    expect(t.bundleDiscount).toBe(97.5);
    expect(t.lines.every((l) => l.discount <= l.lineSubtotal)).toBe(true);
    expect(t.discountTotal).toBe(147.5);
  });

  it("keeps GST consistent after the bulk discount (prices incl. GST)", () => {
    const t = computeTotals({ ...base, shipping: null, lines: [{ key: "a", productId: "p", categoryIds: [], unitPrice: 118, quantity: 10, gstRate: 18, bulkTiers: [{ minQty: 10, percent: 10 }] }] });
    expect(t.grandTotal).toBe(1062);
    expect(t.taxTotal).toBe(162);
  });

  it("never lets coupons touch custom prints or pay-link items", () => {
    const t = computeTotals({ ...base, coupon: coupon({ value: 50 }), lines: [{ key: "cp", productId: "", categoryIds: [], unitPrice: 500, quantity: 1, gstRate: 18, noCoupon: true }] });
    expect(t.discountTotal).toBe(0);
    expect(t.coupon?.applied).toBe(false);
  });
});

describe("bulk tier admin text", () => {
  it("parses and formats quantity:percent lists", () => {
    expect(parseTiersText("50:12, 10:5")).toEqual({ ok: true, tiers: [{ minQty: 10, percent: 5 }, { minQty: 50, percent: 12 }] });
    expect(parseTiersText("10+ = 5%")).toEqual({ ok: true, tiers: [{ minQty: 10, percent: 5 }] });
    expect(parseTiersText("")).toEqual({ ok: true, tiers: [] });
    expect(formatTiers([{ minQty: 50, percent: 12 }, { minQty: 10, percent: 5 }])).toBe("10:5, 50:12");
  });
  it("rejects bad tiers", () => {
    expect(parseTiersText("ten:5").ok).toBe(false);
    expect(parseTiersText("1:5").ok).toBe(false);
    expect(parseTiersText("10:95").ok).toBe(false);
    expect(parseTiersText("10:5, 10:6").ok).toBe(false);
  });
  it("shows unit prices per tier and the bulk quote threshold", () => {
    expect(tierRows(tiers, 200)).toEqual([{ minQty: 10, percent: 5, unitPrice: 190 }, { minQty: 50, percent: 12, unitPrice: 176 }]);
    expect(bulkQuoteThreshold(null, 100)).toBe(100);
    expect(bulkQuoteThreshold(25, 100)).toBe(25);
    expect(bulkQuoteThreshold(null, 0)).toBeNull();
  });
  it("lets variant tiers override the product's", () => {
    expect(effectiveTiers([{ minQty: 5, percent: 3 }], tiers)).toEqual({ tiers: [{ minQty: 5, percent: 3 }], fromVariant: true });
    expect(effectiveTiers(null, tiers).fromVariant).toBe(false);
    expect(effectiveTiers([], tiers).tiers).toHaveLength(2);
    expect(effectiveTiers("junk", null).tiers).toEqual([]);
  });
});

// ── Model readers (server-side measurement) ────────────────────────────────
// A 10 mm cube: 12 triangles, volume 1000 mm³.
const CUBE_V = [[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0], [0, 0, 10], [10, 0, 10], [10, 10, 10], [0, 10, 10]];
const CUBE_F = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];

function binaryStl() {
  const buf = new ArrayBuffer(84 + CUBE_F.length * 50);
  const v = new DataView(buf);
  v.setUint32(80, CUBE_F.length, true);
  CUBE_F.forEach((f, t) => f.forEach((vi, k) => CUBE_V[vi].forEach((c, a) => v.setFloat32(84 + t * 50 + 12 + k * 12 + a * 4, c, true))));
  return new Uint8Array(buf);
}
const asciiStl = () => strToU8(`solid cube\n${CUBE_F.map((f) => `facet normal 0 0 0\nouter loop\n${f.map((i) => `vertex ${CUBE_V[i].join(" ")}`).join("\n")}\nendloop\nendfacet`).join("\n")}\nendsolid cube\n`);
const obj = () => `# cube\n${CUBE_V.map((v) => `v ${v.join(" ")}`).join("\n")}\n${CUBE_F.map((f) => `f ${f.map((i) => `${i + 1}/1/1`).join(" ")}`).join("\n")}\n`;
function threeMf(unit = "millimeter", transform = "") {
  const model = `<?xml version="1.0"?><model unit="${unit}" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><resources>
<object id="1" type="model"><mesh><vertices>${CUBE_V.map((v) => `<vertex x="${v[0]}" y="${v[1]}" z="${v[2]}"/>`).join("")}</vertices>
<triangles>${CUBE_F.map((f) => `<triangle v1="${f[0]}" v2="${f[1]}" v3="${f[2]}"/>`).join("")}</triangles></mesh></object>
<object id="2" type="model"><components><component objectid="1" transform="2 0 0 0 2 0 0 0 2 0 0 0"/></components></object>
</resources><build><item objectid="2"${transform ? ` transform="${transform}"` : ""}/></build></model>`;
  return zipSync({ "[Content_Types].xml": strToU8("<Types/>"), "3D/3dmodel.model": strToU8(model) });
}

describe("model readers", () => {
  it("reads binary and ASCII STL", () => {
    for (const buf of [binaryStl(), asciiStl()]) {
      const a = analyzeTriangles(parseStl(buf));
      expect(a.triangles).toBe(12);
      expect(Math.abs(a.volumeMm3)).toBeCloseTo(1000, 3);
      expect(a.size).toEqual([10, 10, 10]);
    }
  });
  it("reads OBJ with slash indices and polygons", () => {
    expect(analyzeTriangles(parseObj(obj())).volumeMm3).toBeCloseTo(1000, 3);
    const quad = parseObj("v 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\nf 1 2 3 4\n");
    expect(quad.length / 9).toBe(2);
    expect(parseObj("v 0 0 0\nv 1 0 0\nv 1 1 0\nf -3 -2 -1\n").length).toBe(9);
  });
  it("reads 3MF with components, build transforms and units", () => {
    // Component scales the cube ×2 → 20 mm, 8000 mm³.
    const a = analyzeTriangles(parse3mf(threeMf()));
    expect(a.size).toEqual([20, 20, 20]);
    expect(a.volumeMm3).toBeCloseTo(8000, 1);
    // Model in centimetres → ×10.
    expect(analyzeTriangles(parse3mf(threeMf("centimeter"))).size).toEqual([200, 200, 200]);
    // Build item translation moves the part but keeps its size.
    expect(analyzeTriangles(parse3mf(threeMf("millimeter", "1 0 0 0 1 0 0 0 1 5 5 5"))).size).toEqual([20, 20, 20]);
  });
  it("rejects junk and unsupported files", () => {
    expect(() => parseStl(strToU8("hello world, not a model"))).toThrow(ModelParseError);
    expect(() => parse3mf(strToU8("PK not really a zip"))).toThrow(ModelParseError);
    expect(() => parseObj("# nothing here\n")).toThrow(ModelParseError);
    expect(() => parseModel("step", new Uint8Array(10))).toThrow(ModelParseError);
    expect(() => parseObj("v 0 0 0\nv nan 0 0\nv 1 1 0\nf 1 2 3\n")).toThrow(ModelParseError);
  });
  it("refuses binary STLs that claim too many triangles", () => {
    const n = MAX_TRIANGLES + 1;
    const head = new Uint8Array(84 + n * 50);
    new DataView(head.buffer).setUint32(80, n, true);
    expect(() => parseStl(head)).toThrow("TOO_COMPLEX");
  });
});

// ── Custom print pricing ───────────────────────────────────────────────────
const materials = [
  { slug: "pla", name: "PLA", technology: "fdm" as const, ratePerGram: 8, density: 1.24 },
  { slug: "standard-resin", name: "Standard resin", technology: "sla" as const, ratePerGram: 18, density: 1.12 },
];
const cube = (mm: number) => analyzeTriangles(parseStl(binaryStl()).map((c) => (c * mm) / 10));
const ctx = { materials, pricesIncludeTax: true, gstRate: 18 };
const opts = { technology: "fdm" as const, materialSlug: "pla", colour: "Black", quality: "standard" as const, quantity: 1 };

describe("custom print pricing", () => {
  it("charges at least the minimum, incl. GST, for small parts", () => {
    const r = priceCustomPrint(cube(10), opts, ctx);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.priceExGst).toBe(pricingRules.minimumCharge);
    expect(r.unitPrice).toBe(354); // 300 + 18% GST
    expect(r.lineTotal).toBe(354);
  });
  it("scales with size, quality and quantity and never undercharges per piece", () => {
    const std = priceCustomPrint(cube(60), opts, ctx);
    const fine = priceCustomPrint(cube(60), { ...opts, quality: "fine" }, ctx);
    const draft = priceCustomPrint(cube(60), { ...opts, quality: "draft" }, ctx);
    const three = priceCustomPrint(cube(60), { ...opts, quantity: 3 }, ctx);
    if (!std.ok || !fine.ok || !draft.ok || !three.ok) throw new Error("expected instant prices");
    expect(fine.lineTotal).toBeGreaterThan(std.lineTotal);
    expect(draft.lineTotal).toBeLessThan(std.lineTotal);
    expect(three.quantity).toBe(3);
    expect(three.lineTotal).toBeGreaterThanOrEqual(std.lineTotal);
    expect(three.lineTotal).toBeCloseTo(three.unitPrice * 3, 2);
    expect(three.lineTotal).toBeGreaterThanOrEqual(three.priceExGst * 1.18 - 0.01);
  });
  it("does not add GST when store prices exclude tax", () => {
    const r = priceCustomPrint(cube(10), opts, { ...ctx, pricesIncludeTax: false });
    expect(r.ok && r.unitPrice).toBe(300);
  });
  it("falls back to a quote for bulk quantities, unknown materials, huge or complex models", () => {
    expect(priceCustomPrint(cube(10), { ...opts, quantity: pricingRules.maxQtyPerPart + 1 }, ctx).ok).toBe(false);
    expect(priceCustomPrint(cube(10), { ...opts, materialSlug: "unobtainium" }, ctx).ok).toBe(false);
    expect(priceCustomPrint(cube(10), { ...opts, technology: "sla" }, ctx).ok).toBe(false); // PLA isn't a resin
    expect(priceCustomPrint(cube(400), opts, ctx).ok).toBe(false); // above the instant-price limit
    expect(priceCustomPrint({ ...cube(10), triangles: MAX_TRIANGLES + 1 }, opts, ctx).ok).toBe(false);
  });
  it("labels the cart line", () => {
    expect(customPrintLabels({ file_name: "a.stl", material_name: "PLA", colour: "Red", quality: "fine", technology: "fdm" }).map((l) => l.value)).toEqual(["a.stl", "PLA (FDM)", "Red", "Fine"]);
  });
});

// ── Quote pay links ───────────────────────────────────────────────────────────
describe("pay links", () => {
  const tax = { pricesIncludeTax: true, shippingGstRate: 18, storeStateCode: "07", destinationStateCode: null };
  it("totals fixed items plus delivery, with no coupons or COD fee", () => {
    const t = payLinkTotals([{ description: "Brackets", quantity: 20, unitPrice: 59, gstRate: 18, hsnCode: null }], 150, tax);
    expect(t.subtotal).toBe(1180);
    expect(t.shippingTotal).toBe(150);
    expect(t.codFee).toBe(0);
    expect(t.grandTotal).toBe(1330);
    expect(t.taxTotal).toBeCloseTo(180 + 22.88, 2);
  });
  it("splits GST by destination state", () => {
    const items = [{ description: "Part", quantity: 1, unitPrice: 1180, gstRate: 18, hsnCode: null }];
    expect(payLinkTotals(items, 0, { ...tax, destinationStateCode: "27" }).taxBreakdown.type).toBe("inter");
    expect(payLinkTotals(items, 0, { ...tax, destinationStateCode: "07" }).taxBreakdown.type).toBe("intra");
  });
  it("knows when a link is usable", () => {
    const now = new Date("2026-12-01T00:00:00Z");
    expect(payLinkState({ status: "active", valid_until: "2026-12-02T00:00:00Z" }, now)).toBe("active");
    expect(payLinkState({ status: "active", valid_until: "2026-11-30T00:00:00Z" }, now)).toBe("expired");
    expect(payLinkState({ status: "used", valid_until: "2027-01-01T00:00:00Z" }, now)).toBe("used");
    expect(payLinkState({ status: "cancelled", valid_until: "2027-01-01T00:00:00Z" }, now)).toBe("cancelled");
  });
  it("validates what the team enters", () => {
    const ok = payLinkCreateSchema.safeParse({ customerName: "Asha Rao", email: "A@Example.com", phone: "9876543210", items: [{ description: "Gears", quantity: 5, unitPrice: 100, gstRate: 18 }] });
    expect(ok.success && ok.data.email).toBe("a@example.com");
    expect(ok.success && ok.data.validDays).toBe(7);
    expect(payLinkCreateSchema.safeParse({ customerName: "A", email: "x", phone: "1", items: [] }).success).toBe(false);
    expect(payLinkCreateSchema.safeParse({ customerName: "Asha", email: "a@b.co", phone: "9876543210", items: [{ description: "X1", quantity: 1, unitPrice: -5, gstRate: 18 }] }).success).toBe(false);
    expect(payLinkCreateSchema.safeParse({ customerName: "Asha", email: "a@b.co", phone: "9876543210", validDays: 365, items: [{ description: "X1", quantity: 1, unitPrice: 5, gstRate: 18 }] }).success).toBe(false);
  });
});
