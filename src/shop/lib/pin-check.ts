import { PINCODE_RE } from "./india";

/**
 * State for the product page's "check delivery to your PIN code" box. Any edit or failed
 * validation clears the previous result, and a slow response for an older PIN is ignored, so the
 * box never shows delivery dates for a PIN other than the one in the input.
 */
export type PinResult = { serviceable: boolean; message: string; cod: boolean; options: { id: string; label: string; eta: string }[] };
export type PinCheckState = { pin: string; busy: boolean; requested: string | null; result: PinResult | null; error: string | null };
export type PinCheckAction =
  | { type: "input"; value: string }
  | { type: "submit" }
  | { type: "resolved"; pin: string; result: PinResult }
  | { type: "failed"; pin: string; error: string };

export const initialPinCheck: PinCheckState = { pin: "", busy: false, requested: null, result: null, error: null };

export function pinCheckReducer(s: PinCheckState, a: PinCheckAction): PinCheckState {
  switch (a.type) {
    case "input": {
      const pin = a.value.replace(/\D/g, "").slice(0, 6);
      return pin === s.pin ? s : { pin, busy: false, requested: null, result: null, error: null };
    }
    case "submit":
      if (!PINCODE_RE.test(s.pin)) return { ...s, busy: false, requested: null, result: null, error: "Enter a valid 6-digit PIN code" };
      return { ...s, busy: true, requested: s.pin, result: null, error: null };
    case "resolved":
      return a.pin === s.requested && a.pin === s.pin ? { ...s, busy: false, result: a.result, error: null } : s;
    case "failed":
      return a.pin === s.requested && a.pin === s.pin ? { ...s, busy: false, result: null, error: a.error } : s;
  }
}
