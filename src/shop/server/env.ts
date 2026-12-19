import "server-only";

/** Shop-specific server configuration. Secrets come only from environment variables. */
export const shopEnv = {
  isProd: process.env.NODE_ENV === "production",
  /** e.g. ".3dprintmonk.com" to share the customer login between www and shop subdomains. Empty = host-only cookie. */
  cookieDomain: process.env.SHOP_COOKIE_DOMAIN || undefined,
  /** One-time token that unlocks /admin/setup to create the first owner account (only while no admin exists). */
  adminSetupToken: process.env.SHOP_ADMIN_SETUP_TOKEN ?? "",
  razorpay: {
    keyId: process.env.RAZORPAY_KEY_ID ?? "",
    keySecret: process.env.RAZORPAY_KEY_SECRET ?? "",
    webhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET ?? "",
    apiBase: process.env.RAZORPAY_API_BASE || "https://api.razorpay.com/v1",
  },
  shiprocket: {
    email: process.env.SHIPROCKET_EMAIL ?? "",
    password: process.env.SHIPROCKET_PASSWORD ?? "",
    pickupLocation: process.env.SHIPROCKET_PICKUP_LOCATION ?? "Primary",
    pickupPincode: process.env.SHIPROCKET_PICKUP_PINCODE ?? "",
    apiBase: process.env.SHIPROCKET_API_BASE || "https://apiv2.shiprocket.in/v1/external",
  },
  delhivery: {
    token: process.env.DELHIVERY_API_TOKEN ?? "",
    apiBase: (process.env.DELHIVERY_API_BASE || "https://track.delhivery.com").replace(/\/$/, ""),
    /** Shared secret Delhivery sends with scan-push webhooks (header or ?token=). */
    webhookSecret: process.env.DELHIVERY_WEBHOOK_SECRET ?? "",
    /** Phase 6: warehouse (pickup location) name registered in Delhivery One — enables booking shipments and labels. */
    pickupLocation: process.env.DELHIVERY_PICKUP_LOCATION ?? "",
    /** Surface (default) or Express. */
    shippingMode: process.env.DELHIVERY_SHIPPING_MODE === "Express" ? "Express" : "Surface",
  },
  cronSecret: process.env.CRON_SECRET ?? "",
  /** Sign in with Google / Facebook / Microsoft. Each provider is off until both of its keys are set. */
  social: {
    google: { clientId: (process.env.GOOGLE_CLIENT_ID ?? "").trim(), clientSecret: (process.env.GOOGLE_CLIENT_SECRET ?? "").trim() },
    facebook: { clientId: (process.env.FACEBOOK_APP_ID ?? "").trim(), clientSecret: (process.env.FACEBOOK_APP_SECRET ?? "").trim() },
    microsoft: {
      clientId: (process.env.MICROSOFT_CLIENT_ID ?? "").trim(),
      clientSecret: (process.env.MICROSOFT_CLIENT_SECRET ?? "").trim(),
      /** "consumers" (personal Microsoft accounts, default), "common" or a tenant id. */
      tenant: (process.env.MICROSOFT_TENANT ?? "").trim() || "consumers",
    },
    /** Testing only: point every provider at a mock server. Leave empty in production. */
    testBase: (process.env.SOCIAL_AUTH_TEST_BASE ?? "").trim(),
  },
  /** Phase 8: Web Push (generate with `npx web-push generate-vapid-keys`). */
  vapid: {
    publicKey: (process.env.VAPID_PUBLIC_KEY ?? "").trim(),
    privateKey: (process.env.VAPID_PRIVATE_KEY ?? "").trim(),
    subject: (process.env.VAPID_SUBJECT ?? "").trim(),
  },
};

/** Online (Razorpay) payments are switched on in settings and configured with keys. */
export const onlinePaymentsAvailable = (settings: { payments: { razorpayEnabled: boolean } }) => settings.payments.razorpayEnabled && shopIntegrations.razorpay;

export const shopIntegrations = {
  get razorpay() {
    return Boolean(shopEnv.razorpay.keyId && shopEnv.razorpay.keySecret);
  },
  get razorpayWebhook() {
    return Boolean(shopEnv.razorpay.webhookSecret);
  },
  get delhivery() {
    return Boolean(shopEnv.delhivery.token);
  },
  get shiprocket() {
    return Boolean(shopEnv.shiprocket.email && shopEnv.shiprocket.password);
  },
  /** Push notifications need both VAPID keys (the subject defaults to the store email). */
  get push() {
    return Boolean(shopEnv.vapid.publicKey && shopEnv.vapid.privateKey);
  },
  /** Booking Delhivery shipments and labels needs the token and a registered pickup location. */
  get delhiveryShipments() {
    return Boolean(shopEnv.delhivery.token && shopEnv.delhivery.pickupLocation);
  },
};
