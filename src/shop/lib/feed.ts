/**
 * Google Merchant Center product feed (Phase 8): RSS 2.0 with the g: namespace, one <item> per
 * active variant of every published product. Pure functions, so the output is unit-tested.
 */

/** GTIN-8/12/13/14 with a valid check digit. */
export function isValidGtin(raw: string): boolean {
  if (!/^(\d{8}|\d{12,14})$/.test(raw)) return false;
  const d = raw.split("").map(Number);
  const check = d.pop()!;
  const sum = d.reverse().reduce((s, n, i) => s + n * (i % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === check;
}

/** XML text: escaped, control characters removed, trimmed to `max` characters (HTML tags removed when `stripTags`). */
export function xmlText(v: unknown, max = 5000, stripTags = false): string {
  let s = String(v ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "");
  if (stripTags) s = s.replace(/<[^>]*>/g, " ");
  s = s
    .replace(/\s+/g, " ")
    .trim();
  const cut = [...s].slice(0, max).join("");
  return cut.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}

export const money = (n: number) => `${Math.max(0, n).toFixed(2)} INR`;

export type FeedVariant = { id: string; sku: string; title: string; options: Record<string, string>; price: number; salePrice: number | null; available: boolean; weightG: number | null; gtin: string | null };
export type FeedProduct = {
  id: string; slug: string; name: string; description: string | null; images: string[]; category: string | null; material: string | null; variants: FeedVariant[];
};
export type FeedOptions = {
  shopUrl: (path: string) => string; brand: string; googleCategory: string; title: string;
  shipping: { label: string; rate: number; freeAbove: number | null } | null;
};

const opt = (o: Record<string, string>, ...keys: string[]) => {
  for (const k of keys) for (const [name, v] of Object.entries(o)) if (name.toLowerCase() === k && v) return v;
  return null;
};

/** Shipping price for one unit of this item: free at or above the free-shipping threshold. */
export const shippingFor = (price: number, s: FeedOptions["shipping"]) => (!s ? null : s.freeAbove != null && price >= s.freeAbove ? 0 : s.rate);

export function feedXml(products: FeedProduct[], o: FeedOptions): string {
  const items: string[] = [];
  for (const p of products) {
    const multi = p.variants.length > 1;
    for (const v of p.variants) {
      const price = v.price;
      const sale = v.salePrice != null && v.salePrice < price ? v.salePrice : null;
      const link = o.shopUrl(`/products/${p.slug}${multi ? `?variant=${encodeURIComponent(v.id)}` : ""}`);
      const ship = shippingFor(sale ?? price, o.shipping);
      const f: [string, string | null][] = [
        ["g:id", v.sku],
        ["g:title", `${p.name}${multi && v.title && v.title !== "Default" ? ` — ${v.title}` : ""}`],
        ["g:description", p.description || p.name],
        ["g:link", link],
        ["g:image_link", p.images[0] ?? null],
        ["g:availability", v.available ? "in_stock" : "out_of_stock"],
        ["g:price", money(price)],
        ["g:sale_price", sale != null ? money(sale) : null],
        ["g:brand", o.brand],
        ["g:condition", "new"],
        ["g:mpn", v.sku],
        ["g:gtin", v.gtin && isValidGtin(v.gtin) ? v.gtin : null],
        // Made-to-order prints have no barcode: tell Google instead of leaving it to guess.
        ["g:identifier_exists", v.gtin && isValidGtin(v.gtin) ? null : "no"],
        ["g:item_group_id", multi ? p.id : null],
        ["g:google_product_category", o.googleCategory || null],
        ["g:product_type", p.category],
        ["g:material", p.material],
        ["g:color", opt(v.options, "colour", "color")],
        ["g:size", opt(v.options, "size")],
        ["g:shipping_weight", v.weightG ? `${Math.round(v.weightG)} g` : null],
      ];
      const lines = f.filter(([, val]) => val != null && val !== "").map(([k, val]) => `      <${k}>${xmlText(val, k === "g:title" ? 150 : k === "g:description" ? 5000 : 2000, k === "g:description")}</${k}>`);
      for (const extra of p.images.slice(1, 11)) lines.push(`      <g:additional_image_link>${xmlText(extra, 2000)}</g:additional_image_link>`);
      if (ship != null) lines.push(`      <g:shipping><g:country>IN</g:country><g:service>${xmlText(o.shipping!.label, 100)}</g:service><g:price>${money(ship)}</g:price></g:shipping>`);
      items.push(`    <item>\n${lines.join("\n")}\n    </item>`);
    }
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">
  <channel>
    <title>${xmlText(o.title, 150)}</title>
    <link>${xmlText(o.shopUrl("/"))}</link>
    <description>${xmlText(`${o.title} product feed`)}</description>
${items.join("\n")}
  </channel>
</rss>
`;
}
