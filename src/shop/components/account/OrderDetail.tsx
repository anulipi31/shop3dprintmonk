import { ChatTopic } from "../ChatButton";
import Image from "next/image";
import { Check, CircleCheck, Download, FileText } from "lucide-react";
import { shopHref } from "@/shop/config";
import { formatDeliveryRange } from "@/shop/lib/delivery";
import { formatINR } from "@/shop/lib/money";
import { discountRows } from "@/shop/lib/order-totals";
import { cashDueOnDelivery, onlineAmountDue } from "@/shop/lib/payment";
import { customerCanCancel, ORDER_STATUS_LABEL, PAYMENT_STATUS_LABEL, paymentStatusLabel, statusTone, trackingStepLabel, TRACKING_STEPS } from "@/shop/lib/order-status";
import type { OrderRow } from "@/shop/server/orders";
import { RETURN_STATUS_LABEL, returnReasonLabel } from "@/shop/lib/after-sales";
import { photoUrl } from "@/shop/server/photos";
import { returnContext, returnPhotoUrls } from "@/shop/server/returns";
import { ReturnRequest } from "./ReturnRequest";
import { ReminderOptIn } from "./ReminderActions";
import { isSubscribed } from "@/shop/server/reminders";
import { getSettings } from "@/shop/server/settings";
import { publicShipments } from "@/shop/server/shipping/public";
import { Badge, Notice, ProductPlaceholder, type Tone } from "../ui";
import { CodConfirmButton } from "../checkout/CodConfirmButton";
import { OrderActions } from "./OrderActions";
import { TrackingPanel } from "./TrackingPanel";
import { PushOptIn } from "./PushOptIn";
import { pushAvailable } from "@/shop/server/push";
import { shopEnv } from "@/shop/server/env";

const toneFor = (s: string): Tone => statusTone(s) as Tone;
const dt = (s: string) => new Date(s).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });

/** Order confirmation / tracking view for customers. `accessKey` is passed only to guests using the secret link. */
export async function OrderDetail({ order: o, accessKey, justPlaced, extra }: { order: OrderRow; accessKey: string | null; justPlaced?: boolean; extra?: React.ReactNode }) {
  const keyQ = accessKey ? `?key=${encodeURIComponent(accessKey)}` : "";
  const stepIndex = TRACKING_STEPS.indexOf(o.status === "pending_payment" ? "payment_confirmed" : o.status);
  const reached = (i: number) => stepIndex >= 0 && i <= stepIndex && o.status !== "pending_payment";
  const tracked = publicShipments(o.shipments.filter((s) => s.tracking_number || s.status !== "pending"));
  const a = o.shipping_address;
  // Phase 4: photo of the finished item (private, signed for an hour) and returns.
  const [finished, returns, settings] = await Promise.all([photoUrl(o.printing_photo_path), returnContext(o), getSettings()]);
  const showReminders = settings.afterSales.remindersEnabled && !["pending_payment", "cancelled", "refunded"].includes(o.status);
  const subscribed = showReminders ? await isSubscribed(o.email) : false;
  const returnPhotos = returns.returns.some((r) => r.photos.length) ? await returnPhotoUrls(returns.returns) : {};
  // Phase 8: notifications on this device, while there are updates still to come.
  const offerPush = !["delivered", "cancelled", "refunded"].includes(o.status) && (await pushAvailable());
  const itemName = (id: string) => o.items.find((i) => i.id === id)?.product_name ?? "Item";
  const dateOnly = (d: Date) => d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });

  return (
    <div className="space-y-8">
      <ChatTopic order={o.order_number} />
      {justPlaced && o.status !== "pending_payment" && o.status !== "cancelled" && (
        <div className="dark-band tech-grid flex flex-col gap-4 rounded-[var(--radius-card)] p-6 sm:flex-row sm:items-center sm:p-8">
          <CircleCheck className="h-12 w-12 shrink-0 text-accent" />
          <div>
            <h2 className="text-2xl font-extrabold">Thank you, {o.customer_name.split(" ")[0]}! Your order is confirmed.</h2>
            <p className="mt-1 text-ink-300">A confirmation has been sent to {o.email}. {o.payment_method === "cod" ? `Please keep ${formatINR(o.grand_total)} ready on delivery.` : o.payment_method === "cod_advance" ? `Your advance of ${formatINR(o.advance_amount)} was received. Please keep ${formatINR(cashDueOnDelivery(o))} ready on delivery.` : "Your payment was successful."}</p>
          </div>
        </div>
      )}
      {o.status === "pending_payment" && (
        <Notice tone="warning">
          <strong>Payment pending.</strong> {o.payment_method === "cod_advance" ? `Pay the advance of ${formatINR(onlineAmountDue(o))} online; the remaining ${formatINR(Math.round((o.grand_total - o.advance_amount) * 100) / 100)} is paid on delivery. ` : ""}Your items are reserved for a short while. Complete the payment to confirm this order — if money was debited, it will be confirmed automatically within a few minutes.
        </Notice>
      )}
      {o.status === "cancelled" && <Notice tone="danger"><strong>This order was cancelled.</strong> {o.cancel_reason}</Notice>}
      {o.cod_confirm_status === "pending" && !["cancelled", "refunded"].includes(o.status) && (
        <div className="card flex flex-col gap-3 border-accent/40 p-5 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm"><strong>Please confirm your cash-on-delivery order.</strong> We start printing once you confirm.</p>
          <CodConfirmButton orderNumber={o.order_number} accessKey={accessKey} compact />
        </div>
      )}

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="font-mono text-sm text-muted">Order {o.order_number}</p>
          <p className="text-sm text-muted">Placed {dt(o.created_at)}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Badge tone={toneFor(o.status)}>{ORDER_STATUS_LABEL[o.status]}</Badge>
            <Badge tone={toneFor(o.payment_status)}>{paymentStatusLabel(o)}</Badge>
          </div>
        </div>
        <OrderActions orderNumber={o.order_number} accessKey={accessKey} canPay={o.status === "pending_payment" && (o.payment_method === "razorpay" || o.payment_method === "cod_advance")} canCancel={customerCanCancel(o.status)} canReorder={o.status !== "pending_payment"} />
      </div>

      {offerPush && <PushOptIn orderNumber={o.order_number} accessKey={accessKey} vapidKey={shopEnv.vapid.publicKey} />}

      {!["cancelled", "refunded"].includes(o.status) && (
        <section className="card p-6" aria-label="Order progress">
          <ol className="grid grid-cols-3 gap-x-2 gap-y-4 sm:grid-cols-6">
            {TRACKING_STEPS.map((s, i) => (
              <li key={s} className="flex flex-col items-center text-center">
                <span className={`inline-flex h-9 w-9 items-center justify-center rounded-full ${reached(i) ? "bg-accent text-ink-950" : "bg-paper-2 text-ink-400"}`}>{reached(i) ? <Check className="h-4 w-4" /> : i + 1}</span>
                <span className={`mt-2 text-xs ${reached(i) ? "font-semibold" : "text-muted"}`}>{trackingStepLabel(s, o)}</span>
              </li>
            ))}
          </ol>
          {o.estimated_delivery_to && !["delivered"].includes(o.status) && (
            <p className="mt-5 text-center text-sm">Estimated delivery: <strong>{formatDeliveryRange(o.estimated_delivery_from, o.estimated_delivery_to)}</strong></p>
          )}
        </section>
      )}

      {tracked.length > 0 && <TrackingPanel initial={tracked} orderNumber={o.order_number} accessKey={accessKey} />}

      {(o.gift_message || o.gift_wrap || (o.loyalty_points_earned ?? 0) > 0) && (
        <section className="card p-5 text-sm" aria-label="Gift and rewards">
          {o.gift_wrap && <p className="font-semibold">🎁 Gift wrapped</p>}
          {o.gift_message && (
            <div className={o.gift_wrap ? "mt-3" : ""}>
              <p className="text-xs font-semibold uppercase text-muted">Your gift message</p>
              <p className="mt-1 whitespace-pre-line break-words rounded-lg bg-paper p-3">{o.gift_message}</p>
              {o.hide_prices && <p className="mt-2 text-muted">Prices are left off the packing slip.</p>}
            </div>
          )}
          {(o.loyalty_points_earned ?? 0) > 0 && <p className={o.gift_message || o.gift_wrap ? "mt-3" : ""}>You earned <strong>{o.loyalty_points_earned} loyalty points</strong> on this order.</p>}
        </section>
      )}

      {finished && (
        <section className="card p-5" aria-label="Your finished item">
          <h2 className="font-bold">Your finished item</h2>
          <p className="mt-1 text-sm text-muted">Printed and checked before packing{o.printing_photo_at ? ` · ${dt(o.printing_photo_at)}` : ""}.</p>
          {/* Short-lived private link: plain img on purpose (not cached by the image optimiser). */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={finished} alt="Photo of your finished item before dispatch" className="mt-3 max-h-96 w-full rounded-xl border border-line object-contain sm:w-auto" />
        </section>
      )}

      {(returns.returns.length > 0 || (returns.enabled && returns.eligibility.ok)) && (
        <section className="card space-y-4 p-5" aria-label="Returns and replacements">
          <h2 className="font-bold">Returns and replacements</h2>
          {returns.returns.map((r) => (
            <div key={r.id} className="rounded-xl border border-line p-4 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-semibold">{r.type === "replacement" ? "Replacement" : "Return"} {r.return_number}</p>
                <Badge tone={r.status === "rejected" ? "danger" : ["refunded", "replaced", "closed"].includes(r.status) ? "success" : "warning"}>{RETURN_STATUS_LABEL[r.status]}</Badge>
              </div>
              <p className="mt-1 text-muted">{returnReasonLabel(r.reason)} · {r.items.map((i) => `${itemName(i.order_item_id)} × ${i.quantity}`).join(", ")}</p>
              {r.refund_amount != null && <p className="mt-1">Refund: <strong>{formatINR(r.refund_amount)}</strong></p>}
              {r.admin_note && <p className="mt-1"><strong>From us:</strong> {r.admin_note}</p>}
              {r.photos.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {r.photos.map((p) => returnPhotos[p.storage_path] && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img key={p.id} src={returnPhotos[p.storage_path]} alt="Your photo" className="h-16 w-16 rounded-lg border border-line object-cover" />
                  ))}
                </div>
              )}
            </div>
          ))}
          {returns.enabled && returns.eligibility.ok && (
            <ReturnRequest
              orderNumber={o.order_number}
              accessKey={accessKey}
              replacements={returns.replacements}
              until={dateOnly(returns.eligibility.until)}
              items={returns.eligibility.items.map((e) => {
                const it = o.items.find((i) => i.id === e.id)!;
                return { id: e.id, name: it.product_name, variant: it.variant_title, available: e.available, personalised: e.personalised };
              })}
            />
          )}
        </section>
      )}
      {showReminders && <section className="card p-5" aria-label="Reminders"><ReminderOptIn orderNumber={o.order_number} accessKey={accessKey} subscribed={subscribed} /></section>}
      {extra}

      <div className="grid gap-8 lg:grid-cols-[1fr_360px]">
        <section className="card px-5" aria-label="Items">
          <ul className="divide-y divide-line">
            {o.items.map((i) => (
              <li key={i.id} className="flex gap-4 py-4">
                <span className="relative h-16 w-16 shrink-0 overflow-hidden rounded-xl border border-line">
                  {i.image_url ? <Image src={i.image_url} alt="" fill sizes="64px" className="object-cover" /> : <ProductPlaceholder name={i.product_name} className="h-full w-full" />}
                </span>
                <div className="min-w-0 flex-1 text-sm">
                  <p className="font-semibold">{i.product_name}</p>
                  {i.variant_title && <p className="text-muted">{i.variant_title}</p>}
                  {Object.entries(i.customization ?? {}).map(([k, v]) => <p key={k} className="text-muted">{k}: {String(v)}</p>)}
                  <p className="text-muted">Qty {i.quantity} × {formatINR(i.unit_price)}</p>
                </div>
                <p className="text-sm font-semibold">{formatINR(i.line_total)}</p>
              </li>
            ))}
          </ul>
        </section>
        <aside className="space-y-5">
          <div className="card p-5 text-sm">
            <dl className="space-y-2">
              <Row k="Subtotal" v={formatINR(o.subtotal)} />
              {discountRows(o).map((d) => <Row key={d.label} k={d.label} v={`−${formatINR(d.amount)}`} />)}
              <Row k={`Shipping${o.shipping_method_label ? ` · ${o.shipping_method_label}` : ""}`} v={o.shipping_total ? formatINR(o.shipping_total) : "Free"} />
              {o.cod_fee > 0 && <Row k="COD fee" v={formatINR(o.cod_fee)} />}
              {(o.gift_wrap_fee ?? 0) > 0 && <Row k="Gift wrap" v={formatINR(o.gift_wrap_fee ?? 0)} />}
              <div className="flex justify-between border-t border-line pt-2 text-base font-extrabold"><dt>Total</dt><dd>{formatINR(o.grand_total)}</dd></div>
              <Row k="Includes GST" v={formatINR(o.tax_total)} muted />
              {o.payment_method === "cod_advance" && o.advance_amount > 0 && (
                <>
                  <Row k={o.status === "pending_payment" ? "Advance to pay online" : "Advance paid online"} v={formatINR(o.advance_amount)} />
                  {cashDueOnDelivery(o) > 0 && <Row k="Balance due on delivery" v={formatINR(cashDueOnDelivery(o))} />}
                </>
              )}
            </dl>
            {o.refunds.length > 0 && <p className="mt-3 text-success">Refunded: {formatINR(o.refunds.reduce((s, r) => s + r.amount, 0))}</p>}
            {o.invoice_number && (
              <div className="mt-4 flex flex-wrap gap-2">
                <a href={shopHref(`/order/${o.order_number}/invoice${keyQ}`)} target="_blank" rel="noopener" className="inline-flex h-10 items-center gap-2 rounded-full border border-line px-4 font-semibold hover:bg-paper"><FileText className="h-4 w-4" /> Invoice</a>
                <a href={shopHref(`/order/${o.order_number}/invoice${keyQ}${keyQ ? "&" : "?"}download=1`)} className="inline-flex h-10 items-center gap-2 rounded-full border border-line px-4 font-semibold hover:bg-paper"><Download className="h-4 w-4" /> Download</a>
              </div>
            )}
          </div>
          <div className="card p-5 text-sm">
            <h3 className="font-bold">Delivering to</h3>
            <p className="mt-2 leading-relaxed text-muted">{a.fullName}<br />{a.line1}{a.line2 ? `, ${a.line2}` : ""}<br />{a.city}, {a.state} {a.pincode}<br />{a.phone}</p>
            {o.gstin && <p className="mt-3 text-muted">GSTIN: <span className="font-mono text-text">{o.gstin}</span>{o.business_name ? ` · ${o.business_name}` : ""}</p>}
          </div>
          <div className="card p-5 text-sm">
            <h3 className="font-bold">Order history</h3>
            <ol className="mt-3 space-y-3">
              {o.events.filter((e) => e.is_customer_visible).map((e) => (
                <li key={e.id} className="border-l-2 border-accent/40 pl-3">
                  <p className="font-medium">{e.status ? ORDER_STATUS_LABEL[e.status] : e.payment_status ? PAYMENT_STATUS_LABEL[e.payment_status] : "Update"}</p>
                  {e.note && <p className="text-muted">{e.note}</p>}
                  <p className="text-xs text-muted">{dt(e.created_at)}</p>
                </li>
              ))}
            </ol>
          </div>
        </aside>
      </div>
    </div>
  );
}

function Row({ k, v, muted }: { k: string; v: string; muted?: boolean }) {
  return <div className={`flex justify-between ${muted ? "text-xs text-muted" : ""}`}><dt className={muted ? "" : "text-muted"}>{k}</dt><dd>{v}</dd></div>;
}
