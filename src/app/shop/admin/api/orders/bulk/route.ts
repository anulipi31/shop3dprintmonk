import { assertAdmin, audit } from "@/shop/server/auth/admin";
import { errorResponse } from "@/shop/server/http";
import { renderInvoiceHtml } from "@/shop/server/invoice";
import { mergedLabels } from "@/shop/server/labels";
import { getOrderById } from "@/shop/server/orders";

export const dynamic = "force-dynamic";

/**
 * Bulk printing from the orders list: ?kind=labels|invoices&ids=<id>,<id>… (up to 100).
 *   labels   → one PDF with every saved courier label
 *   invoices → one printable page with every issued GST invoice
 */
export async function GET(req: Request) {
  try {
    const a = await assertAdmin("orders");
    const url = new URL(req.url);
    const ids = (url.searchParams.get("ids") ?? "").split(",").filter((id) => /^[0-9a-f-]{36}$/i.test(id)).slice(0, 100);
    const kind = url.searchParams.get("kind");
    if (kind === "labels") {
      const { pdf, count } = await mergedLabels(ids);
      await audit(a.id, "bulk.labels", "orders", undefined, { count });
      if (!pdf) return new Response("None of these orders has a saved courier label yet.", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
      return new Response(pdf as BodyInit, { headers: { "Content-Type": "application/pdf", "Content-Disposition": 'inline; filename="labels.pdf"', "Cache-Control": "no-store" } });
    }
    if (kind === "invoices") {
      const parts: string[] = [];
      let head = "";
      for (const id of ids) {
        const o = await getOrderById(id);
        if (!o?.invoice_number) continue;
        const html = await renderInvoiceHtml(o);
        const i = html.indexOf("<body>");
        const j = html.lastIndexOf("</body>");
        if (i < 0 || j < 0) continue;
        head ||= html.slice(0, i);
        parts.push(`<div style="break-after:page;page-break-after:always">${html.slice(i + 6, j).replace(/<div class="actions">[\s\S]*?<\/div>/, "")}</div>`);
      }
      await audit(a.id, "bulk.invoices", "orders", undefined, { count: parts.length });
      if (!parts.length) return new Response("None of these orders has a GST invoice yet.", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
      return new Response(`${head}<body><div class="actions"><button onclick="window.print()">Print ${parts.length} invoice${parts.length === 1 ? "" : "s"}</button></div>${parts.join("")}</body></html>`, {
        headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" },
      });
    }
    return new Response("Unknown kind", { status: 400 });
  } catch (e) {
    return errorResponse(e);
  }
}
