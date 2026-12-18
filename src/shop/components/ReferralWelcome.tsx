"use client";

import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { UserPlus, X } from "lucide-react";

/** After a referral link (/r/<code> → /?referred=1): a short note that the friend discount is waiting at checkout. */
export function ReferralWelcome({ amount, minOrder }: { amount: number; minOrder: number }) {
  const params = useSearchParams();
  const [closed, setClosed] = useState(false);
  if (closed || params.get("referred") !== "1") return null;
  return (
    <div className="container-x pt-4">
      <p role="status" className="flex items-start gap-3 rounded-xl border border-accent/40 bg-accent/[0.08] px-4 py-3 text-sm">
        <UserPlus className="mt-0.5 h-4 w-4 shrink-0 text-accent-ink" aria-hidden="true" />
        <span className="flex-1">
          <strong>A friend invited you.</strong> You get ₹{amount.toLocaleString("en-IN")} off your first order{minOrder > 0 ? ` of ₹${minOrder.toLocaleString("en-IN")} or more` : ""} — it&apos;s applied at checkout.
        </span>
        <button type="button" onClick={() => setClosed(true)} aria-label="Dismiss" className="text-muted hover:text-text"><X className="h-4 w-4" /></button>
      </p>
    </div>
  );
}
