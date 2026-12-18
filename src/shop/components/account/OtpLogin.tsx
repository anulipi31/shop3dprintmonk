"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { KeyRound, LoaderCircle } from "lucide-react";
import { safeNext } from "@/shop/lib/redirect";
import { api, ApiError } from "../api";
import { useShop } from "../ShopProvider";
import { Notice } from "../ui";

/** Sign in with a one-time code sent by email (or to the mobile when SMS/WhatsApp is set up). */
export function OtpLoginForm({ phone, next, onDone, initial = "" }: { phone: boolean; next?: string; onDone?: () => void; initial?: string }) {
  const router = useRouter();
  const { refreshCart } = useShop();
  const [identifier, setIdentifier] = useState(initial);
  const [code, setCode] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const label = phone ? "Email or mobile number" : "Email";

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  }
  const send = () => run(async () => {
    const r = await api<{ sentTo: string }>("/account/otp", { body: { step: "send", identifier } });
    setSentTo(r.sentTo);
    setCode("");
  });
  const verify = () => run(async () => {
    await api("/account/otp", { body: { step: "verify", identifier, code } });
    await refreshCart();
    if (onDone) onDone();
    else router.push(safeNext(next));
    router.refresh();
  });

  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (sentTo) verify(); else send(); }}>
      {error && <Notice tone="danger">{error}</Notice>}
      {!sentTo ? (
        <>
          <div>
            <label htmlFor="otp-id" className="field-label">{label}</label>
            <input id="otp-id" className="input" value={identifier} onChange={(e) => setIdentifier(e.target.value)} autoComplete={phone ? "username" : "email"} inputMode={phone ? "text" : "email"} required maxLength={254} />
            <p className="field-hint">We&apos;ll send you a 6-digit code. No password needed.</p>
          </div>
          <button type="submit" disabled={busy || identifier.trim().length < 3} className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-full bg-ink-900 font-semibold text-white hover:bg-ink-700 disabled:opacity-60">
            {busy ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />} Send code
          </button>
        </>
      ) : (
        <>
          <p className="text-sm" role="status">We sent a code to <strong>{sentTo}</strong>. It expires in 10 minutes.</p>
          <div>
            <label htmlFor="otp-code" className="field-label">6-digit code</label>
            <input id="otp-code" className="input text-center font-mono text-2xl tracking-[0.5em]" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} required autoFocus />
          </div>
          <button type="submit" disabled={busy || code.length !== 6} className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-full bg-ink-900 font-semibold text-white hover:bg-ink-700 disabled:opacity-60">
            {busy && <LoaderCircle className="h-4 w-4 animate-spin" />} Sign in
          </button>
          <div className="flex justify-between text-sm">
            <button type="button" className="text-muted underline" onClick={() => { setSentTo(null); setError(null); }}>Change {phone ? "email or number" : "email"}</button>
            <button type="button" className="font-semibold text-accent-ink underline disabled:opacity-50" disabled={busy} onClick={send}>Send a new code</button>
          </div>
        </>
      )}
    </form>
  );
}

/** Sign-in page: password form with a switch to "Email me a code". */
export function SignInChooser({ password, otp }: { password: React.ReactNode; otp: React.ReactNode }) {
  const [mode, setMode] = useState<"password" | "code">("password");
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 rounded-full border border-line p-1 text-sm font-semibold" role="tablist" aria-label="Sign-in method">
        <button type="button" role="tab" aria-selected={mode === "password"} onClick={() => setMode("password")} className={`h-10 rounded-full ${mode === "password" ? "bg-ink-900 text-white" : "text-muted"}`}>Password</button>
        <button type="button" role="tab" aria-selected={mode === "code"} onClick={() => setMode("code")} className={`h-10 rounded-full ${mode === "code" ? "bg-ink-900 text-white" : "text-muted"}`}>One-time code</button>
      </div>
      {mode === "password" ? password : otp}
    </div>
  );
}
