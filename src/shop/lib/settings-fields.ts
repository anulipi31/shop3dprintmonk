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
    fields: [{ key: "razorpayEnabled", label: "Online payments (Razorpay: UPI, cards, net banking, wallets)", type: "bool" }, { key: "codEnabled", label: "Cash on delivery", type: "bool" }, { key: "codFee", label: "COD fee ₹", type: "number" }, { key: "codMaxOrderValue", label: "COD maximum order value ₹ (0 = no limit)", type: "number" }, { key: "partialCodEnabled", label: "Partial cash on delivery (part paid online, rest in cash on delivery)", type: "bool" }, { key: "partialCodAdvancePercent", label: "Partial COD: advance paid online % (10–90)", type: "number", hint: "Works even when full cash on delivery is off. Needs online payments; personalised items stay prepaid." }, { key: "pendingPaymentMinutes", label: "Hold stock for unpaid orders (minutes)", type: "number" },
      { key: "upiFirst", label: "Show UPI first in the payment window (QR code on computers, UPI apps on phones)", type: "bool" },
      { key: "prepaidDiscountEnabled", label: "Discount for paying online", type: "bool", hint: "Applied only when the whole order is paid online (not COD or partial COD)." },
      { key: "prepaidDiscountType", label: "Online discount type", hint: "percent or fixed" },
      { key: "prepaidDiscountValue", label: "Online discount: % or ₹ off the items", type: "number", hint: "Up to 50 for a percentage" },
      { key: "prepaidDiscountMax", label: "Online discount: cap ₹ (0 = no cap)", type: "number" },
      { key: "codConfirmEnabled", label: "Ask COD customers to confirm their order (WhatsApp/SMS, or email if neither is set up)", type: "bool" },
      { key: "codConfirmFlagHours", label: "Flag unconfirmed COD orders after (hours)", type: "number" },
      { key: "codAutoCancelHours", label: "Cancel unconfirmed COD orders after (hours, 0 = never)", type: "number", hint: "Full COD only — partial-COD orders already paid an advance and are only flagged." }],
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
      { key: "pinAutofill", label: "Fill the state from the PIN code at checkout (and the city too when PIN lookup is set up)", type: "bool", hint: "The city needs PINCODE_LOOKUP_URL in the hosting settings (see Integrations), e.g. https://api.postalpincode.in/pincode/{pin}" },
      { key: "requireAccount", label: "Require an account to check out (no guest checkout)", type: "bool", hint: "Shoppers sign in, get a one-time code, or create an account with a password on the checkout page. Their orders then appear under My orders." },
      { key: "socialLoginEnabled", label: "Sign in with Google, Facebook or Microsoft (each shows once its keys are set — see Integrations)", type: "bool" },
      { key: "otpLoginEnabled", label: "Sign in with a one-time code (email; SMS/WhatsApp when set up)", type: "bool" },
      { key: "abandonedCartEnabled", label: "Abandoned cart reminder (one email; WhatsApp too when set up and the customer agreed)", type: "bool", hint: "Only for signed-in customers or guests who ticked “Email me about offers” at checkout." },
      { key: "abandonedCartHours", label: "Send the cart reminder after (hours)", type: "number" },
      { key: "abandonedCartCouponPercent", label: "Cart reminder coupon: % off (0 = no coupon)", type: "number", hint: "A single-use code is created for each reminder." },
      { key: "abandonedCartCouponDays", label: "Cart reminder coupon valid for (days)", type: "number" },
    ],
  },
  {
    section: "afterSales", title: "After purchase",
    fields: [
      { key: "whatsappOrderUpdates", label: "Send order updates on WhatsApp (customers opt in at checkout; on by default for COD)", type: "bool", hint: "Needs the WhatsApp order-update templates. Without them, updates go by email." },
      { key: "returnsEnabled", label: "Let customers request returns and replacements from their order page", type: "bool" },
      { key: "returnWindowDays", label: "Return window after delivery (days)", type: "number" },
      { key: "replacementsEnabled", label: "Offer replacements (not only refunds)", type: "bool" },
      { key: "reviewRequestsEnabled", label: "Ask customers for a review after delivery", type: "bool" },
      { key: "reviewRequestDays", label: "Send the review request after (days from delivery)", type: "number" },
      { key: "photoReviewRewardPercent", label: "Photo review reward coupon: % off (0 = no reward)", type: "number", hint: "Sent when a review with photos is approved. Single use." },
      { key: "photoReviewRewardDays", label: "Photo review reward valid for (days)", type: "number" },
      { key: "remindersEnabled", label: "Opt-in reminders: \"Order again\" and festivals (Admin → Reminders)", type: "bool" },
      { key: "reorderReminderDays", label: "\"Order again\" reminder after (days from delivery, 0 = off)", type: "number" },
    ],
  },
  {
    section: "app", title: "App, notifications & Google feed",
    fields: [
      { key: "appName", label: "App name (shown when the shop is installed on a phone)" },
      { key: "appShortName", label: "Short name (under the home-screen icon, up to 12 characters)" },
      { key: "pushEnabled", label: "Offer order updates as notifications on the customer's device", type: "bool", hint: "Needs VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY." },
      { key: "googleFeedEnabled", label: "Google Merchant product feed at /feeds/google.xml", type: "bool" },
      { key: "feedBrand", label: "Brand in the feed", hint: "Empty = the store name" },
      { key: "feedGoogleCategory", label: "Google product category", hint: "e.g. Home & Garden > Decor (or its numeric id)" },
    ],
  },
  {
    section: "support", title: "Help & trust",
    fields: [
      { key: "chatEnabled", label: "Show the WhatsApp chat button (uses the WhatsApp number in Store details)", type: "bool" },
      { key: "chatMessage", label: "Chat message (other pages)" },
      { key: "chatProductMessage", label: "Chat message on product pages", hint: "{{product}} = product name, {{link}} = product page" },
      { key: "chatOrderMessage", label: "Chat message on order pages", hint: "{{order_number}} = the order number" },
      { key: "faqEnabled", label: "Show product FAQs (edit them in Product FAQs)", type: "bool" },
      { key: "trustBadgesEnabled", label: "Show trust badges near Add to cart and at checkout", type: "bool" },
      { key: "badgeMadeIn", label: "Badge: made in", hint: "Empty = hide this badge" },
      { key: "badgeSecure", label: "Badge: secure payment" },
      { key: "badgeReturns", label: "Badge: returns" },
      { key: "badgeInvoice", label: "Badge: GST invoice" },
      { key: "trackEnabled", label: "Track my order page (order number + mobile number)", type: "bool" },
    ],
  },
  {
    section: "production", title: "Production & shipping labels",
    fields: [
      { key: "deductFilament", label: "Take filament off the assigned spool when an order starts printing", type: "bool", hint: "Uses each variant's grams per unit (Filament → Material usage). Once per item." },
      { key: "lowFilamentAlerts", label: "Email the admins when a spool runs low", type: "bool" },
      { key: "parcelWeightG", label: "Parcel weight for courier bookings (grams, when variants have no weight)", type: "number" },
      { key: "parcelLengthCm", label: "Parcel length (cm)", type: "number" },
      { key: "parcelBreadthCm", label: "Parcel breadth (cm)", type: "number" },
      { key: "parcelHeightCm", label: "Parcel height (cm)", type: "number" },
      { key: "schedulePickup", label: "Book the courier pickup for the next working day when a label is created", type: "bool" },
      { key: "analyticsEnabled", label: "First-party analytics (funnel and searches; only after the visitor accepts analytics cookies)", type: "bool", hint: "Shows the cookie banner on the shop. No personal data is stored." },
      { key: "analyticsRetentionDays", label: "Keep analytics events for (days)", type: "number" },
    ],
  },
  {
    section: "marketing", title: "Loyalty & marketing",
    fields: [
      { key: "loyaltyEnabled", label: "Loyalty points (signed-in customers earn on delivered orders and redeem at checkout)", type: "bool", hint: "Changes checkout totals. Points are reversed on refunds." },
      { key: "loyaltyEarnPer100", label: "Points earned per ₹100 spent on items", type: "number" },
      { key: "loyaltyPointValue", label: "Value of 1 point (₹)", type: "number" },
      { key: "loyaltyMaxRedeemPercent", label: "Points can pay for up to this % of the items (1–50)", type: "number" },
      { key: "loyaltyMinRedeemPoints", label: "Minimum points to redeem", type: "number" },
      { key: "loyaltyExpiryDays", label: "Points expire after (days, 0 = never)", type: "number" },
      { key: "referralsEnabled", label: "Referral programme (each signed-in customer gets a link and code)", type: "bool", hint: "Changes checkout totals for the friend's first order." },
      { key: "referralFriendDiscount", label: "Friend's discount on their first order (₹)", type: "number" },
      { key: "referralFriendMinOrder", label: "Friend's minimum items value (₹, 0 = none)", type: "number" },
      { key: "referralReward", label: "Referrer's credit (₹, sent as a single-use code)", type: "number", hint: "Sent after the friend's order is delivered and the return window has passed." },
      { key: "referralRewardDays", label: "Referrer's credit valid for (days)", type: "number" },
      { key: "referralMaxRewards", label: "Most rewards per referrer (0 = no limit)", type: "number" },
      { key: "referralStacksWithCoupons", label: "Let the referral discount combine with coupons (off: the bigger one is used)", type: "bool" },
      { key: "campaignsEnabled", label: "Festival campaigns on the storefront (Admin → Campaigns)", type: "bool" },
      { key: "giftOptionsEnabled", label: "Gift options at checkout: gift message card and “hide prices on the packing slip”", type: "bool" },
      { key: "giftMessageMaxLength", label: "Gift message: maximum characters (20–500)", type: "number" },
      { key: "giftWrapEnabled", label: "Gift wrap add-on at checkout", type: "bool", hint: "Adds the price below to the order (GST at the shipping rate)." },
      { key: "giftWrapPrice", label: "Gift wrap price (₹)", type: "number" },
      { key: "shopTheLookEnabled", label: "“Shop the look” on the homepage (Admin → Homepage & content)", type: "bool" },
      { key: "shopTheLookTitle", label: "“Shop the look” section title" },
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

