import Link from "next/link";
import { CodConfirmPanel } from "@/shop/components/admin/CodConfirmPanel";
import { PrintingPhotoPanel } from "@/shop/components/admin/PrintingPhotoPanel";
import { ReturnsPanel } from "@/shop/components/admin/ReturnsPanel";
import { suggestedRefund } from "@/shop/lib/after-sales";
import { listReturns, returnPhotoUrls } from "@/shop/server/returns";
import { IN_PRODUCTION } from "@/shop/lib/order-status";
import { photoUrl } from "@/shop/server/photos";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft, Gift } from "lucide-react";
import { discountRows } from "@/shop/lib/order-totals";
import { PageTitle } from "@/shop/components/admin/kit";
import { OrderAdminPanel } from "@/shop/components/admin/OrderAdmin";
import { TrackingPanel } from "@/shop/components/account/TrackingPanel";
import { publicShipments } from "@/shop/server/shipping/public";
import { Badge, type Tone } from "@/shop/components/ui";
import { shopHref } from "@/shop/config";
import { formatDeliveryRange } from "@/shop/lib/delivery";
import { formatINR } from "@/shop/lib/money";
import { ORDER_STATUS_LABEL, PAYMENT_STATUS_LABEL, paymentStatusLabel, statusTone } from "@/shop/lib/order-status";
import { advanceReceived, amountReceived, cashDueOnDelivery, methodLabel } from "@/shop/lib/payment";
import { can, requireAdminPage } from "@/shop/server/auth/admin";
import { labelProviders } from "@/shop/server/labels";
import { shopIntegrations } from "@/shop/server/env";
import { getOrderById } from "@/shop/server/orders";
import { customPrintDownloadUrl } from "@/shop/server/custom-print";
import { db } from "@/shop/server/db";

export const metadata = { title: "Order" };

const dt = (s: string) => new Date(s).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

export default async function AdminOrder({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const viewer = await requireAdminPage(null);
  // Job-sheet QR codes open this page; the production role sees the order's card on the board instead.
  if (!can(viewer.role, "orders") && can(viewer.role, "production") && /^[0-9a-f-]{36}$/i.test(id)) redirect(shopHref(`/admin/production?order=${id}`));
  const admin = await requireAdminPage("orders");
  const o = await getOrderById(id);
  if (!o) notFound();
  const refunded = o.refunds.filter((r) => r.status !== "failed").reduce((s, r) => s + r.amount, 0);
  const addr = (a: typeof o.shipping_address) => `${a.fullName}\n${a.line1}${a.line2 ? `, ${a.line2}` : ""}\n${a.city}, ${a.state} ${a.pincode}\n${a.phone}`;
  const t = o.tax_breakdown;
  // A payment recorded without a gateway transaction (COD collected on delivery, or confirmed by hand).
  const paidOffline = ["paid", "partially_refunded", "refunded"].includes(o.payment_status) && !o.payments.some((p) => ["captured", "paid", "authorized"].includes(p.status));
  const recorded = paidOffline ? (o.events.findLast((e) => e.payment_status === "paid") ?? { actor: null }) : null;
  // Custom prints: the customer's model (private storage, link valid for an hour) and its measurements.
  const printIds = o.items.map((i) => i.custom_print_id).filter(Boolean) as string[];
  const prints = new Map<string, { url: string | null; file: string; size: string }>();
  if (printIds.length) {
    const { data } = await db().from("shop_custom_prints").select("id, storage_path, file_name, analysis").in("id", printIds);
    for (const p of (data ?? []) as { id: string; storage_path: string; file_name: string; analysis: { size?: number[]; volumeMm3?: number } }[]) {
      const size = p.analysis?.size ? `${p.analysis.size.map((n) => Math.round(n * 10) / 10).join(" × ")} mm` : "";
      prints.set(p.id, { url: await customPrintDownloadUrl(p.storage_path, p.file_name), file: p.file_name, size });
    }
  }
  const printingPhoto = await photoUrl(o.printing_photo_path);
  const returns = await listReturns(o.id);
  const returnPhotos = returns.length ? await returnPhotoUrls(returns) : {};
  const itemById = new Map(o.items.map((i) => [i.id, i]));
  const payLink = o.pay_link_id ? (await db().from("shop_pay_links").select("reference").eq("id", o.pay_link_id).maybeSingle()).data : null;

  return (
    <>
      <Link href={shopHref("/admin/orders")} className="mb-3 inline-flex items-center gap-1 text-sm font-semibold text-accent-ink"><ArrowLeft className="h-4 w-4" /> Orders</Link>
      <PageTitle
        title={`Order ${o.order_number}`}
        subtitle={<>Placed {dt(o.created_at)} · {methodLabel(o.payment_method)}{o.coupon_code ? ` · Coupon ${o.coupon_code}` : ""}{payLink ? ` · Pay link ${payLink.reference}` : ""}</>}
        actions={<><Badge tone={statusTone(o.status) as Tone}>{ORDER_STATUS_LABEL[o.status]}</Badge><Badge tone={statusTone(o.payment_status) as Tone}>{paymentStatusLabel(o)}</Badge></>}
      />
      <div className="grid items-start gap-6 xl:grid-cols-[1fr_400px]">
        <div className="min-w-0 space-y-6">
          <section className="card overflow-x-auto p-5">
            <h2 className="font-bold">Items</h2>
            <table className="mt-3 w-full min-w-[560px] text-sm">
              <thead className="text-left text-xs uppercase text-muted"><tr><th className="py-2">Product</th><th className="py-2">SKU</th><th className="py-2 text-right">Qty</th><th className="py-2 text-right">Unit</th><th className="py-2 text-right">GST</th><th className="py-2 text-right">Total</th></tr></thead>
              <tbody>
                {o.items.map((i) => (
                  <tr key={i.id} className="border-t border-line align-top">
                    <td className="py-2.5">
                      {i.product_id ? <Link href={shopHref(`/admin/products/${i.product_id}`)} className="font-semibold hover:text-accent-ink">{i.product_name}</Link> : <span className="font-semibold">{i.product_name}</span>}
                      {i.variant_title && <span className="block text-muted">{i.variant_title}</span>}
                      {Object.entries(i.customization ?? {}).map(([k, v]) => <span key={k} className="mt-0.5 block rounded bg-amber-50 px-1.5 text-xs text-amber-950">{k}: <strong>{String(v)}</strong></span>)}
                      {i.custom_print_id && prints.get(i.custom_print_id) && (
                        <span className="mt-1 block text-xs">
                          {prints.get(i.custom_print_id)!.size && <span className="text-muted">{prints.get(i.custom_print_id)!.size} · </span>}
                          {prints.get(i.custom_print_id)!.url ? <a href={prints.get(i.custom_print_id)!.url!} className="font-semibold text-accent-ink underline" rel="noopener">Download model</a> : <span className="text-muted">Model file missing</span>}
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 font-mono text-xs">{i.sku}</td>
                    <td className="py-2.5 text-right">{i.quantity}</td>
                    <td className="py-2.5 text-right">{formatINR(i.unit_price)}</td>
                    <td className="py-2.5 text-right">{i.tax_rate}%</td>
                    <td className="py-2.5 text-right font-semibold">{formatINR(i.line_total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <dl className="ml-auto mt-4 max-w-xs space-y-1 text-sm">
              <Row k="Subtotal" v={formatINR(o.subtotal)} />
              {discountRows(o).map((d) => <Row key={d.label} k={d.label} v={`−${formatINR(d.amount)}`} />)}
              <Row k={`Shipping (${o.shipping_method_label ?? o.shipping_method})`} v={formatINR(o.shipping_total)} />
              {o.cod_fee > 0 && <Row k="COD fee" v={formatINR(o.cod_fee)} />}
              {(o.gift_wrap_fee ?? 0) > 0 && <Row k="Gift wrap" v={formatINR(o.gift_wrap_fee ?? 0)} />}
              <Row k="Grand total" v={formatINR(o.grand_total)} bold />
              <Row k={t?.type === "inter" ? `IGST` : `CGST + SGST`} v={t?.type === "inter" ? formatINR(t.igst ?? 0) : `${formatINR(t?.cgst ?? 0)} + ${formatINR(t?.sgst ?? 0)}`} />
              {refunded > 0 && <Row k="Refunded" v={`−${formatINR(refunded)}`} />}
            </dl>
          </section>

          {o.shipments.some((s) => s.tracking_number) && (
            <>
              {o.shipments.filter((s) => s.sync_error).map((s) => <p key={s.id} className="rounded-xl bg-amber-50 px-4 py-2 text-sm text-amber-950">Tracking sync for AWB {s.tracking_number}: {s.sync_error}</p>)}
              <TrackingPanel initial={publicShipments(o.shipments.filter((s) => s.tracking_number))} orderNumber={o.order_number} accessKey={null} canRefresh={false} />
            </>
          )}

          {(o.gift_message || o.gift_wrap || o.hide_prices) && (
            <section className="card border-accent/40 p-5 text-sm" aria-label="Gift options">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 font-bold"><Gift className="h-4 w-4 text-accent-ink" aria-hidden="true" /> Gift order</h2>
                <Link href={shopHref(`/admin/api/orders/${o.id}/slip`)} target="_blank" className="font-semibold text-accent-ink underline">Print packing slip</Link>
              </div>
              <ul className="mt-2 space-y-1">
                {o.gift_wrap && <li>🎁 Gift wrap{(o.gift_wrap_fee ?? 0) > 0 ? ` (${formatINR(o.gift_wrap_fee ?? 0)})` : ""}</li>}
                {o.hide_prices && <li>Hide prices on the packing slip</li>}
              </ul>
              {o.gift_message && (
                <div className="mt-3 rounded-lg bg-paper p-3">
                  <p className="text-xs font-semibold uppercase text-muted">Message card</p>
                  <p className="mt-1 whitespace-pre-line break-words">{o.gift_message}</p>
                </div>
              )}
            </section>
          )}

          <div className="grid gap-6 md:grid-cols-2">
            <section className="card p-5 text-sm">
              <h2 className="font-bold">Customer</h2>
              <p className="mt-2">{o.customer_name}<br /><a href={`mailto:${o.email}`} className="text-accent-ink underline">{o.email}</a><br /><a href={`tel:${o.phone}`}>{o.phone}</a></p>
              {o.customer_id ? <Link href={shopHref(`/admin/customers/${o.customer_id}`)} className="mt-2 inline-block font-semibold text-accent-ink">View customer →</Link> : <p className="mt-2 text-muted">Guest checkout</p>}
              {o.gstin && <p className="mt-3">GSTIN <span className="font-mono">{o.gstin}</span><br />{o.business_name}</p>}
              {o.notes && <p className="mt-3 rounded-lg bg-paper p-2"><strong>Customer note:</strong> {o.notes}</p>}
              {(o.loyalty_points_redeemed || o.loyalty_points_earned || o.referral_code) ? (
                <p className="mt-3 text-muted">
                  {o.loyalty_points_redeemed ? `${o.loyalty_points_redeemed} points used. ` : ""}
                  {o.loyalty_points_earned ? `${o.loyalty_points_earned} points earned. ` : ""}
                  {o.referral_code ? <>Referred with code <span className="font-mono">{o.referral_code}</span>.</> : null}
                </p>
              ) : null}
            </section>
            <section className="card p-5 text-sm">
              <h2 className="font-bold">Shipping address</h2>
              <p className="mt-2 whitespace-pre-line">{addr(o.shipping_address)}</p>
              <h2 className="mt-4 font-bold">Billing address</h2>
              <p className="mt-2 whitespace-pre-line text-muted">{addr(o.billing_address)}</p>
              {o.estimated_delivery_to && <p className="mt-3 text-muted">Estimated delivery {formatDeliveryRange(o.estimated_delivery_from, o.estimated_delivery_to)}</p>}
            </section>
          </div>

          <section className="card p-5 text-sm">
            <h2 className="font-bold">Payments</h2>
            {o.payments.length > 0 && (
              <ul className="mt-2 space-y-1">
                {o.payments.map((p) => <li key={p.id}>{p.provider} · {p.provider_payment_id ?? p.provider_order_id} · {p.method ?? "—"} · <strong>{p.status}</strong> · {formatINR(p.amount)}{p.error_description ? ` · ${p.error_description}` : ""}</li>)}
              </ul>
            )}
            {o.payment_method === "cod_advance" && (
              <p className="mt-2">
                <strong>Partial COD</strong> · advance {formatINR(o.advance_amount)} online
                {advanceReceived(o) ? " (received)" : " (not paid yet)"} · balance {formatINR(Math.round((o.grand_total - o.advance_amount) * 100) / 100)}
                {cashDueOnDelivery(o) > 0 ? <> · <strong>collect {formatINR(cashDueOnDelivery(o))} in cash on delivery</strong></> : o.paid_at ? <> · collected {dt(o.paid_at)}</> : null}
              </p>
            )}
            {recorded ? (
              <p className="mt-2">
                <strong>{o.payment_method === "cod" ? "Cash on delivery" : "Recorded manually"}</strong> · {formatINR(o.grand_total)} · <strong>paid</strong>
                {o.paid_at && <> · {o.payment_method === "cod" ? "collected" : "received"} {dt(o.paid_at)}</>}
                {recorded.actor && <> · marked by {recorded.actor.replace(/^admin:/, "")}</>}
              </p>
            ) : !o.payments.length && <p className="mt-2 text-muted">{o.payment_method === "cod" ? "Cash to be collected on delivery." : "No payment attempts yet."}</p>}
            {o.refunds.length > 0 && <ul className="mt-3 space-y-1">{o.refunds.map((r) => <li key={r.id}>Refund {formatINR(r.amount)} · {r.status} · {r.reason}</li>)}</ul>}
          </section>

          {o.cod_confirm_status && (
            <CodConfirmPanel orderId={o.id} status={o.cod_confirm_status} channel={o.cod_confirm_channel ?? null} sentAt={o.cod_confirm_sent_at ?? null} confirmedAt={o.cod_confirmed_at ?? null} flaggedAt={o.cod_confirm_flagged_at ?? null} open={!["cancelled", "refunded", "delivered"].includes(o.status)} />
          )}
          <ReturnsPanel
            canRefund={can(admin.role, "refunds")}
            returns={returns.map((r) => ({
              id: r.id, number: r.return_number, type: r.type, status: r.status, reason: r.reason, details: r.details, adminNote: r.admin_note,
              refundAmount: r.refund_amount, restocked: !!r.restocked_at, replacementSent: !!r.replacement_sent_at, createdAt: r.created_at,
              suggestedRefund: suggestedRefund(o.items, r.items.map((i) => ({ orderItemId: i.order_item_id, quantity: i.quantity }))),
              items: r.items.map((i) => ({ name: itemById.get(i.order_item_id)?.product_name ?? "Item", quantity: i.quantity, tracked: !!itemById.get(i.order_item_id)?.variant_id })),
              photos: r.photos.map((p) => returnPhotos[p.storage_path]).filter(Boolean),
            }))}
          />
          {(printingPhoto || IN_PRODUCTION.includes(o.status)) && (
            <PrintingPhotoPanel orderId={o.id} photoUrl={printingPhoto} takenAt={o.printing_photo_at ?? null} canEdit={IN_PRODUCTION.includes(o.status)} />
          )}
          <section className="card p-5 text-sm">
            <h2 className="font-bold">History</h2>
            <ol className="mt-3 space-y-3">
              {o.events.map((e) => (
                <li key={e.id} className="border-l-2 border-line pl-3">
                  <p><strong>{e.status ? ORDER_STATUS_LABEL[e.status] : e.payment_status ? PAYMENT_STATUS_LABEL[e.payment_status] : "Note"}</strong>{!e.is_customer_visible && <span className="ml-2 text-xs text-muted">(internal)</span>}</p>
                  {e.note && <p className="text-muted">{e.note}</p>}
                  <p className="text-xs text-muted">{dt(e.created_at)} · {e.actor}</p>
                </li>
              ))}
            </ol>
          </section>
        </div>
        <OrderAdminPanel
          orderId={o.id}
          status={o.status}
          paymentStatus={o.payment_status}
          paymentMethod={o.payment_method}
          grandTotal={o.grand_total}
          received={amountReceived(o)}
          refunded={refunded}
          invoiceNumber={o.invoice_number}
          needsReview={o.needs_review}
          shipments={o.shipments}
          canRefund={can(admin.role, "refunds")}
          couriers={labelProviders()}
          delhivery={shopIntegrations.delhivery}
        />
      </div>
    </>
  );
}

function Row({ k, v, bold }: { k: string; v: string; bold?: boolean }) {
  return <div className={`flex justify-between gap-4 ${bold ? "border-t border-line pt-1 font-extrabold" : ""}`}><dt className={bold ? "" : "text-muted"}>{k}</dt><dd>{v}</dd></div>;
}
