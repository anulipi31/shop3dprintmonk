import { describe, expect, it } from "vitest";
import { parseAwbSheet, TALLY_HEADER, tallyDate, tallyRows, type TallyOrder } from "./bulk-orders";
import { addWorkingDays, todayInIndia } from "./delivery";
import { cleanSearch } from "./events";
import {
  affectedVariants, boardSort, colourOf, dueDate, itemGrams, matchesDue, nextStage, personalisationLines, prevStage, stageForStatus, stageOf, statusForStage,
} from "./production";
import { settingsSchemas } from "./settings-schema";
import { BUILTIN_VARIABLES, fillEmailHtml, fillPlain, messageParams, numberedTemplate, placeholdersIn, TEMPLATE_DEFS, templateDef, validateTemplate } from "./templates";

describe("production board stages", () => {
  it("derives the stage from the order status", () => {
    expect(stageOf("processing", null)).toBe("to_print");
    expect(stageOf("payment_confirmed", "qc")).toBe("to_print");
    expect(stageOf("printing", null)).toBe("printing");
    expect(stageOf("printing", "qc")).toBe("qc");
    expect(stageOf("printing", "finishing")).toBe("finishing");
    expect(stageOf("printing", "packed")).toBe("printing");
    expect(stageOf("ready_for_shipment", "to_print")).toBe("packed");
  });
  it("maps each stage to the status customers see", () => {
    expect(statusForStage("to_print")).toBe("processing");
    expect(statusForStage("printing")).toBe("printing");
    expect(statusForStage("finishing")).toBe("printing");
    expect(statusForStage("qc")).toBe("printing");
    expect(statusForStage("packed")).toBe("ready_for_shipment");
  });
  it("follows status changes made elsewhere and leaves finished orders", () => {
    expect(stageForStatus("printing", "qc")).toBe("qc");
    expect(stageForStatus("ready_for_shipment", "qc")).toBe("packed");
    expect(stageForStatus("shipped", "packed")).toBeNull();
    expect(stageForStatus("cancelled", "printing")).toBeNull();
  });
  it("moves one stage at a time", () => {
    expect(nextStage("to_print")).toBe("printing");
    expect(nextStage("packed")).toBeNull();
    expect(prevStage("to_print")).toBeNull();
    expect(prevStage("qc")).toBe("finishing");
  });
});

describe("due dates and filters", () => {
  it("uses the team's date, else order date plus processing days (working days)", () => {
    // Working days are Monday–Saturday: Friday 18 Dec + 1 → Saturday 19; Saturday 19 + 1 → Monday 21.
    expect(dueDate("2026-12-18T04:30:00Z", 1, null, addWorkingDays, todayInIndia)).toBe("2026-12-19");
    expect(dueDate("2026-12-19T04:30:00Z", 1, null, addWorkingDays, todayInIndia)).toBe("2026-12-21");
    expect(dueDate("2026-12-18T04:30:00Z", 1, "2026-12-30", addWorkingDays, todayInIndia)).toBe("2026-12-30");
  });
  it("filters by due date", () => {
    expect(matchesDue("2026-12-17", "2026-12-18", "overdue")).toBe(true);
    expect(matchesDue("2026-12-18", "2026-12-18", "overdue")).toBe(false);
    expect(matchesDue("2026-12-18", "2026-12-18", "today")).toBe(true);
    expect(matchesDue("2026-12-25", "2026-12-18", "week")).toBe(true);
    expect(matchesDue("2026-12-26", "2026-12-18", "week")).toBe(false);
    expect(matchesDue("2027-01-30", "2026-12-18", "")).toBe(true);
  });
  it("sorts urgent first, then by due date, then oldest", () => {
    const c = (priority: "normal" | "high" | "urgent", dueOn: string, createdAt = "2026-12-01") => ({ priority, dueOn, createdAt });
    const list = [c("normal", "2026-12-19"), c("urgent", "2026-12-25"), c("normal", "2026-12-18", "2026-12-02"), c("normal", "2026-12-18", "2026-12-01"), c("high", "2026-12-30")];
    expect(list.sort(boardSort).map((x) => `${x.priority}:${x.dueOn}:${x.createdAt.slice(-2)}`)).toEqual(["urgent:2026-12-25:01", "high:2026-12-30:01", "normal:2026-12-18:01", "normal:2026-12-18:02", "normal:2026-12-19:01"]);
  });
});

describe("cards and filament", () => {
  it("lists personalisation in large-type lines", () => {
    expect(personalisationLines({ Name: "Asha", gift_box: true, _internal: "x", empty: "", no: false })).toEqual(["Name: Asha", "Gift box"]);
  });
  it("finds the colour from options or filament", () => {
    expect(colourOf({ Colour: "Orange" })).toBe("Orange");
    expect(colourOf({ Color: "Black" })).toBe("Black");
    expect(colourOf({ Size: "M" }, "White")).toBe("White");
    expect(colourOf(null)).toBeNull();
  });
  it("lists products whose colour is low or has no spool", () => {
    const v = (id: string, m: string | null, c: string | null) => ({ id, filament_material: m, filament_colour: c });
    const spools = [
      { material: "PLA", colour: "Black", weight_left_g: 100, low_threshold_g: 150, is_active: true },
      { material: "PLA", colour: "White", weight_left_g: 900, low_threshold_g: 150, is_active: true },
      { material: "PLA", colour: "White", weight_left_g: 50, low_threshold_g: 150, is_active: true },
      { material: "PETG", colour: "Red", weight_left_g: 900, low_threshold_g: 150, is_active: false },
    ];
    const out = affectedVariants([v("a", "PLA", "black"), v("b", "pla", "White"), v("c", "PETG", "Red"), v("d", null, null)], spools);
    expect(out.map((x) => [x.variant.id, x.reason])).toEqual([["a", "low"], ["c", "none"]]);
  });
  it("computes grams per item", () => {
    expect(itemGrams(80, 3)).toBe(240);
    expect(itemGrams(null, 3)).toBe(0);
    expect(itemGrams(12.34, 2)).toBe(24.7);
  });
  it("keeps filament deduction and analytics off by default", () => {
    const p = settingsSchemas.production.parse({});
    expect(p.deductFilament).toBe(false);
    expect(p.analyticsEnabled).toBe(false);
    expect(p.lowFilamentAlerts).toBe(true);
  });
});

describe("AWB sheet", () => {
  it("reads order, courier and AWB with an optional header", () => {
    const r = parseAwbSheet("order_number,courier,awb\nso-261218-ab12c, Delhivery ,1234567890123\nSO-261218-XY99Z,Blue Dart,AB-778899");
    expect(r.errors).toEqual([]);
    expect(r.rows).toEqual([{ orderNumber: "SO-261218-AB12C", carrier: "Delhivery", awb: "1234567890123" }, { orderNumber: "SO-261218-XY99Z", carrier: "Blue Dart", awb: "AB-778899" }]);
  });
  it("reports bad lines and repeats without stopping", () => {
    const r = parseAwbSheet("SO-261218-AB12C,Delhivery,1234\nnot-an-order,X,1234\nSO-261218-AB12C,Delhivery,9999\nSO-261218-QQ11Q,,5555\nSO-261218-RR22R,DTDC,<script>");
    expect(r.rows).toHaveLength(1);
    expect(r.errors).toHaveLength(4);
    expect(r.errors.join(" ")).toMatch(/appears twice/);
  });
  it("limits the batch size", () => {
    const lines = Array.from({ length: 3 }, (_, i) => `SO-261218-AAA${i}A,Delhivery,12345${i}`).join("\n");
    expect(parseAwbSheet(lines, 2).rows).toEqual([]);
  });
});

describe("Tally export", () => {
  const order = (over: Partial<TallyOrder> = {}): TallyOrder => ({
    order_number: "SO-261218-AB12C", invoice_number: "PM/2026-27/00042", invoice_date: "2026-12-18T20:00:00Z", created_at: "2026-12-18T10:00:00Z", status: "delivered",
    customer_name: "Asha Rao", gstin: null, business_name: null, shipping_address: { state: "Delhi", pincode: "110030" }, prices_include_tax: true,
    shipping_total: 79, cod_fee: 49, gift_wrap_fee: 0, grand_total: 1308, tax_breakdown: { type: "intra" },
    items: [{ product_name: "Moon Lamp", variant_title: "White", sku: "ML-1", hsn_code: "9405", quantity: 2, unit_price: 590, line_subtotal: 1180, discount: 0, tax_rate: 18, tax_amount: 180, line_total: 1180 }],
    ...over,
  });
  it("splits GST into CGST + SGST in the same state, with HSN and place of supply", () => {
    const [item, fees] = tallyRows([order()], 18);
    const row = Object.fromEntries(TALLY_HEADER.map((h, i) => [h, item[i]]));
    expect(row).toMatchObject({ "Voucher Date": "19-12-2026", "Voucher No": "PM/2026-27/00042", "Place of Supply": "Delhi", "State Code": "07", "HSN/SAC": "9405", Qty: 2, "Taxable Value": 1000, CGST: 90, SGST: 90, IGST: 0, "Line Total": 1180 });
    const f = Object.fromEntries(TALLY_HEADER.map((h, i) => [h, fees[i]]));
    expect(f).toMatchObject({ Item: "Shipping & COD charges", "HSN/SAC": "996812", "Line Total": 128 });
    expect(Number(f["Taxable Value"]) + Number(f.CGST) + Number(f.SGST)).toBeCloseTo(128, 2);
  });
  it("uses IGST across states and the business name and GSTIN when given", () => {
    const [item] = tallyRows([order({ tax_breakdown: { type: "inter" }, shipping_address: { state: "Maharashtra" }, business_name: "Acme Pvt Ltd", gstin: "27AAACA1234A1Z5", shipping_total: 0, cod_fee: 0 })], 18);
    const row = Object.fromEntries(TALLY_HEADER.map((h, i) => [h, item[i]]));
    expect(row).toMatchObject({ "Party Name": "Acme Pvt Ltd", "Party GSTIN": "27AAACA1234A1Z5", "State Code": "27", CGST: 0, SGST: 0, IGST: 180 });
  });
  it("skips orders without an invoice", () => {
    expect(tallyRows([order({ invoice_number: null })], 18)).toEqual([]);
  });
  it("formats dates in India time", () => {
    expect(tallyDate("2026-03-31T19:00:00Z")).toBe("01-04-2026");
  });
});

describe("message templates", () => {
  const allowed = ["name", "order_number", "tracking_link"];
  it("checks placeholders and brackets", () => {
    expect(validateTemplate("Hi {{name}}, {{order_number}} shipped", allowed)).toEqual([]);
    expect(validateTemplate("Hi {{nope}}", allowed)[0]).toMatch(/Unknown placeholder/);
    expect(validateTemplate("Hi {{name}", allowed)[0]).toMatch(/curly brackets/);
    expect(validateTemplate("   ", allowed)[0]).toMatch(/Write/);
    expect(validateTemplate("x".repeat(1001), allowed, { max: 1000 })[0]).toMatch(/under 1000/);
  });
  it("escapes the text and the values in emails, and links https values", () => {
    const html = fillEmailHtml("Hi <b>{{name}}</b>\n\nTrack: {{tracking_link}}", { name: "<script>x</script>", tracking_link: "https://t.example/1?a=1&b=2" }, allowed);
    expect(html[0]).toBe("Hi &lt;b&gt;&lt;script&gt;x&lt;/script&gt;&lt;/b&gt;");
    expect(html[1]).toBe('Track: <a href="https://t.example/1?a=1&amp;b=2">https://t.example/1?a=1&amp;b=2</a>');
    expect(fillEmailHtml("Track: {{tracking_link}}", { tracking_link: "javascript:alert(1)" }, allowed)[0]).toBe("Track: javascript:alert(1)");
  });
  it("drops a paragraph whose placeholders are all empty", () => {
    expect(fillEmailHtml("Hi {{name}}\n\nTracking: {{tracking_link}}", { name: "Asha" }, allowed)).toEqual(["Hi Asha"]);
  });
  it("refuses unknown placeholders at send time (so the built-in text is used)", () => {
    expect(() => fillPlain("{{nope}}", {}, allowed)).toThrow();
    expect(() => fillEmailHtml("{{nope}}", {}, allowed)).toThrow();
  });
  it("orders WhatsApp variables as written and numbers them for approval", () => {
    const body = "{{order_number}} for {{name}}: {{tracking_link}}";
    expect(messageParams(body, { name: "Asha", order_number: "SO-1", tracking_link: "" }, allowed)).toEqual(["SO-1", "Asha", "-"]);
    expect(numberedTemplate(body)).toBe("{{1}} for {{2}}: {{3}}");
    expect(placeholdersIn(body)).toEqual(["order_number", "name", "tracking_link"]);
  });
  it("has valid built-in text for every message", () => {
    for (const d of TEMPLATE_DEFS) {
      if (d.email) expect(validateTemplate(d.email.body, d.placeholders), d.key).toEqual([]);
      for (const ch of ["whatsapp", "sms"] as const) if (d[ch]) expect(validateTemplate(d[ch]!.body, BUILTIN_VARIABLES[d.key] ?? []), `${d.key} ${ch}`).toEqual([]);
    }
    expect(templateDef("order_shipped")?.placeholders).toContain("tracking_link");
    expect(templateDef("missing")).toBeNull();
  });
});

describe("analytics events", () => {
  it("keeps search phrases but drops anything personal", () => {
    expect(cleanSearch("  Moon   LAMP ")).toBe("moon lamp");
    expect(cleanSearch("asha@example.com")).toBeNull();
    expect(cleanSearch("call 98765 43210")).toBeNull();
    expect(cleanSearch("https://evil.example")).toBeNull();
    expect(cleanSearch("a")).toBeNull();
    expect(cleanSearch("x".repeat(200))).toHaveLength(80);
  });
});
