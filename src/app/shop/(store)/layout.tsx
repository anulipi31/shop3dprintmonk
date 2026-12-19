import type { Metadata, Viewport } from "next";
import { CartDrawer } from "@/shop/components/CartDrawer";
import { ShopFooter } from "@/shop/components/ShopFooter";
import { ShopHeader, type NavCategory } from "@/shop/components/ShopHeader";
import { ShopProvider } from "@/shop/components/ShopProvider";
import { ChatButton } from "@/shop/components/ChatButton";
import { PwaRegister } from "@/shop/components/PwaRegister";
import { ErrorReporter } from "@/shop/components/ErrorReporter";
import { JsonLd } from "@/components/ui/JsonLd";
import { SHOP_URL, shopHref, shopUrl } from "@/shop/config";
import { getBanners, getCategories } from "@/shop/server/catalog";
import { getSettings } from "@/shop/server/settings";
import { onlinePaymentsAvailable } from "@/shop/server/env";
import { Notice } from "@/shop/components/ui";
import { shopConfigured } from "@/shop/server/db";

export const metadata: Metadata = {
  title: { default: "3D PRINTMONK Shop — 3D printed products made in India", template: "%s | 3D PRINTMONK Shop" },
  description: "Shop 3D printed planters, lamps, desk organisers, toys, miniatures and personalised gifts — printed to order in Delhi and delivered across India.",
  alternates: { canonical: SHOP_URL },
  // Phase 8: installable shop.
  manifest: shopHref("/manifest.webmanifest"),
  appleWebApp: { capable: true, title: "PRINTMONK", statusBarStyle: "black-translucent" },
};

export const viewport: Viewport = { themeColor: "#0c0806" };

export default async function StoreLayout({ children }: { children: React.ReactNode }) {
  const [tree, settings, banners] = await Promise.all([getCategories(), getSettings(), getBanners()]);
  const categories: NavCategory[] = tree.map((c) => ({ slug: c.slug, name: c.name, children: c.children.map((k) => ({ slug: k.slug, name: k.name })) }));
  const strip = banners.find((b) => b.placement === "strip")?.title ?? null;
  return (
    <ShopProvider>
      {/* Phase 6: tells the cookie banner and the event helper that first-party analytics is on. */}
      {settings.production.analyticsEnabled && <meta name="pm-first-party-analytics" content="on" />}
      <ShopHeader categories={categories} strip={strip} />
      {!shopConfigured() && (
        <div className="container-x pt-4">
          <Notice tone="warning">
            <strong>Shop setup required:</strong> connect Supabase and run <code>supabase/shop-schema.sql</code> to load products. See README → Shop.
          </Notice>
        </div>
      )}
      <main id="main" className="min-h-[60vh]">{children}</main>
      <ShopFooter settings={settings} categories={categories} onlinePay={onlinePaymentsAvailable(settings)} />
      <PwaRegister />
      <ErrorReporter />
      {settings.support.chatEnabled && settings.store.whatsapp && (
        <ChatButton number={settings.store.whatsapp} messages={{ general: settings.support.chatMessage, product: settings.support.chatProductMessage, order: settings.support.chatOrderMessage }} />
      )}
      <CartDrawer />
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "WebSite",
          name: settings.store.name,
          url: SHOP_URL,
          potentialAction: { "@type": "SearchAction", target: `${shopUrl("/products")}?q={search_term_string}`, "query-input": "required name=search_term_string" },
        }}
      />
    </ShopProvider>
  );
}
