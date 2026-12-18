import { describe, expect, it } from "vitest";
import { initialPinCheck, pinCheckReducer as r, type PinCheckState, type PinResult } from "./pin-check";

const ok: PinResult = { serviceable: true, message: "Delivery available", cod: true, options: [{ id: "standard", label: "Standard", eta: "Sat, 26 Dec" }] };
const checked = (pin: string): PinCheckState => r(r(r(initialPinCheck, { type: "input", value: pin }), { type: "submit" }), { type: "resolved", pin, result: ok });

describe("product page PIN checker", () => {
  it("shows the result for the checked PIN", () => {
    expect(checked("110030").result).toEqual(ok);
  });

  it("clears the previous result when an invalid PIN is submitted (110030 → 000000)", () => {
    const s = r(r(checked("110030"), { type: "input", value: "000000" }), { type: "submit" });
    expect(s.error).toBe("Enter a valid 6-digit PIN code");
    expect(s.result).toBeNull();
  });

  it("clears the previous result as soon as the input changes", () => {
    const s = r(checked("110030"), { type: "input", value: "11003" });
    expect(s.result).toBeNull();
    expect(s.error).toBeNull();
  });

  it("ignores a late response for a PIN that is no longer in the box", () => {
    let s = r(r(initialPinCheck, { type: "input", value: "110030" }), { type: "submit" });
    s = r(s, { type: "input", value: "400001" });
    s = r(s, { type: "resolved", pin: "110030", result: ok });
    expect(s.result).toBeNull();
    expect(s.pin).toBe("400001");
  });

  it("keeps only digits, at most six", () => {
    expect(r(initialPinCheck, { type: "input", value: "11-00 30 9" }).pin).toBe("110030");
  });
});
