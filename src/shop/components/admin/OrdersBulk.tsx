"use client";

import { useEffect, useState } from "react";
import { shopHref } from "@/shop/config";
import { bulkBookAction, bulkReadyAction, bulkShipAction } from "@/shop/server/admin/bulk-actions";
import { Btn, ResultNote, useAdminAction } from "./kit";

const selected = () => [...document.querySelectorAll<HTMLInputElement>("input[data-bulk]:checked")].map((i) => i.value);

/** Checkbox for the table header: selects every order on this page. */
export function SelectAll() {
  return (
    <input
      type="checkbox"
      aria-label="Select all orders on this page"
      className="h-4 w-4"
      onChange={(e) => {
        document.querySelectorAll<HTMLInputElement>("input[data-bulk]").forEach((i) => { i.checked = e.target.checked; });
        document.dispatchEvent(new Event("bulk-change"));
      }}
    />
  );
}

export function OrdersBulkBar({ couriers, canProduction }: { couriers: ("shiprocket" | "delhivery")[]; canProduction: boolean }) {
  const a = useAdminAction();
  const [count, setCount] = useState(0);
  const [sheet, setSheet] = useState<string | null>(null);
  useEffect(() => {
    const update = () => setCount(selected().length);
    document.addEventListener("change", update);
    document.addEventListener("bulk-change", update);
    return () => { document.removeEventListener("change", update); document.removeEventListener("bulk-change", update); };
  }, []);
  const open = (path: string) => {
    const ids = selected();
    if (ids.length) window.open(shopHref(`${path}${path.includes("?") ? "&" : "?"}ids=${ids.join(",")}`), "_blank", "noopener");
  };
  return (
    <div className="mb-3 space-y-2">
      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-line bg-white p-2 text-sm">
        <span className="px-2 font-semibold">{count ? `${count} selected` : "Select orders for bulk actions"}</span>
        <Btn variant="outline" className="h-9 px-3 text-xs" disabled={!count} pending={a.pending} onClick={() => a.run(() => bulkReadyAction(selected()), { confirm: `Mark ${count} order(s) ready for shipment?` })}>Mark ready</Btn>
        {couriers.map((c) => (
          <Btn key={c} variant="outline" className="h-9 px-3 text-xs" disabled={!count} pending={a.pending} onClick={() => a.run(() => bulkBookAction(selected(), c), { confirm: `Book ${count} parcel(s) with ${c === "delhivery" ? "Delhivery" : "Shiprocket"} and save the labels?` })}>Create labels · {c === "delhivery" ? "Delhivery" : "Shiprocket"}</Btn>
        ))}
        {canProduction && <Btn variant="outline" className="h-9 px-3 text-xs" disabled={!count} onClick={() => open("/admin/api/production/jobsheet?size=a5")}>Print job sheets</Btn>}
        <Btn variant="outline" className="h-9 px-3 text-xs" disabled={!count} onClick={() => open("/admin/api/orders/bulk?kind=invoices")}>Print invoices</Btn>
        <Btn variant="outline" className="h-9 px-3 text-xs" disabled={!count} onClick={() => open("/admin/api/orders/bulk?kind=labels")}>Print labels</Btn>
        <Btn variant="dark" className="h-9 px-3 text-xs" onClick={() => setSheet((v) => (v === null ? "" : null))}>Mark shipped from AWB list</Btn>
      </div>
      {sheet !== null && (
        <section className="card space-y-2 p-4 text-sm">
          <h2 className="font-bold">Mark shipped from an AWB list</h2>
          <p className="text-muted">One line per order: <code>order_number, courier, AWB</code> (a header row is fine). Each order is marked shipped and the customer is emailed the tracking link.</p>
          <textarea aria-label="AWB list" className="input font-mono text-xs" rows={6} value={sheet} onChange={(e) => setSheet(e.target.value)} placeholder={"order_number,courier,awb\nSO-261218-AB12C,Delhivery,1234567890123"} />
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex cursor-pointer items-center rounded-full border border-line px-3 py-1.5 text-xs font-semibold hover:bg-paper">
              Upload CSV
              <input type="file" accept=".csv,text/csv,text/plain" className="sr-only" onChange={async (e) => { const f = e.target.files?.[0]; if (f && f.size < 200_000) setSheet(await f.text()); }} />
            </label>
            <Btn variant="accent" className="h-9 px-4 text-xs" pending={a.pending} disabled={!sheet.trim()} onClick={() => a.run(() => bulkShipAction(sheet), { confirm: "Mark these orders shipped and email the customers?", onOk: () => setSheet(null) })}>Mark shipped</Btn>
          </div>
        </section>
      )}
      <ResultNote result={a.result} />
    </div>
  );
}
