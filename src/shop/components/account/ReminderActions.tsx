"use client";

import { useState } from "react";
import { BellRing, CircleCheck, LoaderCircle } from "lucide-react";
import { api, ApiError } from "../api";

/** "Remind me" card on the order page: opt in to order-again and occasion reminders. */
export function ReminderOptIn({ orderNumber, accessKey, subscribed }: { orderNumber: string; accessKey: string | null; subscribed: boolean }) {
  const [state, setState] = useState<"idle" | "busy" | "done">(subscribed ? "done" : "idle");
  const [error, setError] = useState<string | null>(null);
  if (state === "done") return <p role="status" className="flex items-center gap-2 text-sm text-success"><CircleCheck className="h-4 w-4" /> You&apos;ll get our occasional reminders. Every email has an unsubscribe link.</p>;
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <p className="text-sm"><strong>Want a nudge before festivals?</strong> <span className="text-muted">We&apos;ll email you before big occasions and when it&apos;s time to order again. No spam — unsubscribe any time.</span></p>
      <button type="button" disabled={state === "busy"} onClick={async () => {
        setState("busy"); setError(null);
        try { await api("/reminders", { body: { orderNumber, key: accessKey } }); setState("done"); }
        catch (e) { setError(e instanceof ApiError ? e.message : "Something went wrong."); setState("idle"); }
      }} className="inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-full border border-line px-5 text-sm font-semibold hover:bg-paper">
        {state === "busy" ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <BellRing className="h-4 w-4" />} Remind me
      </button>
      {error && <p role="alert" className="field-error">{error}</p>}
    </div>
  );
}

/** Button on /reminders/unsubscribe/<token> (opening the link alone changes nothing). */
export function ReminderUnsubscribe({ token }: { token: string }) {
  const [state, setState] = useState<"idle" | "busy" | "done">("idle");
  const [error, setError] = useState<string | null>(null);
  if (state === "done") return <p role="status" className="flex items-center gap-2 font-semibold text-success"><CircleCheck className="h-5 w-5" /> Done — you won&apos;t get reminders from us.</p>;
  return (
    <div className="space-y-2">
      <button type="button" disabled={state === "busy"} onClick={async () => {
        setState("busy"); setError(null);
        try { await api("/reminders/unsubscribe", { body: { token } }); setState("done"); }
        catch (e) { setError(e instanceof ApiError ? e.message : "Something went wrong."); setState("idle"); }
      }} className="inline-flex h-11 items-center gap-2 rounded-full bg-ink-900 px-6 font-semibold text-white disabled:opacity-60">
        {state === "busy" && <LoaderCircle className="h-4 w-4 animate-spin" />} Stop reminders
      </button>
      {error && <p role="alert" className="field-error">{error}</p>}
    </div>
  );
}
