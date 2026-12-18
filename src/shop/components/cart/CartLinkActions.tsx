"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CircleCheck, LoaderCircle } from "lucide-react";
import { shopHref } from "@/shop/config";
import { api, ApiError } from "../api";
import { useShop } from "../ShopProvider";

/** Runs in the browser only, so email/chat link previews never restore anything. */
export function RestoreCart({ token }: { token: string }) {
  const router = useRouter();
  const { refreshCart } = useShop();
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    api("/cart/restore", { body: { token } })
      .then(async () => {
        await refreshCart();
        router.replace(shopHref("/cart"));
      })
      .catch((e) => setError(e instanceof ApiError ? e.message : "Couldn't restore your cart. Please try again."));
  }, [token, router, refreshCart]);
  if (error) return <p className="text-danger" role="alert">{error}</p>;
  return (
    <p className="flex items-center gap-2 text-ink-700" role="status">
      <LoaderCircle className="h-5 w-5 animate-spin" /> Putting your items back in your cart…
    </p>
  );
}

export function UnsubscribeButton({ token }: { token: string }) {
  const [state, setState] = useState<"idle" | "busy" | "done">("idle");
  const [error, setError] = useState<string | null>(null);
  async function go() {
    setState("busy");
    setError(null);
    try {
      await api("/cart/unsubscribe", { body: { token } });
      setState("done");
    } catch (e) {
      setState("idle");
      setError(e instanceof ApiError ? e.message : "Something went wrong. Please try again.");
    }
  }
  if (state === "done")
    return (
      <p className="flex items-center gap-2 font-semibold text-success" role="status">
        <CircleCheck className="h-5 w-5" /> Done — we won&apos;t send you cart reminders again.
      </p>
    );
  return (
    <div className="space-y-2">
      <button type="button" onClick={go} disabled={state === "busy"} className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-full bg-ink-950 px-6 font-semibold text-white disabled:opacity-60 sm:w-auto">
        {state === "busy" && <LoaderCircle className="h-4 w-4 animate-spin" />} Stop cart reminders
      </button>
      {error && <p className="text-sm text-danger" role="alert">{error}</p>}
    </div>
  );
}
