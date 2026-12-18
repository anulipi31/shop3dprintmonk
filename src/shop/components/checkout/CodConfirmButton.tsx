"use client";

import { useState } from "react";
import { CircleCheck, LoaderCircle } from "lucide-react";
import { api, ApiError } from "../api";

/** "Confirm my order" for cash-on-delivery orders: by link token, or by order number + access key. */
export function CodConfirmButton({ token, orderNumber, accessKey, compact = false }: { token?: string; orderNumber?: string; accessKey?: string | null; compact?: boolean }) {
  const [state, setState] = useState<"idle" | "busy" | "done">("idle");
  const [error, setError] = useState<string | null>(null);
  async function confirm() {
    setState("busy");
    setError(null);
    try {
      await api("/order/confirm", { body: token ? { token } : { orderNumber, key: accessKey ?? null } });
      setState("done");
    } catch (e) {
      setState("idle");
      setError(e instanceof ApiError ? e.message : "Couldn't confirm. Please try again.");
    }
  }
  if (state === "done")
    return (
      <p className="flex items-center gap-2 font-semibold text-success" role="status">
        <CircleCheck className="h-5 w-5" /> Thanks — your order is confirmed. We&apos;ll start printing it.
      </p>
    );
  return (
    <div className="space-y-2">
      <button type="button" onClick={confirm} disabled={state === "busy"} className={`inline-flex items-center justify-center gap-2 rounded-full bg-accent font-semibold text-ink-950 hover:bg-accent-soft disabled:opacity-60 ${compact ? "h-11 px-5 text-sm" : "h-13 w-full px-6"}`}>
        {state === "busy" ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <CircleCheck className="h-4 w-4" />} Confirm my order
      </button>
      {error && <p className="text-sm text-danger" role="alert">{error}</p>}
    </div>
  );
}
