import { describe, expect, it } from "vitest";
import { settingsSchemas } from "./settings-schema";
import { chatText, faqJsonLd, mergeFaqs, mobileKey, normaliseOrderNumber, trustBadges, waLink } from "./support";

describe("WhatsApp chat button", () => {
  const fallback = "Hi, I have a question.";
  it("fills the product or order into the message", () => {
    expect(chatText("About {{product}}: {{link}}", { product: "Moon Lamp", link: "https://shop.example/products/moon" }, fallback)).toBe("About Moon Lamp: https://shop.example/products/moon");
    expect(chatText("My order {{order_number}}", { order_number: "SO-261218-AB12C" }, fallback)).toBe("My order SO-261218-AB12C");
  });
  it("falls back to the greeting when the custom text is broken", () => {
    expect(chatText("About {{nope}}", { product: "x" }, fallback)).toBe(fallback);
    expect(chatText("About {{product}", { product: "x" }, fallback)).toBe(fallback);
    expect(chatText("", {}, fallback)).toBe(fallback);
    expect(chatText("{{product}}", {}, fallback)).toBe(fallback);
  });
  it("builds a wa.me link with the text encoded", () => {
    expect(waLink("+91 91405 21406", "Hi & <b>")).toBe("https://wa.me/919140521406?text=Hi%20%26%20%3Cb%3E");
    expect(waLink("123", "x")).toBeNull();
    expect(waLink(null, "x")).toBeNull();
  });
});

describe("trust badges", () => {
  const s = settingsSchemas.support.parse({});
  it("are on with sensible defaults", () => {
    expect(trustBadges(s).map((b) => b.key)).toEqual(["made", "secure", "returns", "invoice"]);
  });
  it("hide empty badges or all when switched off", () => {
    expect(trustBadges({ ...s, badgeReturns: "  " }).map((b) => b.key)).toEqual(["made", "secure", "invoice"]);
    expect(trustBadges({ ...s, trustBadgesEnabled: false })).toEqual([]);
  });
  it("limit the text length", () => {
    expect(() => settingsSchemas.support.parse({ badgeMadeIn: "x".repeat(81) })).toThrow();
  });
});

describe("product FAQs", () => {
  const f = (id: string, question: string, scope: "product" | "category" = "product") => ({ id, question, answer: "a", scope });
  it("puts product questions first and drops repeats from the category", () => {
    const out = mergeFaqs([f("1", "Can I use it outdoors?")], [f("2", "can i use it outdoors", "category"), f("3", "How do I clean it?", "category")]);
    expect(out.map((x) => x.id)).toEqual(["1", "3"]);
  });
  it("limits the list", () => {
    expect(mergeFaqs(Array.from({ length: 30 }, (_, i) => f(String(i), `Question ${i}?`)), [], 20)).toHaveLength(20);
  });
  it("makes FAQPage structured data", () => {
    expect(faqJsonLd([{ question: "Q?", answer: "A </script>" }])).toEqual({
      "@context": "https://schema.org", "@type": "FAQPage",
      mainEntity: [{ "@type": "Question", name: "Q?", acceptedAnswer: { "@type": "Answer", text: "A </script>" } }],
    });
  });
});

describe("track my order", () => {
  it("normalises order numbers", () => {
    expect(normaliseOrderNumber(" so-261218-ab12c ")).toBe("SO-261218-AB12C");
    expect(normaliseOrderNumber("SO 261218 AB12C")).toBe("SO-261218-AB12C");
    expect(normaliseOrderNumber("SO-26121-AB12C")).toBeNull();
    expect(normaliseOrderNumber("'; drop table")).toBeNull();
  });
  it("compares the last 10 digits of an Indian mobile", () => {
    expect(mobileKey("+91 98765-43210")).toBe("9876543210");
    expect(mobileKey("09876543210")).toBe("9876543210");
    expect(mobileKey("12345")).toBeNull();
    expect(mobileKey("1234567890")).toBeNull();
  });
});
