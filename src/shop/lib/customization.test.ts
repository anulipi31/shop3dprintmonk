import { describe, expect, it } from "vitest";
import { resolveCustomization, unengravableChars } from "./customization";
import type { CustomizationOption } from "./types";
import { esc } from "@/lib/email";

const opts: CustomizationOption[] = [{ id: "text", type: "text", label: "Engraving", required: true, maxLength: 40, priceDelta: 0 } as CustomizationOption];

describe("engraving text", () => {
  it("refuses < and > with a field error instead of silently removing them", () => {
    const r = resolveCustomization(opts, { text: '<b>Hi</b> & "Mom"' });
    expect(r).toEqual({ ok: false, error: "These characters can't be engraved: < >", field: "text" });
  });

  it("names only the characters actually used", () => {
    const r = resolveCustomization(opts, { text: "I <3 you" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe("These characters can't be engraved: <");
  });

  it("keeps everything else exactly as typed (& and quotes included)", () => {
    const r = resolveCustomization(opts, { text: '  Hi & "Mom" — 100% ✓ ' });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.value.text).toBe('Hi & "Mom" — 100% ✓');
      expect(r.labels[0].value).toBe('Hi & "Mom" — 100% ✓');
    }
  });

  it("drops invisible control characters", () => {
    const r = resolveCustomization(opts, { text: "Hi\u0000\u0007 there\n" });
    expect(r.ok && r.value.text).toBe("Hi there");
  });

  it("is still HTML-escaped where it is rendered into emails / invoices", () => {
    expect(esc('Hi & "Mom"')).toBe("Hi &amp; &quot;Mom&quot;");
    expect(unengravableChars("plain")).toEqual([]);
  });
});
