import { describe, expect, it } from "vitest";
import { buildEvent, envelope, parseDsn, scrub, scrubUrl } from "@/lib/monitoring";
import { feedXml, isValidGtin, shippingFor, xmlText, type FeedProduct } from "./feed";
import { pushMessage, validSubscription, webManifest } from "./pwa";
import { settingsSchemas } from "./settings-schema";

describe("Google Merchant feed", () => {
  const product = (over: Partial<FeedProduct> = {}): FeedProduct => ({
    id: "p1", slug: "moon-lamp", name: "Moon Lamp & <Stand>", description: "<p>Glows</p> softly", images: ["https://cdn.example/1.jpg", "https://cdn.example/2.jpg"],
    category: "Home > Lamps", material: "PLA",
    variants: [
      { id: "v1", sku: "ML-WHT", title: "White", options: { Colour: "White", Size: "M" }, price: 1299, salePrice: 999, available: true, weightG: 250, gtin: null },
      { id: "v2", sku: "ML-BLK", title: "Black", options: { Colour: "Black" }, price: 1299, salePrice: null, available: false, weightG: null, gtin: "4006381333931" },
    ],
    ...over,
  });
  const opts = { shopUrl: (p: string) => `https://shop.example${p}`, brand: "3D PRINTMONK", googleCategory: "Home & Garden > Lighting", title: "3D PRINTMONK Shop", shipping: { label: "Standard", rate: 79, freeAbove: 999 } };
  const xml = feedXml([product()], opts);
  it("writes one item per variant with the required fields", () => {
    expect(xml.match(/<item>/g)).toHaveLength(2);
    expect(xml).toContain("<g:id>ML-WHT</g:id>");
    expect(xml).toContain("<g:price>1299.00 INR</g:price>");
    expect(xml).toContain("<g:sale_price>999.00 INR</g:sale_price>");
    expect(xml).toContain("<g:availability>out_of_stock</g:availability>");
    expect(xml).toContain("<g:condition>new</g:condition>");
    expect(xml).toContain("<g:item_group_id>p1</g:item_group_id>");
    expect(xml).toContain("<g:color>White</g:color>");
    expect(xml).toContain("<g:additional_image_link>https://cdn.example/2.jpg</g:additional_image_link>");
    expect(xml).toContain("<g:link>https://shop.example/products/moon-lamp?variant=v1</g:link>");
  });
  it("uses a valid GTIN, otherwise says there is none", () => {
    expect(xml).toContain("<g:gtin>4006381333931</g:gtin>");
    expect(xml.split("<item>")[1]).toContain("<g:identifier_exists>no</g:identifier_exists>");
    expect(isValidGtin("4006381333931")).toBe(true);
    expect(isValidGtin("4006381333932")).toBe(false);
    expect(isValidGtin("12345")).toBe(false);
  });
  it("escapes text and strips HTML", () => {
    expect(xml).toContain("<g:title>Moon Lamp &amp; &lt;Stand&gt; — White</g:title>");
    expect(xml).toContain("<g:description>Glows softly</g:description>");
    expect(xmlText("a\u0001b <script>x</script> & \"q\"", 100, true)).toBe("ab x &amp; &quot;q&quot;");
    expect(xmlText("a <b>", 100)).toBe("a &lt;b&gt;");
  });
  it("prices shipping per item, free over the threshold", () => {
    expect(shippingFor(999, opts.shipping)).toBe(0);
    expect(shippingFor(500, opts.shipping)).toBe(79);
    expect(xml).toContain("<g:shipping><g:country>IN</g:country><g:service>Standard</g:service><g:price>0.00 INR</g:price></g:shipping>");
  });
  it("lists a single-variant product without a group or variant link", () => {
    const one = feedXml([product({ variants: [product().variants[0]] })], opts);
    expect(one).not.toContain("item_group_id");
    expect(one).toContain("<g:link>https://shop.example/products/moon-lamp</g:link>");
  });
  it("is off by default", () => {
    expect(settingsSchemas.app.parse({}).googleFeedEnabled).toBe(false);
  });
});

describe("installable app and push", () => {
  it("builds the manifest inside the shop's scope", () => {
    const m = webManifest({ name: "3D PRINTMONK Shop", shortName: "PRINTMONK", startUrl: "/shop", scope: "/shop", iconBase: "/shop-icons" });
    expect(m).toMatchObject({ display: "standalone", start_url: "/shop?source=pwa", scope: "/shop" });
    expect(m.icons.some((i) => i.purpose === "maskable" && i.sizes === "512x512")).toBe(true);
  });
  it("words each order update", () => {
    expect(pushMessage("order_shipped", "SO-1", { courier: "Delhivery" })).toEqual({ title: "Shipped", body: "Order SO-1 is on its way with Delhivery." });
    expect(pushMessage("order_delivered", "SO-1").title).toBe("Delivered");
  });
  it("accepts only real push subscriptions", () => {
    const ok = { endpoint: "https://fcm.googleapis.com/fcm/send/abc", keys: { p256dh: "B".repeat(87), auth: "A".repeat(22) } };
    expect(validSubscription(ok)).toEqual({ endpoint: ok.endpoint, p256dh: ok.keys.p256dh, auth: ok.keys.auth });
    expect(validSubscription({ ...ok, endpoint: "http://fcm.googleapis.com/x" })).toBeNull();
    expect(validSubscription({ ...ok, endpoint: "https://127.0.0.1/x" })).toBeNull();
    expect(validSubscription({ ...ok, endpoint: "https://localhost/x" })).toBeNull();
    expect(validSubscription({ ...ok, keys: { p256dh: "x", auth: "y" } })).toBeNull();
    expect(validSubscription(null)).toBeNull();
  });
  it("is offered by default only once the VAPID keys are set (setting on)", () => {
    expect(settingsSchemas.app.parse({}).pushEnabled).toBe(true);
  });
});

describe("error monitoring", () => {
  it("parses a DSN", () => {
    expect(parseDsn("https://abc123@o42.ingest.sentry.io/4507")).toMatchObject({ publicKey: "abc123", projectId: "4507", envelopeUrl: "https://o42.ingest.sentry.io/api/4507/envelope/" });
    expect(parseDsn("http://abc@x.io/1")).toBeNull();
    expect(parseDsn("https://x.io/1")).toBeNull();
    expect(parseDsn("")).toBeNull();
  });
  it("strips personal data and secrets", () => {
    expect(scrub("failed for asha.rao@example.com +91 98765 43210 and 9876543210")).toBe("failed for [email] [phone] and [phone]");
    expect(scrub("GET /order/SO-1?key=abcDEF123&x=1 Bearer eyJhbGciOiJIUzI1")).toBe("GET /order/SO-1?key=[redacted]&x=1 Bearer [redacted]");
    expect(scrubUrl("https://shop.example/order/SO-1?key=secret#x")).toBe("/order/SO-1");
    expect(scrubUrl("/confirm/AbCdEf123456789012345")).toBe("/confirm/[token]");
    expect(scrubUrl("/review/tok123/extra")).toBe("/review/[token]/extra");
  });
  it("builds an event with no user, cookies or headers", () => {
    const err = new Error("boom for x@y.com");
    const ev = buildEvent({ name: err.name, message: err.message, stack: err.stack, source: "server", kind: "route", route: "/shop/api/x", path: "/shop/api/x?token=1", method: "POST" }, "0".repeat(32));
    const s = JSON.stringify(ev);
    expect(ev.exception.values[0].value).toBe("boom for [email]");
    expect(ev.request).toEqual({ url: "/shop/api/x", method: "POST" });
    expect(s).not.toMatch(/"user"|cookies|headers|ip_address|token=1/);
    const env = envelope(parseDsn("https://k@o1.ingest.sentry.io/2")!, ev).split("\n");
    expect(JSON.parse(env[0]).event_id).toBe("0".repeat(32));
    expect(JSON.parse(env[1])).toEqual({ type: "event" });
  });
});
