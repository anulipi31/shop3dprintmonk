import { describe, expect, it } from "vitest";
import { giftQs, matchesGift, parseGiftParams } from "./gift-finder";
import { isVideoUrl, sniffVideo, VIDEO_MAX_BYTES, VIDEO_PATH_RE, videoExtension } from "./media";
import { DEFAULT_PREVIEW, fitText, parsePreview } from "./preview";
import { parseRecent, pushRecent, RECENT_MAX } from "./recently-viewed";
import { formatDims, sizeRows } from "./sizes";
import { isColourAxis, parseSwatches, swatchStyle } from "./swatches";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

describe("live personalisation preview", () => {
  it("rejects junk and clamps values into the photo", () => {
    expect(parsePreview(null)).toBeUndefined();
    expect(parsePreview("x")).toBeUndefined();
    const p = parsePreview({ image: 3.7, x: 90, y: -5, w: 50, h: 500, font: "comic", color: "red", maxSize: 900 })!;
    expect(p).toMatchObject({ image: 3, x: 90, y: 0, w: 10, h: 100, font: "sans", color: DEFAULT_PREVIEW.color, maxSize: 50 });
  });
  it("keeps a valid config (colour lower-cased)", () => {
    expect(parsePreview({ ...DEFAULT_PREVIEW, font: "script", color: "#AABBCC" })).toEqual({ ...DEFAULT_PREVIEW, font: "script", color: "#aabbcc" });
  });
  it("shrinks long text to the box and never exceeds max size or box height", () => {
    const p = { ...DEFAULT_PREVIEW, w: 60, h: 20, maxSize: 12 };
    expect(fitText("Al", p).size).toBe(12);
    const long = fitText("Aarav & Ananya Forever", p);
    expect(long.size).toBeLessThan(12);
    expect(long.squeeze).toBe(false);
    expect(fitText("Hi", { ...p, h: 5 }).size).toBeLessThanOrEqual(4.5);
    expect(fitText("x".repeat(200), p)).toEqual({ size: 1.5, squeeze: true });
  });
});

describe("colour swatches", () => {
  it("recognises colour axes", () => {
    expect(isColourAxis("Colour")).toBe(true);
    expect(isColourAxis("Filament color")).toBe(true);
    expect(isColourAxis("Size")).toBe(false);
  });
  it("keeps only hex colours and our own storage images", () => {
    const s = parseSwatches({ Red: { hex: "#FF0000" }, Bad: { hex: "red" }, Ext: { imageUrl: "https://evil.example/x.png" }, "": { hex: "#000000" }, list: [] });
    expect(s).toEqual({ Red: { hex: "#ff0000" } });
    expect(parseSwatches([1, 2])).toEqual({});
  });
  it("admin swatch beats the built-in names; unknown names get none", () => {
    expect(swatchStyle("Black", { Black: { hex: "#123456" } })).toEqual({ background: "#123456" });
    expect(swatchStyle("Black", {})?.background).toBeTruthy();
    expect(swatchStyle("White on black", {})).toEqual(swatchStyle("White", {}));
    expect(swatchStyle("Rainbow", {})?.background).toContain("gradient");
    expect(swatchStyle("Unicorn sparkle", {})).toBeNull();
  });
});

describe("recently viewed (device only)", () => {
  it("parses safely", () => {
    expect(parseRecent(null)).toEqual([]);
    expect(parseRecent("{bad json")).toEqual([]);
    expect(parseRecent(JSON.stringify({ a: 1 }))).toEqual([]);
    expect(parseRecent(JSON.stringify([id(1), "<script>", id(1), 5, id(2)]))).toEqual([id(1), id(2)]);
  });
  it("moves the product to the front and keeps the last 12", () => {
    let list: string[] = [];
    for (let n = 1; n <= 15; n++) list = pushRecent(list, id(n));
    expect(list).toHaveLength(RECENT_MAX);
    expect(list[0]).toBe(id(15));
    list = pushRecent(list, id(10));
    expect(list[0]).toBe(id(10));
    expect(list.filter((x) => x === id(10))).toHaveLength(1);
    expect(pushRecent(list, "not-an-id")).toEqual(list);
  });
});

describe("gift finder", () => {
  const lists = { recipients: ["Him", "Her", "Kids"], occasions: ["Birthday", "Diwali"] };
  it("accepts only the admin's values and known budgets", () => {
    expect(parseGiftParams({ for: "her", occasion: "DIWALI", budget: "500-1000" }, lists)).toMatchObject({ recipient: "Her", occasion: "Diwali", budget: { id: "500-1000", min: 500, max: 1000 } });
    expect(parseGiftParams({ for: "<b>x</b>", occasion: ["Birthday", "x"], budget: "free" }, lists)).toEqual({ recipient: null, occasion: "Birthday", budget: null });
  });
  it("matches tags; untagged products never show", () => {
    expect(matchesGift({ recipients: ["Her"], occasions: ["Birthday"] }, { recipient: "Her", occasion: null })).toBe(true);
    expect(matchesGift({ recipients: ["Her"], occasions: ["Birthday"] }, { recipient: "Him", occasion: null })).toBe(false);
    expect(matchesGift({ recipients: [], occasions: ["Diwali"] }, { recipient: null, occasion: "diwali" })).toBe(true);
    expect(matchesGift({ recipients: [], occasions: [] }, { recipient: null, occasion: null })).toBe(false);
  });
  it("builds filter links", () => {
    expect(giftQs({})).toBe("");
    expect(giftQs({ recipient: "Pet lovers", budget: "under-500" })).toBe("?for=Pet+lovers&budget=under-500");
  });
});

describe("product videos", () => {
  it("allows MP4/WebM only, with a size limit", () => {
    expect(videoExtension("clip.MP4")).toBe("mp4");
    expect(videoExtension("clip.webm")).toBe("webm");
    expect(videoExtension("clip.mov")).toBeNull();
    expect(VIDEO_MAX_BYTES).toBe(40 * 1024 * 1024);
    expect(isVideoUrl("https://x.supabase.co/storage/v1/object/public/shop-media/videos/2026/a.webm")).toBe(true);
    expect(isVideoUrl("https://x/a.jpg")).toBe(false);
  });
  it("sniffs the real file type", () => {
    const mp4 = new Uint8Array([0, 0, 0, 0x20, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);
    const webm = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0, 0, 0, 0]);
    expect(sniffVideo("mp4", mp4)).toBe(true);
    expect(sniffVideo("webm", webm)).toBe(true);
    expect(sniffVideo("mp4", webm)).toBe(false);
    expect(sniffVideo("webm", new TextEncoder().encode("<html>hi</html>"))).toBe(false);
  });
  it("only confirms paths the server generated", () => {
    expect(VIDEO_PATH_RE.test(`videos/2026/${id(1)}.mp4`)).toBe(true);
    expect(VIDEO_PATH_RE.test(`videos/2026/../products/${id(1)}.mp4`)).toBe(false);
    expect(VIDEO_PATH_RE.test(`products/2026/${id(1)}.mp4`)).toBe(false);
  });
});

describe("size comparison", () => {
  it("formats dimensions", () => {
    expect(formatDims(null)).toBeNull();
    expect(formatDims({ length: 120, width: 80.5, height: null })).toBe("120 × 80.5 mm");
    expect(formatDims({ length: null, width: null, height: null })).toBeNull();
  });
  it("needs at least two sized variants", () => {
    const v = (n: number, l: number | null) => ({ id: id(n), title: `V${n}`, dimensionsMm: l ? { length: l, width: l, height: l } : null });
    expect(sizeRows([v(1, 50), v(2, null)])).toEqual([]);
    expect(sizeRows([v(1, 50), v(2, 100), v(3, null)]).map((r) => r.title)).toEqual(["V1", "V2"]);
  });
});
