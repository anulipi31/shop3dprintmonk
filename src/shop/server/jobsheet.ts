import "server-only";
import QRCode from "qrcode";
import { esc } from "@/lib/email";
import { shopUrl } from "@/shop/config";
import { STAGE_LABEL } from "@/shop/lib/production";
import { boardOptions, customPrintFileLinks, getBoardCards } from "./production";
import { getSettings } from "./settings";

/**
 * Printable job sheets (A4 or A5), one order per page: everything the print farm needs and no
 * prices or contact details. The QR code opens the order in the admin (the production role is
 * taken to the order's card on the production board instead). All text is escaped.
 */
export async function renderJobSheets(ids: string[], size: "a4" | "a5") {
  const [cards, opts, settings] = await Promise.all([getBoardCards(ids), boardOptions(), getSettings()]);
  const printer = new Map(opts.printers.map((p) => [p.id, p.name]));
  const spool = new Map(opts.spools.map((s) => [s.id, `${s.material} ${s.colour}${s.brand ? ` (${s.brand})` : ""}`]));
  const pages: string[] = [];
  for (const c of cards) {
    const url = shopUrl(`/admin/orders/${c.id}`);
    const qr = await QRCode.toString(url, { type: "svg", margin: 0, errorCorrectionLevel: "M", width: size === "a5" ? 120 : 150 });
    const files = c.items.some((i) => i.customPrint) ? await customPrintFileLinks(c.id) : {};
    const items = c.items
      .map((i) => `<tr>
  <td class="qty">${i.quantity}×</td>
  <td><div class="name">${esc(i.name)}</div>${i.variant ? `<div class="muted">${esc(i.variant)}</div>` : ""}${i.sku ? `<div class="muted mono">SKU ${esc(i.sku)}</div>` : ""}
    ${i.colour || i.material ? `<div class="colour">${esc([i.colour, i.material].filter(Boolean).join(" · "))}</div>` : ""}
    ${i.personalisation.map((l) => `<div class="pers">${esc(l)}</div>`).join("")}
    ${i.customPrint ? `<div class="muted">3D file: <strong>${esc(i.customPrint.fileName)}</strong>${files[i.id] ? ` · <a href="${esc(files[i.id])}">download (link valid 1 hour)</a>` : ""}</div>` : ""}
    <div class="muted">Printer: ${esc(i.printerId ? printer.get(i.printerId) ?? "—" : "—")} · Spool: ${esc(i.spoolId ? spool.get(i.spoolId) ?? "—" : "—")}${i.grams != null ? ` · ~${i.grams} g` : ""}</div>
  </td>
  <td class="tick">☐</td>
</tr>`)
      .join("");
    pages.push(`<section class="sheet">
  <header>
    <div>
      <div class="brand">${esc(settings.store.name || "3D PRINTMONK")} · Job sheet</div>
      <div class="no">${esc(c.orderNumber)}</div>
      <div class="meta">${c.priority !== "normal" ? `<span class="pri">${esc(c.priority.toUpperCase())}</span> ` : ""}Due <strong>${esc(c.dueOn)}</strong> · Stage: ${esc(STAGE_LABEL[c.stage])}</div>
      <div class="meta">${esc(c.customerName)}${c.city ? ` · ${esc(c.city)}` : ""}</div>
    </div>
    <div class="qr" aria-label="QR code: open this order">${qr}</div>
  </header>
  <table><thead><tr><th></th><th>Item</th><th>Done</th></tr></thead><tbody>${items}</tbody></table>
  ${c.giftWrap || c.giftMessage ? `<div class="gift"><div class="flag">${c.giftWrap ? "GIFT WRAP" : "GIFT"}${c.hidePrices ? " · NO PRICES IN THE BOX" : ""}</div>${c.giftMessage ? `<div class="msg">${esc(c.giftMessage)}</div>` : ""}</div>` : ""}
  ${c.notes ? `<div class="notes"><strong>Order notes:</strong> ${esc(c.notes)}</div>` : ""}
  <footer>Printed ☐ · Finished ☐ · QC ☐ · Packed ☐ &nbsp; Initials: ________</footer>
</section>`);
  }
  const a5 = size === "a5";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>Job sheets</title>
<style>
@page{size:${a5 ? "A5" : "A4"};margin:${a5 ? "8mm" : "12mm"}}
*{box-sizing:border-box}body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#111;margin:0;background:#eee}
.bar{position:sticky;top:0;background:#111;color:#fff;padding:8px 12px;display:flex;gap:8px;align-items:center;font-size:14px}.bar button,.bar a{background:#ff7a1a;color:#111;border:0;border-radius:999px;padding:6px 14px;font-weight:700;text-decoration:none}
.sheet{background:#fff;max-width:${a5 ? "148mm" : "210mm"};margin:12px auto;padding:${a5 ? "8mm" : "12mm"};page-break-after:always;break-after:page}
header{display:flex;justify-content:space-between;gap:12px;border-bottom:2px solid #111;padding-bottom:8px}
.brand{font-size:11px;text-transform:uppercase;letter-spacing:.08em;color:#555}.no{font:800 ${a5 ? "22px" : "28px"}/1.1 ui-monospace,monospace;margin:4px 0}
.meta{font-size:13px;margin-top:2px}.pri{background:#c00;color:#fff;padding:1px 6px;border-radius:4px;font-weight:700}
.qr svg{width:${a5 ? "30mm" : "36mm"};height:auto}
table{width:100%;border-collapse:collapse;margin-top:8px;font-size:13px}th{text-align:left;font-size:11px;text-transform:uppercase;color:#555;border-bottom:1px solid #999;padding:4px}
td{border-bottom:1px solid #ccc;padding:6px 4px;vertical-align:top}.qty{font:800 18px/1.2 system-ui;width:40px}.tick{font-size:20px;width:40px;text-align:center}
.name{font-weight:700;font-size:15px}.colour{font-size:18px;font-weight:800;margin-top:2px}.pers{font-size:18px;font-weight:800;background:#fff3c4;padding:4px 6px;margin-top:4px;border-radius:4px;word-break:break-word}
.muted{color:#555;font-size:12px;margin-top:2px}.mono{font-family:ui-monospace,monospace}
.gift{border:2px dashed #ff7a1a;border-radius:8px;padding:8px;margin-top:10px}.flag{font-weight:800;font-size:12px}.msg{font-size:17px;font-style:italic;white-space:pre-line;margin-top:4px;word-break:break-word}
.notes{margin-top:8px;font-size:13px;white-space:pre-line}footer{margin-top:12px;font-size:12px;color:#333}
a{color:#111}
@media print{body{background:#fff}.bar{display:none}.sheet{margin:0;max-width:none;padding:0}}
</style></head><body>
<div class="bar"><span>${cards.length} job sheet${cards.length === 1 ? "" : "s"} · ${a5 ? "A5" : "A4"}</span><button onclick="print()">Print</button></div>
${pages.join("\n") || '<p style="padding:20px">No orders in production match.</p>'}
</body></html>`;
}
