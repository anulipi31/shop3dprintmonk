"use client";

import { codConfirmAction, codResendAction } from "@/shop/server/admin/actions";
import { Badge } from "../ui";
import { Btn, ResultNote, useAdminAction } from "./kit";

const dt = (s: string | null | undefined) => (s ? new Date(s).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }) : "");
const CHANNEL: Record<string, string> = { whatsapp: "WhatsApp", sms: "SMS", email: "email", link: "the link", "order page": "the order page", admin: "the team" };

/** COD confirmation status on the admin order page, with "Mark confirmed" and "Resend". */
export function CodConfirmPanel({ orderId, status, channel, sentAt, confirmedAt, flaggedAt, open }: { orderId: string; status: "pending" | "confirmed" | "cancelled"; channel: string | null; sentAt: string | null; confirmedAt: string | null; flaggedAt: string | null; open: boolean }) {
  const a = useAdminAction();
  return (
    <section className="card space-y-3 p-5 text-sm" aria-label="COD confirmation">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-bold">COD confirmation</h2>
        {status === "confirmed" ? <Badge tone="success">Confirmed</Badge> : status === "cancelled" ? <Badge tone="neutral">Cancelled — not confirmed</Badge> : flaggedAt ? <Badge tone="danger">Not confirmed — call the customer</Badge> : <Badge tone="warning">Waiting for the customer</Badge>}
      </div>
      <p className="text-muted">
        {sentAt && <>Asked {dt(sentAt)}{channel && status === "pending" ? ` by ${CHANNEL[channel] ?? channel}` : ""}. </>}
        {status === "confirmed" && confirmedAt && <>Confirmed {dt(confirmedAt)} via {CHANNEL[channel ?? ""] ?? channel}. </>}
        {status === "pending" && flaggedAt && <>Flagged {dt(flaggedAt)}. </>}
      </p>
      {status === "pending" && open && (
        <div className="flex flex-wrap gap-2">
          <Btn variant="accent" pending={a.pending} onClick={() => a.run(() => codConfirmAction(orderId), { confirm: "Mark this order as confirmed by the customer (e.g. after a phone call)?" })}>Mark confirmed</Btn>
          <Btn variant="outline" pending={a.pending} onClick={() => a.run(() => codResendAction(orderId))}>Resend request</Btn>
        </div>
      )}
      <ResultNote result={a.result} />
    </section>
  );
}
