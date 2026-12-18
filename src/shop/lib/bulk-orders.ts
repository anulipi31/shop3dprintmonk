import { parseCsv } from "./csv";
import { stateCode } from "./india";

/**
 * Bulk order tools (Phase 6): the "mark shipped" AWB sheet and the accounting (Tally) export.
 */

export const ORDER_NUMBER_RE = /^[A-Z]{2}-\d{6}-[A-Z0-9]{5}$/;
const AWB_RE = /^[A-Za-z0-9-]{4,40}$/;

export type AwbRow = { orderNumber: string; carrier: string; awb: string };
export type AwbParse = { rows: AwbRow[]; errors: string[] };

/**
 * Reads "order_number, courier, awb" lines (a header row is optional; extra columns are ignored).
 * At most 500 rows; one AWB per order (a repeated order is an error).
 */
export function parseAwbSheet(text: string, max = 500): AwbParse {
  const rows: AwbRow[] = [];
  const errors: string[] = [];
  const seen = new Set<string>();
  const lines = parseCsv(text.slice(0, 200_000));
  lines.forEach((cells, i) => {
    const [a = "", b = "", c = ""] = cells.map((x) => x.trim());
    if (i === 0 && /order/i.test(a) && !ORDER_NUMBER_RE.test(a.toUpperCase())) return; // header
    const n = i + 1;
    const orderNumber = a.toUpperCase();
    if (!ORDER_NUMBER_RE.test(orderNumber)) return void errors.push(`Line ${n}: "${a.slice(0, 30)}" isn't an order number.`);
    if (!b) return void errors.push(`Line ${n}: courier missing for ${orderNumber}.`);
    if (!AWB_RE.test(c)) return void errors.push(`Line ${n}: AWB "${c.slice(0, 40)}" for ${orderNumber} isn't valid.`);
    if (seen.has(orderNumber)) return void errors.push(`Line ${n}: ${orderNumber} appears twice.`);
    seen.add(orderNumber);
    rows.push({ orderNumber, carrier: b.slice(0, 60), awb: c });
  });
  if (rows.length > max) return { rows: [], errors: [`At most ${max} orders at a time (found ${rows.length}).`] };
  return { rows, errors };
}

export type TallyOrder = {
  order_number: string; invoice_number: string | null; invoice_date: string | null; created_at: string; status: string; customer_name: string;
  gstin: string | null; business_name: string | null; shipping_address: { state?: string; pincode?: string } | null; billing_address?: { state?: string } | null;
  prices_include_tax: boolean; shipping_total: number; cod_fee: number; gift_wrap_fee?: number | null; grand_total: number;
  tax_breakdown: { type?: "intra" | "inter" } | null;
  items: { product_name: string; variant_title: string | null; sku: string | null; hsn_code: string | null; quantity: number; unit_price: number; line_subtotal: number; discount: number; tax_rate: number; tax_amount: number; line_total: number }[];
};

export const TALLY_HEADER = [
  "Voucher Date", "Voucher Type", "Voucher No", "Order No", "Party Name", "Party GSTIN", "Place of Supply", "State Code", "Item", "HSN/SAC", "Qty", "Rate",
  "Taxable Value", "GST %", "CGST", "SGST", "IGST", "Line Total",
] as const;

const r2 = (n: number) => Math.round(n * 100) / 100;
/** dd-mm-yyyy in India time (Tally's default date format). */
export const tallyDate = (iso: string) => {
  const d = new Date(Date.parse(iso) + 330 * 60_000);
  return `${String(d.getUTCDate()).padStart(2, "0")}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${d.getUTCFullYear()}`;
};

/**
 * One row per item plus one for fees (shipping, COD, gift wrap — SAC 996812), with the GST split
 * into CGST+SGST (same state) or IGST. Only invoiced orders are exported (they're the sales).
 */
export function tallyRows(orders: TallyOrder[], shippingGstRate: number): (string | number)[][] {
  const out: (string | number)[][] = [];
  for (const o of orders) {
    if (!o.invoice_number) continue;
    const state = o.billing_address?.state || o.shipping_address?.state || "";
    const code = stateCode(state) ?? "";
    const intra = (o.tax_breakdown?.type ?? "intra") === "intra";
    const party = o.business_name || o.customer_name;
    const date = tallyDate(o.invoice_date ?? o.created_at);
    const base = (item: string, hsn: string, qty: number, rate: number, taxable: number, gst: number, tax: number, total: number) => [
      date, "Sales", o.invoice_number!, o.order_number, party, o.gstin ?? "", state, code, item, hsn, qty, rate,
      r2(taxable), gst, intra ? r2(tax / 2) : 0, intra ? r2(tax - r2(tax / 2)) : 0, intra ? 0 : r2(tax), r2(total),
    ];
    for (const i of o.items) {
      const net = r2(Number(i.line_subtotal) - Number(i.discount));
      const tax = Number(i.tax_amount);
      const taxable = o.prices_include_tax ? r2(net - tax) : net;
      out.push(base(`${i.product_name}${i.variant_title ? ` — ${i.variant_title}` : ""}`, i.hsn_code ?? "", i.quantity, r2(taxable / Math.max(1, i.quantity)), taxable, Number(i.tax_rate), tax, Number(i.line_total)));
    }
    const fees = r2(Number(o.shipping_total) + Number(o.cod_fee) + Number(o.gift_wrap_fee ?? 0));
    if (fees > 0) {
      const tax = o.prices_include_tax ? r2(fees - fees / (1 + shippingGstRate / 100)) : r2((fees * shippingGstRate) / 100);
      const taxable = o.prices_include_tax ? r2(fees - tax) : fees;
      const label = [Number(o.shipping_total) > 0 ? "Shipping" : null, Number(o.cod_fee) > 0 ? "COD charges" : null, Number(o.gift_wrap_fee ?? 0) > 0 ? "Gift wrap" : null].filter(Boolean).join(" & ");
      out.push(base(label, "996812", 1, taxable, taxable, shippingGstRate, tax, o.prices_include_tax ? fees : r2(fees + tax)));
    }
  }
  return out;
}
