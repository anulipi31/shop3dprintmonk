/**
 * Field definitions for the admin settings and homepage forms. Shared by the admin server pages
 * and the client form components, so this module must not be marked "use client".
 */
import type { SettingsSection } from "@/shop/lib/settings-schema";

export type FieldDef = { key: string; label: string; type?: "text" | "number" | "bool" | "textarea" | "list"; hint?: string };

export const SETTINGS_SECTIONS: { section: SettingsSection; title: string; fields: FieldDef[] }[] = [
  {
    section: "store", title: "Store & business details",
    fields: [
      { key: "name", label: "Store name" }, { key: "legalName", label: "Registered business name", hint: "Printed on GST invoices" }, { key: "logoUrl", label: "Logo URL (optional)" },
      { key: "email", label: "Store email" }, { key: "supportEmail", label: "Customer support email", hint: "Reply-to address on customer emails" }, { key: "phone", label: "Phone" }, { key: "whatsapp", label: "WhatsApp number (digits)" },
      { key: "addressLine", label: "Address" }, { key: "city", label: "City" }, { key: "state", label: "State", hint: "Decides CGST+SGST vs IGST" }, { key: "pincode", label: "PIN code" },
      { key: "gstin", label: "GSTIN" }, { key: "pan", label: "PAN" }, { key: "invoicePrefix", label: "Invoice number prefix", hint: "Capital letters/numbers, e.g. PM → PM/2026-27/00001" }, { key: "instagram", label: "Instagram URL" },
    ],
  },
  { section: "tax", title: "Tax (GST)", fields: [{ key: "pricesIncludeTax", label: "Product prices include GST", type: "bool" }, { key: "defaultGstRate", label: "Default GST rate %", type: "number" }, { key: "shippingGstRate", label: "GST on shipping / COD fee %", type: "number" }, { key: "enableGstInvoice", label: "Issue GST invoices and collect GSTIN at checkout", type: "bool" }] },
  {
    section: "payments", title: "Payments",
    fields: [{ key: "razorpayEnabled", label: "Online payments (Razorpay: UPI, cards, net banking, wallets)", type: "bool" }, { key: "codEnabled", label: "Cash on delivery", type: "bool" }, { key: "codFee", label: "COD fee ₹", type: "number" }, { key: "codMaxOrderValue", label: "COD maximum order value ₹ (0 = no limit)", type: "number" }, { key: "partialCodEnabled", label: "Partial cash on delivery (part paid online, rest in cash on delivery)", type: "bool" }, { key: "partialCodAdvancePercent", label: "Partial COD: advance paid online % (10–90)", type: "number", hint: "Works even when full cash on delivery is off. Needs online payments; personalised items stay prepaid." }, { key: "pendingPaymentMinutes", label: "Hold stock for unpaid orders (minutes)", type: "number" }],
  },
  {
    section: "shipping", title: "Shipping",
    fields: [{ key: "processingDays", label: "Processing days before dispatch", type: "number" }, { key: "serviceablePrefixes", label: "Serviceable PIN prefixes", type: "list", hint: "Comma separated, empty = all India" }, { key: "blockedPincodes", label: "Blocked PIN codes", type: "list" }, { key: "localPrefixes", label: "Local (fast) PIN prefixes", type: "list" }, { key: "localMaxDays", label: "Local max delivery days", type: "number" }, { key: "provider", label: "Shipping provider", hint: "manual or shiprocket (needs SHIPROCKET_* variables)" }],
  },
  {
    section: "storefront", title: "Storefront features",
    fields: [
      { key: "bundlesEnabled", label: "“Frequently bought together” bundles and their discounts (set them up in Admin → Bundles)", type: "bool" },
      { key: "bundlesStackWithCoupons", label: "Let coupons stack with bundle discounts (off: the bigger discount is used)", type: "bool" },
      { key: "personalisationPreview", label: "Live personalisation preview on the product photo", type: "bool" },
      { key: "recentlyViewed", label: "“Recently viewed” products (stored on the customer's device)", type: "bool" },
      { key: "alsoBought", label: "“Customers also bought” on product pages", type: "bool" },
      { key: "giftFinderEnabled", label: "Gift finder page (/gift-finder)", type: "bool" },
      { key: "giftRecipients", label: "Gift finder: recipients", type: "list", hint: "Comma separated. Tag products with these in the product editor." },
      { key: "giftOccasions", label: "Gift finder: occasions", type: "list", hint: "Comma separated" },
      { key: "bulkTiersEnabled", label: "Bulk / B2B quantity discounts (tiers set per product or variant in the product editor)", type: "bool" },
      { key: "bulkQuoteMinQty", label: "Show “Request bulk quote” from this quantity (0 = never)", type: "number", hint: "Products can set their own quantity." },
      { key: "customPrintEnabled", label: "Custom print: upload a 3D model and buy it (/custom-print, prepaid only)", type: "bool" },
      { key: "customPrintColours", label: "Custom print: colours offered", type: "list", hint: "Comma separated" },
      { key: "payLinksEnabled", label: "Pay links for approved quotes (/pay/…, create them in Admin → Pay links)", type: "bool" },
    ],
  },
  { section: "notifications", title: "Email notifications", fields: [{ key: "adminEmails", label: "Team inboxes for new orders", type: "list", hint: "Comma separated; empty = BUSINESS_NOTIFICATION_EMAIL" }, { key: "notifyOnNewOrder", label: "Email the team on every new order", type: "bool" }, { key: "notifyOnLowStock", label: "Email the team about low stock", type: "bool" }, { key: "customerEmails", label: "Send order emails to customers", type: "bool" }] },
  { section: "policies", title: "Policies", fields: [{ key: "returns", label: "Returns & refunds", type: "textarea" }, { key: "shipping", label: "Shipping policy", type: "textarea" }, { key: "terms", label: "Terms & conditions", type: "textarea" }, { key: "privacy", label: "Privacy policy", type: "textarea" }] },
];

export const HOMEPAGE_FIELDS: FieldDef[] = [
  { key: "showCategories", label: "Category tiles", type: "bool" }, { key: "showFeatured", label: "Featured products", type: "bool" }, { key: "featuredTitle", label: "Featured section title" },
  { key: "showPromos", label: "Promo tiles", type: "bool" }, { key: "showBestsellers", label: "Bestsellers", type: "bool" }, { key: "showCollections", label: "Featured collections", type: "bool" },
  { key: "showNewArrivals", label: "New arrivals", type: "bool" }, { key: "showNewsletter", label: "Newsletter sign-up", type: "bool" }, { key: "newsletterTitle", label: "Newsletter title" }, { key: "newsletterText", label: "Newsletter text", type: "textarea" },
];

