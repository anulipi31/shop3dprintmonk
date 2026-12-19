import { describe, expect, it } from "vitest";
import { fitText, fontForChoice, isFontOption, parsePreview, photoForColour, previewColours } from "./preview";

describe("preview font from the shopper's font choice", () => {
  it("maps common style names", () => {
    expect(fontForChoice("Script")).toBe("script");
    expect(fontForChoice("Handwritten")).toBe("script");
    expect(fontForChoice("Stencil")).toBe("stencil");
    expect(fontForChoice("Clean sans")).toBe("sans");
    expect(fontForChoice("Sans serif")).toBe("sans");
    expect(fontForChoice("Classic serif")).toBe("serif");
    expect(fontForChoice("Typewriter")).toBe("mono");
    expect(fontForChoice("Bubble")).toBe("rounded");
  });
  it("unknown or empty keeps the admin's font", () => {
    expect(fontForChoice("Fancy 7")).toBeNull();
    expect(fontForChoice(undefined)).toBeNull();
  });
  it("recognises font options by their label", () => {
    expect(isFontOption("Font style")).toBe(true);
    expect(isFontOption("Font")).toBe(true);
    expect(isFontOption("Lettering")).toBe(true);
    expect(isFontOption("Colour")).toBe(false);
    expect(isFontOption("Gift wrap")).toBe(false);
  });
  it("stencil is a valid stored preview font and fits text", () => {
    const p = parsePreview({ font: "stencil", x: 10, y: 10, w: 80, h: 20 })!;
    expect(p.font).toBe("stencil");
    expect(fitText("VIVEK", p).size).toBeGreaterThan(0);
  });
});

describe("colour on the main photo", () => {
  const images = [{ alt: "Keychain, orange on black" }, { alt: null }, { alt: "Name keychain — White on Blue" }];
  it("finds the photo whose alt text names the colour", () => {
    expect(photoForColour(images, "White on Blue")).toBe(2);
    expect(photoForColour(images, "orange on black")).toBe(0);
    expect(photoForColour(images, "Black on White")).toBe(-1);
    expect(photoForColour(images, null)).toBe(-1);
  });
  it("recolours plate and lettering from 'A on B' when no photo shows that colour", () => {
    expect(previewColours("White on Blue", { defaultColour: "Orange on Black" })).toEqual({ plate: "#f7f7f5", text: "#2563eb" });
    expect(previewColours("Black on White", { defaultColour: "Orange on Black" })).toEqual({ plate: "#141414", text: "#f7f7f5" });
  });
  it("leaves the photo alone for its own colour, a tagged photo, or names it can't read", () => {
    const none = { plate: null, text: null };
    expect(previewColours("Orange on Black", { defaultColour: "orange on black" })).toEqual(none);
    expect(previewColours("White on Blue", { photoShowsColour: true })).toEqual(none);
    expect(previewColours("Red")).toEqual(none);
    expect(previewColours("Galaxy on Nebula")).toEqual(none);
    expect(previewColours(null)).toEqual(none);
  });
  it("understands two-word colour names", () => {
    expect(previewColours("Sky blue on Dark grey").plate).toBe("#2563eb");
  });
});
