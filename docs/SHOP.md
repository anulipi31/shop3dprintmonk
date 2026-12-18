# 3D PRINTMONK Shop — ecommerce platform

The Shop is a full ecommerce application built into this Next.js project. It is served at
`/shop` today and is ready to move to **https://shop.3dprintmonk.com** with configuration only.

- Storefront: `/shop` · Customer accounts: `/shop/account` · Admin dashboard: `/shop/admin`
- Code: `src/shop/**` (logic & components) and `src/app/shop/**` (routes)
- Database: `supabase/shop-schema.sql` (+ sample data in `supabase/shop-seed.sql`)

---

## 1. What's included

| Area | Features |
| --- | --- |
| **Storefront** | Homepage driven by the admin (hero slides, promo banners, category tiles, featured, bestsellers, new arrivals, collections, newsletter). Catalogue with categories and subcategories, full-text search with live suggestions, filters (price, stock, sale, material, FDM/SLA), sorting (relevance, popularity, newest, price, rating), pagination, quick view, wishlist, related products. |
| **Product page** | Gallery with thumbnails, **videos and printing timelapses**, optional interactive **3D model viewer** (STL/OBJ/3MF, reuses the site's viewer), colour swatches, size comparison, live personalisation preview, "Frequently bought together" bundles, "Customers also bought", recently viewed (see §3.9), variants (size, colour, material…), stock status, quantity, Add to cart / Buy now, **personalisation options** (text, choices, add-ons with surcharges), PIN-code delivery-date check, specifications (material, finish, technology, dimensions, weight, lead time, HSN), reviews with rating distribution, structured data (Product, Offer, AggregateRating, BreadcrumbList). |
| **Cart** | Server-side cart for guests (cookie) and customers (follows them across devices; guest cart merges at sign-in), quantity updates, save for later, coupon codes, free-shipping progress, GST shown, live stock checks, bulk quantity discounts and uploaded custom prints (§3.10). |
| **Custom printing & B2B** | Upload-to-buy custom prints priced on the server from the measured model, quote-to-order pay links (`/pay/<secret>`), bulk quantity tiers and "Request bulk quote" (§3.10). All off by default. |
| **Checkout** | Contact → shipping address → billing / GSTIN → delivery method with dates → payment (Razorpay, COD, or partial COD: part online, rest on delivery) → review. Guest checkout or account, optional account creation, saved addresses, Indian mobile / PIN / GSTIN validation (incl. GSTIN checksum), CGST+SGST vs IGST by place of supply, COD rules (fee, max value, PIN serviceability, no COD for personalised items). |
| **Orders** | Confirmation page & emails, secret order links for guests, status timeline, shipment tracking links, GST invoice (print / save as PDF / download), retry payment, customer cancellation (with automatic refund), buy again. |
| **Accounts** | Register, sign in/out, email verification, forgot/reset password, profile, password change (signs out other devices), address book, order history, wishlist, account deletion request. |
| **Admin** | Separate login with roles (owner/manager/staff; pay links need the `quotes` permission: owner and manager), dashboard with date filters and revenue chart, products (multi-image upload & reordering, variants generator, SKUs, stock, sale prices, dimensions/weight, specs, personalisation builder, GST/HSN, SEO, scheduling, featured/bestseller/new, CSV import/export), categories, collections, banners & homepage sections, orders (search, filters, status workflow, payment confirmation, shipments & tracking, Shiprocket, invoices, refunds, cancellations, notes, CSV export), customers (profile, orders, addresses, notes, suspend, GDPR/DPDP erasure, CSV export), inventory (low/out filters, adjustments, movement history), discounts, reviews moderation, team & activity log, store settings (business/GST, tax, payments, shipping methods & rates, PIN rules, notifications, policies). |
| **Emails** | Welcome + verification, verification resend, password reset (customer & admin), order confirmation, payment received, payment failed (retry link), shipped (tracking), delivered, cancelled, refund processed, admin new-order alert, low-stock alert. Sent through the site's existing Resend setup. |

## 2. Architecture

```
src/shop/
  config.ts              Shop URLs & base path (env-driven, no hard-coded domain)
  seo.ts                 Metadata, Product / Breadcrumb JSON-LD
  lib/                   Pure, shared, unit-tested logic
    pricing.ts           The one price calculator (discounts, shipping, GST split)
    customization.ts     Validates personalisation input & surcharges
    india.ts             States + GST codes, PIN, mobile, GSTIN checksum
    validation.ts        zod schemas (browser + server)
    settings-schema.ts   Store settings with defaults
    order-status.ts, money.ts, csv.ts, slug.ts, types.ts
  server/                Server-only (never bundled for the browser)
    auth/                customer.ts, admin.ts (roles), crypto.ts (scrypt), tokens.ts
    catalog.ts cart.ts wishlist.ts coupons.ts checkout.ts orders.ts invoice.ts
    payments/razorpay.ts shipping/index.ts shipping/shiprocket.ts notifications.ts
    settings.ts http.ts (CSRF + rate limit wrapper) db.ts env.ts
    admin/               Server actions (every one re-checks the admin + permission)
  components/            Storefront, account, checkout and admin UI
src/app/shop/
  (store)/…              Storefront & account pages (own header/footer)
  admin/(auth)/…         Admin login / forgot / reset / first-time setup
  admin/(panel)/…        Admin dashboard pages
  admin/api/…            Admin upload, CSV export, invoice
  api/…                  Shop JSON API (cart, checkout, payments, account…)
src/proxy.ts             Subdomain rewrite + optimistic auth redirects
```

The existing website pages moved into the `src/app/(site)` route group so they keep their
header/footer while the Shop has its own. **All URLs of the main site are unchanged.**

### Money, stock and payments are server-side and transactional

- Prices are never stored in the cart or accepted from the browser. Every cart view, checkout
  preview and order re-reads live prices and runs `computeTotals()`.
- `shop_place_order()` (PostgreSQL function) locks the variant rows, checks and decrements stock,
  enforces coupon usage limits, and inserts the order, items and first event in **one
  transaction**. An idempotency key makes double-clicks and retries return the same order.
- Online orders hold stock while unpaid. `/shop/api/cron` releases it after the configured window
  (default 45 min), but first asks Razorpay whether a payment succeeded (in case a webhook was missed).
- Payment confirmation: the browser callback's HMAC signature is verified **and** the payment is
  fetched from Razorpay to check status, order id and amount. Webhooks are verified with a separate
  secret and de-duplicated by event id. `shop_mark_order_paid()` is idempotent, so callback +
  webhook can never double-process (one set of emails, one invoice number, one sold-count update).
- GST invoice numbers are consecutive per Indian financial year (`PM/2026-27/00001`).
- Card data never touches our servers (Razorpay Checkout).

### Security

| Concern | Implementation |
| --- | --- |
| Passwords | scrypt (N=16384, r=8, p=1, 16-byte salt), constant-time compare, dummy hash for unknown emails |
| Sessions | Random 256-bit tokens in httpOnly, Secure, SameSite cookies; only SHA-256 hashes stored. Customers 30 days; admins 12 h absolute / 2 h idle, SameSite=Strict, host-only |
| Admin isolation | First-time setup (`/admin/setup`) is permanently disabled once any admin exists — checked before the token, so a leftover `SHOP_ADMIN_SETUP_TOKEN` can't be probed — and the owner is created atomically (`shop_create_first_admin`); token compare is timing-safe. Separate table, cookie and login. Every admin page, server action and admin API calls `requireAdminPage` / `assertAdmin` with a permission. Role matrix in `src/shop/server/auth/admin.ts`. All admin mutations are audit-logged. |
| Brute force | Per-IP and per-email rate limits stored in Supabase (`shop_rate_limits`, atomic `shop_rate_limit_hit`) so they hold across serverless instances, with an in-memory limiter in front and as fallback. Account lockout after 5 attempts (admins 30 min, customers 15 min): each attempt is reserved atomically **before** the password is checked (`shop_login_attempt`), so parallel requests can't exceed it. Visitor IP comes from proxy-set headers only (`x-nf-client-connection-ip`, `x-real-ip`, right-most `X-Forwarded-For`; `TRUSTED_IP_HEADER` to pin) |
| CSRF | Same-origin check (`src/shop/server/origin.ts`) on every mutating API route — accepts the proxy-reported host, `SHOP_HOST`, `NEXT_PUBLIC_SHOP_URL`, `NEXT_PUBLIC_SITE_URL` and `ALLOWED_ORIGINS`, rejects `Sec-Fetch-Site: cross-site`; works on `SHOP_HOST` with an empty base path. A test fails if any mutating route under `src/app/shop/api` or `src/app/shop/admin/api` skips it. Webhooks are authenticated by HMAC signature (checked before any database access). Server Actions have Next.js's built-in origin check; SameSite cookies |
| Injection / XSS | Supabase query builder & typed RPC params (no SQL strings), zod validation everywhere, React escaping, emails/invoices HTML-escaped, JSON-LD `<` escaped, CSV formula-injection guard |
| Order privacy | Orders visible only to the owner or via a random per-order key (timing-safe compare) |
| Uploads | Admin-only; type sniffed from file contents; size limits; random file names |
| Database | RLS enabled on every shop table with no public policies. Every `shop_*` function has EXECUTE revoked from `PUBLIC`, `anon` and `authenticated` (per signature, last block of `shop-schema.sql`) and granted only to `service_role`; new functions are not exposed by default. Verified by `npm run test:sql` |
| Headers | Content-Security-Policy (script/frame/connect allow-lists), HSTS, X-Frame-Options + frame-ancestors, nosniff, Referrer-Policy, Permissions-Policy, COOP |
| URLs | Every stored URL is validated: links must be `https://`, images/models must be in the shop's own storage (blocks `javascript:`/`data:` links); checked again when rendered |
| Cookies | Production names use `__Host-` (admin) and `__Secure-` (customer, cart) prefixes |
| Secrets | Only in environment variables; `server-only` guard breaks the build if server code is imported in the browser |

## 3. Setup

### 3.1 Database (Supabase)

1. Make sure `supabase/schema.sql` (main site) has been run.
2. Run **`supabase/shop-schema.sql`** in Supabase → SQL Editor. It is idempotent (safe to re-run for
   upgrades) and creates tables, indexes, triggers, transactional functions, RLS and the public
   `shop-media` storage bucket.
3. *(Optional, for testing)* run **`supabase/shop-seed.sql`** — sample categories, 8 products with
   variants, collections, banners and **test coupons** (`WELCOME10`, `FLAT100`, `FREESHIP`).
   Archive the sample products and delete the test coupons before launch.
4. **Verify the database functions are locked down.** Run this in the SQL Editor after setup, and
   again after every upgrade. It **must return zero rows**:

   ```sql
   select p.proname, rp.grantee
   from pg_proc p
   join information_schema.routine_privileges rp
     on rp.routine_schema = 'public' and rp.routine_name = p.proname
   where p.pronamespace = 'public'::regnamespace
     and p.proname like 'shop_%'
     and rp.privilege_type = 'EXECUTE'
     and rp.grantee in ('PUBLIC','anon','authenticated');
   ```

   If it returns rows, re-run `supabase/shop-schema.sql` (it is idempotent; its final block removes the
   grants). You can also check from outside: calling the API with only the publishable key must be refused:

   ```bash
   curl -s -X POST "https://<project>.supabase.co/rest/v1/rpc/shop_dashboard" \
     -H "apikey: <publishable key>" -H "Content-Type: application/json" \
     -d '{"p_from":"2020-01-01","p_to":"2030-01-01"}'
   # expected: HTTP 401/403 with code 42501 ("permission denied for function shop_dashboard")
   ```

### 3.2 First admin account

1. Set `SHOP_ADMIN_SETUP_TOKEN` to a long random string (`openssl rand -hex 32`).
2. Open `/shop/admin` → you're sent to **/shop/admin/setup** (only while no admin exists).
3. Enter the token, your name, email and password. You become the **owner**.
4. Invite the team from **Admin → Team & roles** (they receive a link to set a password).
5. Optionally remove `SHOP_ADMIN_SETUP_TOKEN` afterwards (setup is disabled anyway once an admin exists).

### 3.3 Payments — Razorpay

1. Create a Razorpay account and complete KYC. In **Test mode** copy the API keys into
   `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET`.
2. **Webhooks** → Add: URL `<NEXT_PUBLIC_SHOP_URL>/api/payments/razorpay/webhook`, a secret
   (→ `RAZORPAY_WEBHOOK_SECRET`), events `payment.captured`, `payment.failed`, `order.paid`,
   `refund.processed`, `refund.failed`.
3. Test with Razorpay's test cards / UPI (`success@razorpay`), then switch to live keys and add a
   live-mode webhook.
4. Payment methods (UPI, cards, net banking, wallets) are enabled in the Razorpay dashboard.
   Cash on delivery and its fee/limits are in **Admin → Store settings → Payments**.

#### Partial cash on delivery (part online, rest on delivery)

A "half COD" option: the customer pays an advance online and the balance in cash or UPI when the
parcel is handed over. It works on its own, so you can switch full COD off and keep this on.

- **Turn it on:** Admin → Store settings → Payments → tick **Partial cash on delivery** and set
  **advance paid online %** (10–90, default 50). To offer only this, untick **Cash on delivery**.
- **Needs Razorpay** (keys set and online payments on): the advance is a normal Razorpay payment.
- **When it's offered:** the courier must collect cash at that PIN, and the cart has no personalised
  items (those stay fully prepaid). The COD maximum order value does not apply; the COD fee does.
- **Checkout:** "Pay 50% now, rest on delivery", showing both amounts. The advance is rounded
  up to whole rupees, so the cash part is a round figure.
- **Flow:** advance paid → order *Payment confirmed*, payment "Advance paid · balance on delivery".
  The admin order page shows **collect ₹X in cash on delivery**. **Mark delivered** records the balance
  as collected, makes the order fully paid and issues the GST invoice (not before).
- **Shiprocket:** the one-click Shiprocket booking is disabled for these orders. Book the parcel
  in Shiprocket yourself as COD for the balance amount, then enter the AWB on the order.
- **Refunds/cancellations:** cancelling before delivery refunds the advance through Razorpay.
  After delivery, a refund up to the advance goes through Razorpay. Anything above it (the cash
  part) is recorded as a manual refund for you to transfer by UPI/bank.
- **Database:** adds `shop_orders.advance_amount` and the `cod_advance` payment method. Re-run
  `supabase/shop-schema.sql` once (safe to re-run) before turning the option on.

> **Cashfree** or another gateway can be added as a second module next to
> `src/shop/server/payments/razorpay.ts` (create order, verify, webhook, refund) — the checkout and
> order logic don't depend on Razorpay specifics beyond those calls.

### 3.4 Shipping

- Default: **manual**. Configure methods, rates, free-shipping thresholds, delivery days, processing
  days and PIN rules in **Admin → Store settings → Shipping**. Add courier + tracking number on the
  order page; tracking links are generated for Delhivery, Blue Dart, DTDC, Xpressbees, Ekart, India Post.
- **Shiprocket** (optional): set `SHIPROCKET_*` variables, create a pickup location with the same
  name, then set **Shipping provider** to `shiprocket` in Admin → Store settings → Shipping — PIN serviceability
  checks use the Shiprocket API and orders get a **Create via Shiprocket** button.

### 3.4a Delhivery (live tracking)

1. In the Delhivery One panel → **Settings → API setup**, copy your API token into `DELHIVERY_API_TOKEN`
   (use a staging token with `DELHIVERY_API_BASE=https://staging-express.delhivery.com` while testing).
2. When you ship an order, open it in **Admin → Orders**, choose courier **Delhivery** (pre-selected when the
   token is set), paste the **AWB / waybill number** and save. Live scans are fetched immediately.
3. From then on the shipment syncs automatically every 15 minutes (the shop cron), whenever the customer
   opens **Refresh** on their order, and instantly if Delhivery's push webhook is enabled (optional:
   ask your Delhivery account manager to push scans to `<NEXT_PUBLIC_SHOP_URL>/api/shipping/delhivery/webhook`
   with header `Authorization: Bearer <DELHIVERY_WEBHOOK_SECRET>`).
4. Orders move on their own: first pickup / in-transit scan → **Shipped** (customer gets the tracking email),
   delivery scan → **Delivered** (delivered email; COD is marked paid and the GST invoice is issued),
   RTO → order flagged for review with a note.

Customers see, in **My orders**, a live line per order (latest scan, location, AWB, expected date) and on the
order page a full tracking panel: progress bar, current status and location, expected delivery, every scan
in a timeline, copy-AWB and a link to Delhivery's tracking page. The same panel appears for admins.

### 3.5 Scheduled job

Every 15 minutes (Hostinger cron / cron-job.org):

```bash
curl -s https://www.3dprintmonk.com/shop/api/cron -H "Authorization: Bearer $CRON_SECRET"
```

It releases stock from unpaid orders (after checking Razorpay), syncs Delhivery tracking, and cleans up expired sessions,
tokens, abandoned guest carts and unbought custom-print uploads (§3.10). Keep the existing daily `/api/cron/cleanup-uploads` job too.

### 3.6 Email

Uses the existing `RESEND_API_KEY` / `EMAIL_FROM`. Team alerts go to **Admin → Settings →
Email notifications → Team inboxes** (or `BUSINESS_NOTIFICATION_EMAIL`). The support email set in
the store settings is the reply-to address on customer emails.

### 3.7 Invoice numbers

GST invoice numbers look like `PM/2026-27/00001`: the prefix from **Admin → Settings → Store**,
the Indian financial year (April–March, India time), and a running number. The running number
lives in the table `shop_invoice_counters` (one row per financial year) and is taken by
`shop_assign_invoice_number`, which:

- assigns a number **once** per order: calling it again for the same order returns the same number;
- runs when an order becomes paid: online payments when Razorpay confirms them, **COD orders
  when they are marked Delivered** (cash collected), or from **Generate invoice** on the order;
- never reuses a number, because invoice numbers are `unique`, and a new financial year starts
  again at `00001`.

Numbers are only issued while **Issue GST invoices** is on in Admin → Settings → Tax.

### 3.8 Before launch: clear test data

Test orders use real invoice numbers and real stock, so clear them before the first real sale.
Do it in the **Supabase SQL Editor**, in this order, and check each `select` before running the
`delete`.

**1. Test orders.** Deleting an order also deletes its items, history, shipments, payments,
refunds and coupon redemptions. It does **not** put stock back, so release it first. This releases
the stock (and coupon use) of every order whose email you used for testing:

```sql
-- See what will be removed:
select order_number, email, status, payment_status, invoice_number, created_at
from shop_orders where email in ('you@example.com');           -- your test email(s)

-- Put their stock back (skips orders that were already cancelled/released):
select shop_release_order_stock(id, 'adjustment', true)
from shop_orders where email in ('you@example.com') and not stock_released;

-- Delete them:
delete from shop_orders where email in ('you@example.com');
```

Test **customer accounts** can be deleted the same way (`delete from shop_customers where email in (…)`).
Their orders are kept, but unlinked from the account.

**2. Invoice counter.** A test COD order that was marked Delivered used `PM/2026-27/00001`. Reset
the counter only if **all** of these are true:

- the test invoice was never given to anyone;
- every order holding a number for that year has been deleted (step 1);
- you do it before the first real invoice.

Ask your accountant if unsure. Otherwise leave it: numbering simply continues from `00002`.

```sql
-- Must return no rows before you reset (no remaining orders hold a number this year):
select order_number, invoice_number from shop_orders where invoice_number like '%/2026-27/%';

-- Next invoice will be …/00001 again:
delete from shop_invoice_counters where financial_year = '2026-27';
```

If a real invoice already exists, **don't** reset or delete anything: GST invoices must stay in an
unbroken series. Cancel a wrong order and refund it instead, so the invoice stays on record.

**3. Sample products.** `shop-seed.sql` adds sample categories, products and collections with no
photos. In **Admin → Products**, archive the samples you won't sell, or delete them; past order
lines keep their name and price. Replace the sample stock figures with real counts. Stock changes
are logged under the reason `adjustment`.

**4. Test coupons.** Delete or deactivate `WELCOME10`, `FLAT100` and `FREESHIP` in
**Admin → Discounts** (or `delete from shop_coupons where code in ('WELCOME10','FLAT100','FREESHIP');`).

**5. Check** that the dashboard shows ₹0 revenue and no orders, the storefront shows only real
products, and the test coupons are rejected at checkout.

### 3.9 Product presentation & discovery

Everything here is switched in **Admin → Store settings → Storefront features**. None of it needs an
outside service or a new environment variable. Run the latest `supabase/shop-schema.sql` once (it is
idempotent) to add the tables/columns below.

| Feature | Default | Where it's set up | What shoppers see |
| --- | --- | --- | --- |
| **Product videos & printing timelapse** | always on (when a product has one) | Product editor → *Videos & printing timelapse* | Extra gallery items with a play / "Print" badge. Videos are muted, load nothing until chosen (`preload="none"`), play on mouse hover and otherwise only when the shopper presses play. Never autoplay with sound. |
| **"No photos" warning** | always on | Product editor and product list | Admin-only: "No photos – shows a placeholder". |
| **Live personalisation preview** | on (`personalisationPreview`) | Product editor → Personalisation → text option → *Show a live preview* (photo, box position %, font, colour, max size) | The typed text drawn over the product photo (SVG). Visual only: the order stores the validated text. |
| **Size reference & compare sizes** | always on (when filled in) | Product editor → variants → *Sizes & size photos per variant* (L × W × H mm, size photo) | Size of the selected option, a "See it next to everyday objects" link, and a **Compare sizes** table when ≥ 2 options have sizes. |
| **Colour swatches** | always on | Product editor → variants → *Colour swatches* (shown for options named Colour / Color / Shade / Finish) | Round swatches (hex colour or uploaded swatch photo). The colour name stays as the screen-reader label and tooltip. Without an admin swatch, common colour names still get a built-in colour. |
| **Frequently bought together** | **off** (`bundlesEnabled`) | **Admin → Bundles** (permission: discounts) | 2–5 items, a saving in % (max 90) or ₹ per set, one **Add all to cart** button. |
| **Recently viewed** | on (`recentlyViewed`) | — | Last 12 products viewed, stored only on the shopper's device (`localStorage`). |
| **Customers also bought** | on (`alsoBought`) | — | Products ordered together with this one (paid/fulfilled orders, last 365 days, cached 1 hour); topped up with same-category products. |
| **Gift finder** (`/gift-finder`) | **off** (`giftFinderEnabled`) | Product editor → *Gift finder* tags; the recipient and occasion lists are in Store settings | Filters by recipient, occasion and budget. Linked from the homepage and any category whose name/slug contains "gift" (e.g. Personalised Gifts). Shows a 404 while switched off. |

**Bundle pricing rules (server-side, in `computeTotals`)**

- The saving applies only while **every** bundle item (and its quantity) is in the cart; each cart unit
  counts towards one bundle. A % saving is taken off the bundle's value; a ₹ saving is per complete set
  and never more than the set's value. The saving is spread over the bundle lines (so GST is right).
- **Coupons don't stack with bundles by default** (`bundlesStackWithCoupons` off): the cart uses whichever
  saving is bigger. If the bundle wins, the code is kept but not used, the cart says why, and it is not
  counted as a redemption. Free-shipping codes still apply. Turn `bundlesStackWithCoupons` on to apply
  coupons to the total after the bundle saving.
- Products with **required personalisation can't be bundled** ("Add all" can't ask for it).
- The order history gets an internal note with the bundle name and saving.

**Video limits**: MP4 or WebM, up to **40 MB**, max 6 per product (5–20 s clips load best). The browser
uploads straight to the `shop-media` bucket with a short-lived signed URL, then the server checks the
file really is MP4/WebM and within the limit, and deletes it otherwise. Removing a video (or the
product) also deletes its files. The site's CSP allows `media-src` from the Supabase origin.

**Database (in `shop-schema.sql`)**: `shop_product_media`, `shop_bundles`, `shop_bundle_items` (RLS on, no
policies — server only); `shop_variants.length_mm/width_mm/height_mm/size_reference_url`;
`shop_products.option_swatches/gift_recipients/gift_occasions`; function `shop_also_bought` (service role only).

### 3.10 Custom printing, quote pay links and bulk pricing

All three are **off by default** (Admin → Store settings → *Storefront features*). They need no new
environment variables: custom prints use the existing private quote bucket (`SUPABASE_QUOTE_BUCKET`,
default `quote-uploads`) and pay links use Razorpay (§3.3). The Integrations card shows
"Private model storage (custom print)" as configured when Supabase is.

| Feature | Setting | Where it's set up | What customers see |
| --- | --- | --- | --- |
| **Custom print** (`/custom-print`) | **off** (`customPrintEnabled`), colours in `customPrintColours` | Materials and their ₹/g rates: Supabase `materials` (same as the quote form), else `src/config/pricing.ts` | Upload an STL / OBJ / 3MF (up to 50 MB, or `UPLOAD_MAX_FILE_MB` if lower), see it in 3D, pick process, material, colour, quality (draft / standard / fine) and quantity, see the price, add a "Custom 3D print" line to the cart. Prepaid only. Linked from the shop footer and sitemap while on; a 404 while off. |
| **Pay links** (`/pay/<secret>`) | **off** (`payLinksEnabled`) | **Admin → Pay links** (permission: `quotes` — owner and manager) | A page with the fixed items, delivery and total, the validity date, an address form and "Pay securely" (Razorpay). |
| **Bulk / B2B tiers** | **off** (`bulkTiersEnabled`) | Product editor → *Bulk / B2B pricing* (`10:5, 50:12` = 10+ pieces 5 % off, 50+ 12 % off); per-variant tiers with *Bulk tiers per variant* | "Buy more, save more" table on the product page, the discount in the cart and checkout ("Bulk discount"). |
| **Request bulk quote** | `bulkQuoteMinQty` (default 100; 0 = off), per product *"Request bulk quote" from* | Product editor → *Bulk / B2B pricing* | "Need 100+ pieces? Request a bulk quote" on the product page, and a **Request bulk quote** button once the quantity reaches the threshold (or the cart maximum). Creates an enquiry of type `bulk` in the main site's `enquiries` table and emails the team and the customer. |

**Custom print — how the price is made (never from the browser)**

1. The browser asks for a signed upload URL (`POST /api/custom-print`, step `sign`). STEP files and files
   over the size limit are sent to the quote form instead. The file goes straight to the **private**
   bucket under `shop-custom/<shopper>/…` (the shopper folder is a hash of their cart identity).
2. Step `measure`: the server downloads the stored file, checks the real type from its bytes (same
   sniffing as the quote form), parses it on the server (`src/shop/lib/model-parse.ts`: binary/ASCII STL,
   OBJ, 3MF with components, transforms and units; zip-bomb and 2 million-triangle limits) and measures it
   with the site's `analyzeTriangles`. Bad files are deleted. The measurement is stored in `shop_custom_prints`.
3. Steps `price` / `add`: `priceCustomPrint()` runs the main site's `estimate()` with live material
   rates, then the quality factor (draft × 0.9, fine × 1.3), the ₹300 minimum and GST when prices include
   tax. Anything the instant estimate would send to a person — more than 20 pieces, over ₹25,000,
   unreadable or empty models, unknown materials, very detailed meshes — shows **Request a quote**.
4. The cart line's price is the one stored when it was added. `shop_place_order` locks the print and
   refuses the order if the print isn't in this shopper's cart at that price and quantity, or was already
   ordered (`SHOP_CUSTOM_CHANGED`). The print is reserved while the payment is pending and marked
   `ordered` by `shop_mark_order_paid`.
5. Custom prints can't be paid in cash (COD and partial COD are hidden, like personalised items),
   coupons never apply to them, and their quantity can't be changed in the cart (remove and price again).
6. The admin order page shows the model's size and a **Download model** link (signed, 1 hour).
7. The shop cron (§3.5) deletes prints nobody bought after 30 days, and uploads that were never measured
   after a day.

**Pay links — quote to order**

- Admin → Pay links → *New pay link*: optionally start from a recent enquiry (prefills name, email,
  phone, title, quantity and quoted amount), enter items (description, quantity, unit price in the store's
  price convention, GST %, HSN), delivery charge, validity (1–90 days) and a note. The link is shown
  **once** (only a SHA-256 of the secret is stored) and can be emailed to the customer. *New link*
  re-issues it (the old URL stops working); *Cancel* stops it. All actions are audit-logged.
- Linking an enquiry moves it to `quotation_sent`; paying moves it to `approved`.
- Paying creates a normal shop order (`shop_orders.pay_link_id`, items without a product) through
  `shop_place_order`, which checks under a row lock that the link is active and unexpired and allows one
  live order per link. `shop_mark_order_paid` marks the link `used`, so it works only once; opening it
  afterwards shows "This order has been paid" with a link to the order. A new attempt with a corrected
  address cancels the earlier unpaid order. Pay-link orders are prepaid only, never touch the
  customer's cart and get no coupons.
- The page is `noindex` and sends no referrer, so the secret doesn't leak.

**Bulk tiers — pricing rules (server-side, in `computeTotals`)**

- The best tier reached by the pooled quantity applies: product-level tiers pool every option and
  personalisation of the product; variant tiers count that variant only and override the product's.
- Order: bulk tiers → bundles (on the price after the tier) → coupons (on the price after both; a coupon's
  minimum order is still checked on the full value) → shipping → GST. A line is never discounted below zero.
- Tiers apply only while `bulkTiersEnabled` is on; turning it off restores normal prices immediately.

**Database (in `shop-schema.sql`, v4 block)**: `shop_products.bulk_tiers / bulk_quote_min_qty`,
`shop_variants.bulk_tiers`, tables `shop_custom_prints` and `shop_pay_links` (RLS on, no policies),
`shop_order_items.custom_print_id`, `shop_orders.pay_link_id`, function `shop_expire_custom_prints`
(service role only). `shop_place_order` and `shop_mark_order_paid` were extended for custom prints and
pay links; catalogue orders behave exactly as before.

**Manual test**

1. Store settings: turn on *Custom print*, *Pay links*, *Bulk / B2B quantity discounts*.
2. `/shop/custom-print` at 375 px: upload an STL → 3D preview and size → change material, quality,
   quantity (price updates) → set quantity 21 → "Request a quote" → back to 1 → Add to cart. Upload a
   `.step` file → quote message. Checkout: COD is hidden; pay with Razorpay test UPI; admin order shows
   *Download model*.
3. Product editor: tiers `10:5, 50:12` → product page shows the table → add 10 → cart shows
   "Bulk discount". Set *"Request bulk quote" from* 20 → submit the form → enquiry appears in Supabase
   `enquiries` (type bulk) and emails go out.
4. Admin → Pay links: create a link (validity 1 day) → open it in a private window → pay → link shows
   "paid", second payment impossible; the order has the quote items. Cancel another link → its page says
   cancelled.

## 4. Environment variables (shop)

All documented in `.env.example`. ★ = secret.

| Variable | Required | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_SHOP_URL` | yes | Public storefront URL (canonical links, emails, webhooks) |
| `NEXT_PUBLIC_SHOP_BASE_PATH` | yes | `/shop` inside the main site; empty on the subdomain |
| `SHOP_HOST` | subdomain | e.g. `shop.3dprintmonk.com` — enables the host rewrite |
| `SHOP_REDIRECT_MAIN` | no | `true` to 308-redirect `www…/shop/*` to the subdomain |
| `SHOP_COOKIE_DOMAIN` | no | `.3dprintmonk.com` to share customer sign-in across subdomains |
| `SHOP_ADMIN_SETUP_TOKEN` ★ | first run | Unlocks `/shop/admin/setup` |
| `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` ★ | online payments | Razorpay API keys |
| `RAZORPAY_WEBHOOK_SECRET` ★ | online payments | Webhook signature secret |
| `DELHIVERY_API_TOKEN` ★ / `DELHIVERY_API_BASE` / `DELHIVERY_WEBHOOK_SECRET` ★ | Delhivery | Live tracking (and optional scan-push webhook) |
| `SHIPROCKET_EMAIL` / `SHIPROCKET_PASSWORD` ★ / `SHIPROCKET_PICKUP_LOCATION` / `SHIPROCKET_PICKUP_PINCODE` | optional | Shiprocket API user |
| Existing: `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` ★, `RESEND_API_KEY` ★, `EMAIL_FROM`, `BUSINESS_NOTIFICATION_EMAIL`, `IP_HASH_SALT` ★, `CRON_SECRET` ★ | yes | Shared with the main site |

Use separate Supabase projects and Razorpay **test** keys for development/staging, and live keys only
in production.

## 5. Moving to shop.3dprintmonk.com

The same codebase can be deployed a second time for the subdomain (or the one deployment can serve both hosts):

1. DNS: add `shop` → your host (Hostinger: Domains → DNS → CNAME/A).
2. On the **shop deployment** set:
   ```
   NEXT_PUBLIC_SHOP_URL=https://shop.3dprintmonk.com
   NEXT_PUBLIC_SHOP_BASE_PATH=
   SHOP_HOST=shop.3dprintmonk.com
   SHOP_COOKIE_DOMAIN=.3dprintmonk.com   # optional: shared customer login
   ```
3. On the **main site** set `NEXT_PUBLIC_SHOP_URL=https://shop.3dprintmonk.com`,
   `NEXT_PUBLIC_SHOP_BASE_PATH=` and optionally `SHOP_HOST=shop.3dprintmonk.com` +
   `SHOP_REDIRECT_MAIN=true` (old `/shop` links redirect). The header **Shop** button then links to the subdomain.
4. Update the Razorpay webhook URL to `https://shop.3dprintmonk.com/api/payments/razorpay/webhook`
   and the cron URL to `https://shop.3dprintmonk.com/api/cron`.
5. Rebuild (`NEXT_PUBLIC_*` values are baked in at build time).

**Which routes answer on `SHOP_HOST`.** Every path is served from the shop (`/products` → `/shop/products`,
`/api/cron` → the shop's 15-minute job), **except** these main-site operational routes, which stay reachable
so a shop-only deployment can still run them (each needs its own secret):

| Path on SHOP_HOST | Purpose |
| --- | --- |
| `/api/cron/cleanup-uploads` | Daily cleanup of abandoned quote uploads — schedule it on the deployment that serves the main site's quote form (if the shop deployment is the only one, schedule it here) |
| `/api/health?key=CRON_SECRET` | Setup diagnostics |
| `/api/revalidate` | Refresh cached materials/portfolio |

The main site's public forms (`/api/quote`, `/api/uploads`, `/api/contact`) are **not** exposed on the shop host;
the shop doesn't use them. The rule lives in `src/shop/routing.ts` (tested in `src/shop/routing.test.ts`).

Admin cookies are always host-only and `SameSite=Strict`; customer cookies are shared only when
`SHOP_COOKIE_DOMAIN` is set. No CORS is needed — the shop's API is same-origin with its pages.

## 6. Testing

```bash
npm test          # unit tests (pricing, auth, CSRF coverage, routing, webhooks, rate limits …)
npm run test:sql  # database security tests on a throwaway PostgreSQL (needs PostgreSQL 15+ installed,
                  # or set TEST_DATABASE_URL): function grants, durable limits, lockout, one-time setup
```

`test:sql` runs `schema.sql → seed.sql → shop-schema.sql → shop-seed.sql` on a database that mimics a
fresh Supabase project (`supabase/tests/supabase-bootstrap.sql`: API roles + Supabase's default grants),
asserts that `anon`/`authenticated` cannot execute any `shop_*` function while `service_role` can run the
whole order flow, then re-runs `shop-schema.sql` on a database seeded with the old unsafe grants to prove
it repairs them.

- `src/shop/lib/shop-lib.test.ts` — pricing (inclusive/exclusive GST, CGST/SGST/IGST, coupons, caps,
  free shipping, COD), mobile/GSTIN/state helpers, personalisation, CSV, checkout validation.
- `src/shop/lib/bundles.test.ts` — bundle savings (complete sets only, % / ₹, caps, one bundle per unit)
  and how they combine with coupons.
- `src/shop/lib/discovery.test.ts` — preview fitting, swatches, recently viewed list, gift finder
  filters, video type sniffing, size comparison.
- `supabase/tests/discovery.test.sql` — RLS on every `shop_*` table, `shop_also_bought`, bundle and media constraints.
- `src/shop/lib/phase2.test.ts` — bulk tiers in `computeTotals` (pooling, coupons and bundles on the
  tier price, GST, coupons never on custom prints), tier text parsing, server model readers (STL/OBJ/3MF,
  units, transforms, limits), custom print pricing and quote fallbacks, pay link totals, states and validation.
- `supabase/tests/custom-print.test.sql` — custom print price/owner/status checks in `shop_place_order`,
  single use after payment, pay link expiry / one live order / used after payment, cleanup function.
- `src/shop/server/server.test.ts` — scrypt hashing, Razorpay checkout & webhook signatures,
  invoice amount-in-words, delivery estimates, role permissions (incl. `quotes` for pay links).
- The SQL functions were exercised against PostgreSQL 16 (idempotent checkout, out-of-stock
  rollback, coupon limits, idempotent payment, single invoice number, single stock release,
  negative-stock guard).

**Manual end-to-end checklist (staging with test keys)**: register → verify email → add personalised
item → apply `WELCOME10` → checkout with Razorpay test UPI → confirm emails + invoice → admin: add
tracking, mark shipped/delivered → customer timeline → refund → stock restored. Repeat as guest with COD.

## 7. Third-party services needing keys

| Service | Needed for | Keys / config |
| --- | --- | --- |
| Supabase | Database, product image storage | URL, service-role key (existing) |
| Resend | All shop emails | API key, verified domain (existing) |
| Razorpay | UPI / cards / net banking / wallets, refunds | Key id, key secret, webhook secret |
| Delhivery | Live shipment tracking | API token (+ optional webhook secret) |
| Shiprocket *(optional)* | Courier serviceability, AWB generation | API user email/password, pickup location |
| Cron runner | Releasing unpaid stock, clean-up | `CRON_SECRET` (existing) |

## 8. Known limitations / next steps

- Supabase JS has no client-side transactions, so multi-step admin edits (product + images + variants)
  are applied step by step; failures are reported and safe to retry. All customer-facing money and stock
  operations run inside the PostgreSQL functions.
- Invoices are HTML (print / save as PDF from the browser). A server-side PDF renderer can be added later.
- The in-memory rate limiter is per process (fine for a single Hostinger Node app; use Redis/Upstash if you scale out).
- Delhivery is used for tracking; AWBs are created in the Delhivery panel and pasted into the order (automatic AWB/manifest creation through Delhivery's API can be added next).
- Shiprocket tracking webhooks are not wired yet.
- Email verification links are single-use; some corporate mail scanners pre-open links — customers can resend from their account.
