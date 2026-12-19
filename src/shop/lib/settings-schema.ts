import { z } from "zod";

/**
 * Store settings, editable in /admin/settings and stored in the shop_settings table
 * (one row per section). Every field has a default so the shop works before
 * anything is configured. Shared by server and the admin form.
 */
const str = (d = "") => z.string().trim().max(2000).default(d);

export const storeSettingsSchema = z.object({
  name: str("3D PRINTMONK Shop"),
  legalName: str(""),
  logoUrl: z.string().trim().max(1000).nullable().default(null).refine((v) => !v || /^https:\/\/[^\s]+$/.test(v), "Use an https:// link"),
  email: str(""),
  supportEmail: str(""),
  phone: str(""),
  whatsapp: str(""),
  addressLine: str(""),
  city: str("New Delhi"),
  state: str("Delhi"),
  pincode: str(""),
  gstin: str(""),
  pan: str(""),
  invoicePrefix: z.string().trim().regex(/^[A-Z0-9-]{1,10}$/).default("PM"),
  instagram: str(""),
  currency: z.literal("INR").default("INR"),
});

export const taxSettingsSchema = z.object({
  /** Indian retail norm: listed prices already include GST. */
  pricesIncludeTax: z.boolean().default(true),
  /** Used when a product has no GST rate of its own. */
  defaultGstRate: z.number().min(0).max(28).default(18),
  /** GST charged on shipping & COD fees (follows the main supply; 18% is a safe default). */
  shippingGstRate: z.number().min(0).max(28).default(18),
  /** Show a GST breakdown and collect GSTIN at checkout. */
  enableGstInvoice: z.boolean().default(true),
});

export const shippingMethodSchema = z.object({
  id: z.string().regex(/^[a-z0-9_-]{1,30}$/),
  label: z.string().min(1).max(60),
  rate: z.number().min(0).max(100000),
  /** Order value (after discounts) at or above which this method is free. null = never free. */
  freeAbove: z.number().min(0).nullable().default(null),
  minDays: z.number().int().min(0).max(60),
  maxDays: z.number().int().min(0).max(90),
  enabled: z.boolean().default(true),
});

export const shippingSettingsSchema = z.object({
  methods: z.array(shippingMethodSchema).min(1).default([
    { id: "standard", label: "Standard delivery", rate: 79, freeAbove: 999, minDays: 4, maxDays: 7, enabled: true },
    { id: "express", label: "Express delivery", rate: 179, freeAbove: null, minDays: 2, maxDays: 3, enabled: true },
  ]),
  /** Days to print & pack before dispatch (added to delivery estimates; products can add lead time). */
  processingDays: z.number().int().min(0).max(30).default(1),
  /** Empty = deliver anywhere in India. Otherwise PIN codes must start with one of these prefixes. */
  serviceablePrefixes: z.array(z.string().regex(/^\d{1,6}$/)).default([]),
  blockedPincodes: z.array(z.string().regex(/^\d{6}$/)).default([]),
  /** PIN prefixes treated as "local" (faster estimate), e.g. Delhi NCR. */
  localPrefixes: z.array(z.string().regex(/^\d{1,6}$/)).default(["110", "120", "121", "122", "201"]),
  localMaxDays: z.number().int().min(0).max(30).default(3),
  provider: z.enum(["manual", "shiprocket"]).default("manual"),
});

export const paymentSettingsSchema = z.object({
  razorpayEnabled: z.boolean().default(true),
  codEnabled: z.boolean().default(true),
  codFee: z.number().min(0).max(10000).default(49),
  codMaxOrderValue: z.number().min(0).default(5000),
  /** Partial COD: the customer pays `partialCodAdvancePercent` % online and the rest in cash on delivery. */
  partialCodEnabled: z.boolean().default(false),
  partialCodAdvancePercent: z.number().int().min(10).max(90).default(50),
  /** Minutes an unpaid online order holds its stock before it is released. */
  pendingPaymentMinutes: z.number().int().min(10).max(1440).default(45),
  /** Open Razorpay Checkout with UPI first (QR on desktop, UPI apps on phones). */
  upiFirst: z.boolean().default(false),
  /** "Discount for paying online": applied only when the whole order is paid online. */
  prepaidDiscountEnabled: z.boolean().default(false),
  prepaidDiscountType: z.enum(["percent", "fixed"]).default("percent"),
  /** % (up to 50) or ₹ off the items. */
  prepaidDiscountValue: z.number().min(0).max(100000).default(5),
  /** Cap in ₹ for a % discount (0 = no cap). */
  prepaidDiscountMax: z.number().min(0).max(100000).default(100),
  /** Ask COD / partial-COD customers to confirm their order (WhatsApp/SMS, or email when neither is set up). */
  codConfirmEnabled: z.boolean().default(false),
  /** Unconfirmed COD orders are flagged in the admin after this many hours. */
  codConfirmFlagHours: z.number().int().min(1).max(168).default(12),
  /** Cancel unconfirmed full-COD orders after this many hours (0 = never). */
  codAutoCancelHours: z.number().int().min(0).max(336).default(0),
}).refine((p) => p.prepaidDiscountType !== "percent" || p.prepaidDiscountValue <= 50, { path: ["prepaidDiscountValue"], message: "A percentage discount can be at most 50%" })
  .refine((p) => !p.codAutoCancelHours || p.codAutoCancelHours > p.codConfirmFlagHours, { path: ["codAutoCancelHours"], message: "Cancel after more hours than the flag (or 0 = never)" });

export const policySettingsSchema = z.object({
  returns: str(
    "Products that arrive damaged or defective can be returned within 7 days of delivery. Email us a photo of the item and packaging with your order number and we will arrange a replacement or refund.\n\nPersonalised and made-to-order items cannot be returned unless they arrive damaged or differ from the order.",
  ),
  shipping: str(
    "Orders are printed, checked and dispatched from New Delhi, usually within 1–3 working days. Delivery across India typically takes 3–7 working days after dispatch. Tracking details are emailed when your order ships.",
  ),
  terms: str("By placing an order you agree to these terms. Prices are in Indian Rupees (INR) and include GST unless stated. Colours of 3D printed products may vary slightly between batches, and small layer lines are a natural part of the process."),
  privacy: str("We use your details only to process and deliver your order, provide support and, if you opt in, send updates. Payments are processed securely by our payment partner — we never see or store your card details."),
});

export const notificationSettingsSchema = z.object({
  /** Team inboxes for new-order alerts. Empty = BUSINESS_NOTIFICATION_EMAIL from the environment. */
  adminEmails: z.array(z.email()).default([]),
  notifyOnNewOrder: z.boolean().default(true),
  notifyOnLowStock: z.boolean().default(true),
  customerEmails: z.boolean().default(true),
});

export const homepageSettingsSchema = z.object({
  showCategories: z.boolean().default(true),
  showFeatured: z.boolean().default(true),
  showBestsellers: z.boolean().default(true),
  showNewArrivals: z.boolean().default(true),
  showCollections: z.boolean().default(true),
  showPromos: z.boolean().default(true),
  showNewsletter: z.boolean().default(true),
  newsletterTitle: str("Get new drops first"),
  newsletterText: str("New designs, limited colours and members-only offers. No spam — unsubscribe anytime."),
  featuredTitle: str("Featured products"),
});

/** Customer-facing extras. Anything that changes prices is off by default. */
export const storefrontSettingsSchema = z.object({
  /** "Frequently bought together" bundles (Admin → Bundles) and their discounts. */
  bundlesEnabled: z.boolean().default(false),
  /** Off: a coupon and a bundle discount don't stack — the bigger item discount is used. */
  bundlesStackWithCoupons: z.boolean().default(false),
  /** Draw the customer's personalisation text on the product photo while they type (visual only). */
  personalisationPreview: z.boolean().default(true),
  /** "Recently viewed" (kept on the customer's device only). */
  recentlyViewed: z.boolean().default(true),
  /** "Customers also bought" from past orders (falls back to the same category). */
  alsoBought: z.boolean().default(true),
  /** /gift-finder page and its links. Tag products with recipients and occasions first. */
  giftFinderEnabled: z.boolean().default(false),
  giftRecipients: z.array(z.string().trim().min(1).max(30)).max(20).default(["Him", "Her", "Kids", "Parents", "Friends", "Couples", "Colleagues", "Pet lovers"]),
  giftOccasions: z.array(z.string().trim().min(1).max(30)).max(20).default(["Birthday", "Anniversary", "Diwali", "Rakhi", "Wedding", "Housewarming", "Christmas", "Thank you"]),
  /** Bulk / B2B quantity tiers set on products and variants. Changes prices, so off by default. */
  bulkTiersEnabled: z.boolean().default(false),
  /** Show "Request bulk quote" from this quantity (products can override). 0 = never. */
  bulkQuoteMinQty: z.number().int().min(0).max(100000).default(100),
  /** Upload-to-buy custom printing (/custom-print). Prepaid only; prices come from the pricing config. */
  customPrintEnabled: z.boolean().default(false),
  customPrintColours: z.array(z.string().trim().min(1).max(30)).min(1).max(30).default(["Black", "White", "Grey", "Red", "Blue", "Orange"]),
  /** Quote-to-order pay links (/pay/<secret>) created from Admin → Pay links. */
  payLinksEnabled: z.boolean().default(false),
  /** Fill city and state from the PIN code at checkout (the customer can still edit them). */
  pinAutofill: z.boolean().default(false),
  /** Only signed-in customers (or shoppers who create an account at checkout) can place orders. Off = guest checkout. */
  requireAccount: z.boolean().default(false),
  /** "Continue with Google / Facebook / Microsoft" on the sign-in and sign-up pages (each needs its keys). */
  socialLoginEnabled: z.boolean().default(true),
  /** Sign in / check out with a 6-digit code sent by email (and SMS/WhatsApp when set up). Password sign-in stays. */
  otpLoginEnabled: z.boolean().default(false),
  /** One reminder for carts left without an order (email; WhatsApp too when set up and the customer agreed). */
  abandonedCartEnabled: z.boolean().default(false),
  /** Hours of inactivity before the reminder is sent. */
  abandonedCartHours: z.number().int().min(1).max(168).default(4),
  /** Single-use coupon in the reminder: % off (0 = no coupon). */
  abandonedCartCouponPercent: z.number().int().min(0).max(50).default(0),
  /** Days the reminder coupon stays valid. */
  abandonedCartCouponDays: z.number().int().min(1).max(60).default(7),
});

/** After purchase (Phase 4): order updates, returns, review requests and reminders. All off by default. */
export const afterSalesSettingsSchema = z.object({
  /** WhatsApp order updates (confirmed, printing, shipped, out for delivery, delivered). Needs WhatsApp templates. */
  whatsappOrderUpdates: z.boolean().default(false),
  /** Self-service returns and replacements from the order page. */
  returnsEnabled: z.boolean().default(false),
  /** Days after delivery a return or replacement can be requested. */
  returnWindowDays: z.number().int().min(1).max(60).default(7),
  /** Offer "Replacement" as well as "Return for a refund". */
  replacementsEnabled: z.boolean().default(true),
  /** Ask for a review N days after delivery (email; WhatsApp too when set up and opted in). */
  reviewRequestsEnabled: z.boolean().default(false),
  reviewRequestDays: z.number().int().min(1).max(60).default(5),
  /** Reward coupon for an approved review with photos: % off (0 = no reward). */
  photoReviewRewardPercent: z.number().int().min(0).max(50).default(0),
  photoReviewRewardDays: z.number().int().min(1).max(365).default(60),
  /** Opt-in "Order again" and festival reminders (Admin → Reminders). */
  remindersEnabled: z.boolean().default(false),
  /** "Order again" reminder this many days after delivery (0 = no reorder reminder). */
  reorderReminderDays: z.number().int().min(0).max(365).default(0),
});

/** Loyalty and marketing (Phase 5). Everything that changes prices is off by default. */
export const marketingSettingsSchema = z.object({
  /** Loyalty points: earned on delivered orders (signed-in customers), redeemed at checkout. */
  loyaltyEnabled: z.boolean().default(false),
  /** Points earned per ₹100 paid for items. */
  loyaltyEarnPer100: z.number().min(0).max(100).default(2),
  /** ₹ value of one point. */
  loyaltyPointValue: z.number().min(0.01).max(100).default(1),
  /** Points can pay for at most this % of the items. */
  loyaltyMaxRedeemPercent: z.number().int().min(1).max(50).default(20),
  /** Smallest balance that can be redeemed. */
  loyaltyMinRedeemPoints: z.number().int().min(1).max(100000).default(50),
  /** Earned points expire after this many days (0 = never). */
  loyaltyExpiryDays: z.number().int().min(0).max(3650).default(365),
  /** Referral programme: the friend gets ₹ off their first order, the referrer gets ₹ credit (a single-use code). */
  referralsEnabled: z.boolean().default(false),
  referralFriendDiscount: z.number().min(0).max(100000).default(100),
  /** Items value the friend's first order needs for the discount. */
  referralFriendMinOrder: z.number().min(0).max(1000000).default(499),
  referralReward: z.number().min(0).max(100000).default(100),
  /** Days the referrer's credit code stays valid. */
  referralRewardDays: z.number().int().min(1).max(730).default(90),
  /** Rewards one customer can earn (0 = no limit). */
  referralMaxRewards: z.number().int().min(0).max(1000).default(10),
  /** Off: the referral discount and a coupon don't combine — the bigger one is used. */
  referralStacksWithCoupons: z.boolean().default(false),
  /** Festival campaigns (Admin → Campaigns): banners, a coupon and a collection between two dates. */
  campaignsEnabled: z.boolean().default(true),
  /** Gift message (printed on a card) and "hide prices on the packing slip" at checkout. */
  giftOptionsEnabled: z.boolean().default(false),
  giftMessageMaxLength: z.number().int().min(20).max(500).default(200),
  /** Gift wrap add-on at checkout. */
  giftWrapEnabled: z.boolean().default(false),
  giftWrapPrice: z.number().min(0).max(10000).default(49),
  /** "Shop the look": Instagram photos linked to products, on the homepage. */
  shopTheLookEnabled: z.boolean().default(false),
  shopTheLookTitle: str("Shop the look"),
});

/** Phase 6: print farm, courier labels and first-party analytics. */
export const productionSettingsSchema = z.object({
  /** Take filament off the assigned spool when an order moves to "Printing". */
  deductFilament: z.boolean().default(false),
  /** Email the admins once when a spool drops to its low-stock weight. */
  lowFilamentAlerts: z.boolean().default(true),
  /** Parcel used when booking a courier (when variants have no weight). */
  parcelWeightG: z.number().int().min(10).max(30000).default(500),
  parcelLengthCm: z.number().int().min(1).max(200).default(20),
  parcelBreadthCm: z.number().int().min(1).max(200).default(15),
  parcelHeightCm: z.number().int().min(1).max(200).default(10),
  /** Book the courier pickup for the next working day when a label is created. */
  schedulePickup: z.boolean().default(true),
  /** First-party funnel and search analytics (after cookie consent). */
  analyticsEnabled: z.boolean().default(false),
  analyticsRetentionDays: z.number().int().min(30).max(730).default(395),
});

/** Phase 7: WhatsApp chat button, product FAQ, trust badges and order tracking. */
const line = (max: number, def: string) => z.string().trim().max(max).default(def);
export const supportSettingsSchema = z.object({
  /** Floating WhatsApp button (needs the WhatsApp number in Store details). */
  chatEnabled: z.boolean().default(true),
  chatMessage: line(300, "Hi 3D PRINTMONK, I have a question about your shop."),
  /** {{product}} and {{link}} are filled in on product pages. */
  chatProductMessage: line(300, "Hi 3D PRINTMONK, I have a question about {{product}}: {{link}}"),
  /** {{order_number}} is filled in on order pages. */
  chatOrderMessage: line(300, "Hi 3D PRINTMONK, I have a question about my order {{order_number}}."),
  faqEnabled: z.boolean().default(true),
  trustBadgesEnabled: z.boolean().default(true),
  badgeMadeIn: line(80, "Printed in our Delhi print farm"),
  badgeSecure: line(80, "Secure payment: UPI, cards, net banking"),
  badgeReturns: line(80, "Easy returns if it arrives damaged or wrong"),
  badgeInvoice: line(80, "GST invoice with every order"),
  /** /track: order number + mobile number → order status. */
  trackEnabled: z.boolean().default(true),
});

/** Phase 8: installable app, push notifications and the Google product feed. */
export const appSettingsSchema = z.object({
  appName: z.string().trim().min(1).max(45).default("3D PRINTMONK Shop"),
  appShortName: z.string().trim().min(1).max(12).default("PRINTMONK"),
  /** Offer "Get updates on this device" on order pages (needs the VAPID keys). */
  pushEnabled: z.boolean().default(true),
  /** /feeds/google.xml for Google Merchant Center. */
  googleFeedEnabled: z.boolean().default(false),
  feedBrand: z.string().trim().max(70).default(""),
  /** Google product category, e.g. "Home & Garden > Decor" or its numeric id. */
  feedGoogleCategory: z.string().trim().max(200).default(""),
});

export const settingsSchemas = {
  store: storeSettingsSchema,
  tax: taxSettingsSchema,
  shipping: shippingSettingsSchema,
  payments: paymentSettingsSchema,
  policies: policySettingsSchema,
  notifications: notificationSettingsSchema,
  homepage: homepageSettingsSchema,
  storefront: storefrontSettingsSchema,
  afterSales: afterSalesSettingsSchema,
  marketing: marketingSettingsSchema,
  production: productionSettingsSchema,
  support: supportSettingsSchema,
  app: appSettingsSchema,
} as const;

export type SettingsSection = keyof typeof settingsSchemas;
export type ShopSettings = { [K in SettingsSection]: z.infer<(typeof settingsSchemas)[K]> };
export type ShippingMethod = z.infer<typeof shippingMethodSchema>;

export function defaultSettings(): ShopSettings {
  return Object.fromEntries(Object.entries(settingsSchemas).map(([k, s]) => [k, s.parse({})])) as ShopSettings;
}

export const POLICY_PAGES = {
  "returns-refunds": { key: "returns", title: "Returns & Refunds" },
  shipping: { key: "shipping", title: "Shipping Policy" },
  terms: { key: "terms", title: "Terms & Conditions" },
  privacy: { key: "privacy", title: "Privacy Policy" },
} as const;
export type PolicySlug = keyof typeof POLICY_PAGES;
