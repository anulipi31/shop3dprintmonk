"use client";

import { useEffect, useId, useRef, useState } from "react";
import { api } from "../api";
import { STATE_NAMES } from "@/shop/lib/india";

export type AddressValue = { fullName: string; phone: string; line1: string; line2: string; landmark: string; city: string; state: string; pincode: string };
export const emptyAddress = (): AddressValue => ({ fullName: "", phone: "", line1: "", line2: "", landmark: "", city: "", state: "", pincode: "" });

/** Indian address form: 10-digit mobile, 6-digit PIN, state list (GST place of supply). */
export function AddressFields({ value, onChange, errors = {}, prefix, autofill = false }: { value: AddressValue; onChange: (v: AddressValue) => void; errors?: Record<string, string>; prefix: string; autofill?: boolean }) {
  const id = useId();
  const filled = usePinAutofill(autofill, value, onChange);
  const set = (k: keyof AddressValue) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => onChange({ ...value, [k]: e.target.value });
  const err = (k: string) => errors[`${prefix}.${k}`];
  const field = (k: keyof AddressValue, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}, optional = false, className = "") => (
    <div className={className}>
      <label htmlFor={`${id}-${k}`} className="field-label">{label}{optional && <span className="ml-1 font-normal text-muted">(optional)</span>}</label>
      <input id={`${id}-${k}`} className="input" value={value[k]} onChange={set(k)} aria-invalid={!!err(k)} aria-describedby={err(k) ? `${id}-${k}-e` : undefined} {...props} />
      {err(k) && <p id={`${id}-${k}-e`} className="field-error" role="alert">{err(k)}</p>}
    </div>
  );
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {field("fullName", "Full name", { autoComplete: "name", required: true, maxLength: 120 })}
      {field("phone", "Mobile number", { autoComplete: "tel", inputMode: "tel", required: true, placeholder: "10-digit mobile", maxLength: 16 })}
      {field("line1", "Flat / house no., building, street", { autoComplete: "address-line1", required: true, maxLength: 200 }, false, "sm:col-span-2")}
      {field("line2", "Area, locality", { autoComplete: "address-line2", maxLength: 200 }, true, "sm:col-span-2")}
      {field("landmark", "Landmark", { maxLength: 120 }, true)}
      {field("pincode", "PIN code", { autoComplete: "postal-code", inputMode: "numeric", required: true, maxLength: 6, pattern: "[1-9][0-9]{5}" })}
      {field("city", "City / town", { autoComplete: "address-level2", required: true, maxLength: 80 })}
      {filled && <p className="-mt-2 text-xs text-muted sm:col-span-2" role="status">{filled} filled from the PIN code — change {filled === "City and state" ? "them" : "it"} if needed.</p>}
      <div>
        <label htmlFor={`${id}-state`} className="field-label">State / UT</label>
        <select id={`${id}-state`} className="input" value={value.state} onChange={set("state")} required autoComplete="address-level1" aria-invalid={!!err("state")}>
          <option value="">Select state</option>
          {STATE_NAMES.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        {err("state") && <p className="field-error" role="alert">{err("state")}</p>}
      </div>
    </div>
  );
}

/**
 * Fills city and state when a valid PIN is typed. Only fields that are empty — or still hold what
 * we filled last time — are changed, so the customer's own edits always win.
 */
function usePinAutofill(enabled: boolean, value: AddressValue, onChange: (v: AddressValue) => void) {
  const last = useRef<{ city: string; state: string }>({ city: "", state: "" });
  const latest = useRef({ value, onChange });
  useEffect(() => {
    latest.current = { value, onChange };
  });
  /** What the last autofill filled ("State", "City" or "City and state"), for the hint under the fields. */
  const [filled, setFilled] = useState<string | null>(null);
  const pin = /^[1-9]\d{5}$/.test(value.pincode) ? value.pincode : null;
  useEffect(() => {
    if (!enabled || !pin) return;
    let cancelled = false;
    const t = setTimeout(async () => {
      try {
        const r = await api<{ place: { city: string | null; state: string | null } | null }>(`/pincode?pin=${pin}&place=1`);
        const v = latest.current.value;
        if (cancelled || !r.place || v.pincode !== pin) return;
        const next = { ...v };
        let changed = false;
        if (r.place.city && (!v.city.trim() || v.city === last.current.city)) { next.city = r.place.city; changed = true; }
        if (r.place.state && (!v.state || v.state === last.current.state)) { next.state = r.place.state; changed = true; }
        last.current = { city: r.place.city ?? last.current.city, state: r.place.state ?? last.current.state };
        if (changed && (next.city !== v.city || next.state !== v.state)) {
          latest.current.onChange(next);
          const city = next.city !== v.city, state = next.state !== v.state;
          setFilled(city && state ? "City and state" : city ? "City" : "State");
        }
      } catch {
        /* autofill is a convenience — typing still works */
      }
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [enabled, pin]);
  return filled;
}
