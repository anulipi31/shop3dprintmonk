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
| **Orders** | Confirmation page & emails, secret order links for guests, status timeline (incl. *Printing*), shipment tracking links, GST invoice (print / save as PDF / download), retry payment, customer cancellation (with automatic refund), buy again. |
| **After purchase** | WhatsApp order updates (opt-in), photo of the finished item before dispatch, self-service returns and replacements with photos, review requests with photo-review rewards (verified buyers only), opt-in "order again" and occasion reminders (§3.12). All off by default. |
| **Accounts** | Register, sign in/out, email verification, forgot/reset password, profile, password change (signs out other devices), address book, order history, wishlist, account deletion request. |
| **Admin** | Separate login with roles (owner/manager/staff/production; pay links need the `quotes` permission: owner and manager; production sees only the production queue, job sheets and filament), dashboard with date filters and revenue chart, products (multi-image upload & reordering, variants generator, SKUs, stock, sale prices, dimensions/weight, specs, personalisation builder, GST/HSN, SEO, scheduling, featured/bestseller/new, CSV import/export), categories, collections, banners & homepage sections, production queue, job sheets, filament & printers, courier labels, bulk actions, Tally export, message templates, analytics, orders (search, filters, status workflow, payment confirmation, shipments & tracking, Shiprocket, invoices, refunds, cancellations, notes, CSV export), customers (profile, orders, addresses, notes, suspend, GDPR/DPDP erasure, CSV export), inventory (low/out filters, adjustments, movement history), discounts, reviews moderation, team & activity log, store settings (business/GST, tax, payments, shipping methods & rates, PIN rules, notifications, policies). |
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
- **Shiprocket:** the one-click Shiprocket booking is disabled for these orders. Book them with
  Delhivery (§3.14, it collects just the balance) or in Shiprocket yourself as COD for the balance
  amount, then enter the AWB on the order.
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
  checks use the Shiprocket API and orders get a **Create shipment · Shiprocket** button (label and
  pickup too — see §3.14).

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
tokens, abandoned guest carts and unbought custom-print uploads (§3.10). When switched on (§3.11) it also flags or
cancels unconfirmed COD orders and sends abandoned-cart reminders, (§3.12) review requests, occasion campaigns
and "order again" reminders, (§3.13) expires loyalty points and rewards referrers, and (§3.14) prunes old
analytics events. Keep the existing daily `/api/cron/cleanup-uploads` job too.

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
| **Live personalisation preview** | on (`personalisationPreview`) | Product editor → Personalisation → text option → *Show a live preview* (photo, box position %, font, colour, max size) | The typed text is drawn on the **main product photo** in the gallery (with a "Live preview" label; the gallery switches to the preview photo as the customer types; on phones a "See it on the photo" link scrolls up to it). A "Font" / "Style" choice changes the lettering (Script, Stencil, sans, serif, typewriter, rounded — matched by name). Picking a colour shows a photo whose alt text names that colour (e.g. "White on Blue") if there is one; otherwise, for two-colour names "A on B", the preview draws plate A with lettering B (the first colour is assumed to be the one in the main photo). Visual only: the order stores the validated text. |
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

### 3.11 Checkout and payment (Phase 3)

Every feature below is **off by default**. Switch them on in **Admin → Store settings** (Payments and
Storefront sections). Features that need an outside service stay off until its environment variables
are set, and **Integrations** shows "not configured" for each missing one.

| Feature | Setting(s) | Needs |
| --- | --- | --- |
| UPI first in the Razorpay window | Payments → *Show UPI first* | Razorpay keys |
| Discount for paying online | Payments → *Discount for paying online* (₹ or %, max ₹) | Razorpay keys |
| COD confirmation | Payments → *Ask COD customers to confirm*, *flag after X h*, *auto-cancel after Y h* (0 = off) | Nothing (email); WhatsApp/SMS optional |
| PIN code autofill | Storefront → *Fill city and state from the PIN code* | Nothing (state); `PINCODE_LOOKUP_URL` for the city |
| One-time code sign-in | Storefront → *Sign in with a one-time code* | Nothing (email); WhatsApp/SMS for mobile codes |
| Abandoned cart reminder | Storefront → *Abandoned cart reminders*, *after N hours*, *coupon % / days* | Nothing (email); WhatsApp optional |

**UPI first.** When Razorpay is configured and the setting is on, the checkout passes Razorpay a
display `config` that puts a "Pay using UPI" block first (QR code on desktop, UPI app buttons on mobile —
Razorpay's own UPI flow). Other methods stay available below it. No separate gateway.

**Discount for paying online.** Applied in `computeTotals` only when the payment method is `razorpay`
(not COD, not partial COD), after bulk tiers, bundles and coupons, on what the items still cost, then
capped. It is spread over the lines (so GST is worked out on the discounted price) and stored in
`shop_orders.prepaid_discount` (a database check refuses it on non-online orders). It never makes a
customer lose free shipping — the free-shipping threshold ignores it. The checkout shows "Save ₹X" on
the online option; the cart, order pages, invoices and emails show it as its own line. Percent is
limited to 50%.

**COD confirmation.** After a COD or partial-COD order is placed (or its advance is paid), the customer
gets a message asking them to confirm: WhatsApp template first, then MSG91 SMS, otherwise an email. The
message has a link to `/confirm/<token>` (only the token's hash is stored; opening the link changes
nothing — the customer taps *Confirm my order*, a POST). With the WhatsApp webhook set up they can also
just reply **YES** (or **NO**, which flags the order for a call). Order pages show the same button.
In the admin, orders list filters *Awaiting COD confirmation* / *COD unconfirmed*, and each order has a
panel with *Mark confirmed* and *Resend request*. The cron flags orders still unconfirmed after X hours;
if *auto-cancel* is set (Y > X), full-COD orders still unconfirmed after Y hours are cancelled (stock
released, customer emailed). Partial-COD orders are never auto-cancelled (an advance was paid) — only flagged.

**PIN code autofill.** Typing a valid PIN fills the state from the PIN prefix (offline table of postal
circles). With `PINCODE_LOOKUP_URL` set, `/api/pincode?place=1` also asks the lookup service (4 s timeout,
cached in memory and in `shop_pincode_cache` for 30 days) and fills the city. Only empty fields, or ones
still holding the last filled value, are changed — the customer's own edits win.

**One-time code sign-in.** The sign-in page gets *Password* / *One-time code* tabs, and checkout offers
"Get a one-time sign-in code". Codes are 6 digits, valid 10 minutes, 5 wrong tries then the code is
burnt (`shop_login_code_check`, atomic under a row lock), stored only as salted SHA-256 hashes
(`shop_login_codes`). Limits (durable, `shop_rate_limits`): 6 sends per IP / 10 min, 3 per address /
15 min, 30 s between codes, 10 checks per address / 15 min. Email codes sign in, or create a verified
account; mobile codes (when a messaging provider with an OTP template is set up) only sign in an
existing account with that mobile, and the answer never reveals whether one exists. Password sign-in is
unchanged.

**Abandoned cart reminder.** A cart is eligible when the shopper is signed in, or typed an email/mobile
at checkout **and** ticked the marketing box (its wording says one cart reminder may be sent). Unticking
clears the saved contact. The cron sends **one** reminder per cart once it has been idle N hours (and
is under 7 days old): an email, plus WhatsApp if the shopper also ticked *Also send on WhatsApp* and a
`cart_reminder` template is configured. Optionally a single-use coupon (`CART-XXXXXXXX`, % off, one use,
expires after the set days) is created and applied by the link. It is skipped when the address
unsubscribed from the newsletter, opted out of cart reminders, or an order was placed since. Links:
`/cart/restore/<token>` (restores the items into whoever opens it — the page's script does it by POST,
so link previews do nothing) and `/cart/unsubscribe/<token>` (button → `shop_cart_reminder_optouts`,
stores only hashes). After an order the cart's reminder state resets.

**WhatsApp setup.** Create templates in WhatsApp Manager (variable order in `.env.example`), set
`WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID` and the template names. For YES/NO replies, set
`WHATSAPP_APP_SECRET` and `WHATSAPP_VERIFY_TOKEN`, then add the webhook
`<NEXT_PUBLIC_SHOP_URL>/api/messaging/whatsapp` with that verify token and subscribe to `messages`.
Every incoming request is checked against `X-Hub-Signature-256`; each message is handled once.
User text (names) is stripped of control characters and trimmed before it goes into any template.

**SMS (MSG91) setup.** Set `MSG91_AUTH_KEY` and the Flow template ids (DLT-approved); variables are sent
as `var1`, `var2`… in the same order as WhatsApp. SMS is used when WhatsApp isn't configured or fails.

**Manual test (staging, test keys):**
1. Payments: turn on *Show UPI first* and *Discount for paying online* (5%, max ₹100). Checkout shows
   "Save ₹…" on *Pay by UPI or online*; the summary shows *Online payment discount*; switch to COD → it
   disappears. Pay with Razorpay test UPI → the UPI block is first; the invoice shows the discount line.
2. Turn on *Ask COD customers to confirm* (flag after 1 h). Place a COD order → an email/WhatsApp with
   the confirm link arrives → open it → *Confirm my order* → admin order panel shows *COD confirmed*.
   Place another, set `cod_confirm_sent_at` back 2 h in Supabase, run the cron → orders list shows
   *COD unconfirmed*. With *auto-cancel* 3 h and 4 h old → the cron cancels it and releases stock.
3. Turn on *Fill city and state from the PIN code*. Type `400001` → state becomes Maharashtra (and
   city Mumbai with `PINCODE_LOOKUP_URL`). Edit the city → typing the PIN again keeps your edit.
4. Turn on *Sign in with a one-time code*. Sign in → *One-time code* → enter your email → enter the
   code from the email. Five wrong codes → "Too many wrong codes". Password sign-in still works.
5. Turn on *Abandoned cart reminders* (after 1 h, 10% coupon). As a guest, add an item, type your email
   at checkout, tick the marketing box, leave. Set the cart's `updated_at` back 2 h, run the cron →
   reminder email with a code → the link restores the cart with the coupon applied. *Don't send me
   cart reminders* → button → no further reminders to that address.

### 3.12 After purchase (Phase 4)

Everything here is **off by default** and switched on in **Admin → Store settings → After purchase**.
Run the latest `supabase/shop-schema.sql` first (adds the *Printing* status, `shop_returns*`,
`shop_reminder_*` tables, review photo columns and the `shop_request_return` / `shop_return_stock`
functions — all RLS-locked and service-role only). Re-running it is safe.

**Printing status and photo before dispatch.** Orders now go *Processing → Printing → Ready for
shipment*. Customers can't cancel once printing has started. While an order is in production the admin
order page has a **Photo before dispatch** card: upload one JPG/PNG/WebP (checked from its bytes, stored
in the private bucket). The customer sees it on their order page (signed link, 1 hour) and — unless you
untick *Send it to the customer* — gets it by WhatsApp (image template) or email.

**WhatsApp order updates** (*Send order updates on WhatsApp*). At checkout a tick box *Send me order
updates on WhatsApp* appears when WhatsApp is configured; it's ticked by default for COD and partial COD
and off for prepaid. Updates: confirmed, printing, photo, shipped (courier + tracking link), out for
delivery (from Delhivery scans or a shipment set to *Out for delivery*), delivered. Each needs an approved
template (`WHATSAPP_TEMPLATE_ORDER_*`, variables listed in `.env.example`). Every send and failure is
logged on the order history (internal notes). When WhatsApp isn't set up, the template is missing, the
customer didn't opt in, or the send fails, *printing / photo / out for delivery* go by email; confirmed,
shipped and delivered always keep their existing emails. "Confirmed" isn't sent when the COD confirmation
request already went by WhatsApp.

**Returns and replacements** (*Let customers request returns*, window in days, *Offer replacements*).
On a delivered order (signed-in *My orders* or the guest order link) inside the window the customer taps
*Return or replace*, picks items and quantities, a reason, optional details and up to 4 photos (shrunk in
the browser, byte-checked on the server, kept private). Personalised and custom-printed items can only
come back as damaged, defective, wrong or incomplete, and those reasons need a photo. Quantities are
checked again under a row lock in `shop_request_return`, so two requests can't claim the same units.
The team gets an email; requests appear in **Admin → Returns** and on the order page, where staff can
*Approve / Reject (note required) → Mark received → Refund* (amount pre-filled with what was paid per
unit; runs the normal refund — Razorpay or recorded manually — and needs the *refunds* permission) or
*Send replacement* (takes stock for the replacement), optionally *Put the returned items back in stock*,
then *Close*. Every step is logged on the order history, written to the audit log and emailed to the
customer.

**Review requests and photo rewards.** With *Send review requests* on, the cron sends one request N days
after delivery (WhatsApp `review_request` for customers who opted in to updates, otherwise email) with a
private link `/review/<token>` (only its hash is stored). Only verified buyers can review: through that
link, or signed in with a paid order of the product (others get "Only customers who bought this product
can review it"). Reviews can carry up to 3 photos; they stay private until a moderator approves the review,
then a copy is published under `shop-media/reviews/`. With *Photo review reward* > 0 %, approving a review
with photos emails the customer a one-use coupon (`THANKS-…`, valid for the set days) once.

**Re-order and occasion reminders** (*Send reminders*). Customers opt in with *Remind me* on their order
page. **Admin → Reminders** (owners and managers) creates occasion campaigns — subject, message, date,
"send from N days before", optional coupon code and a button link on the shop — and schedules them; the
cron sends in batches of 200 to subscribers only, once each. *"Order again" reminder N days after
delivery* (0 = off) emails subscribers once per order with a link to the order page and its *Buy again*
button. Every email has an unsubscribe link (`/reminders/unsubscribe/<token>`, a page with a button so
mail scanners can't unsubscribe anyone); unsubscribed addresses and addresses that left the newsletter
are never emailed.

**Manual test (staging):**
1. Store settings → After purchase: turn everything on (window 7 days, review after 1 day, photo reward
   10 %, "order again" after 1 day).
2. Place a COD order → the WhatsApp box is ticked. Admin: *Processing → Printing* → order history shows
   *Email update "Printing" sent* (or WhatsApp). Upload a photo → the customer order page shows *Your
   finished item*. Mark shipped → delivered.
3. On the customer order page: *Return or replace* → pick 1 item, *Arrived damaged*, add a photo → *Request
   RT-… sent*. Admin → Returns → open → *Approve* → *Mark received* (tick restock) → *Refund* → the
   customer gets an email at each step and the order history lists each step.
4. Set the order's `delivered_at` back 2 days in Supabase and run the cron → review request email → open
   the link → review with a photo → Admin → Reviews → *Approve* → the photo shows on the product page and
   a `THANKS-…` code is emailed. A signed-in customer who never bought the product can't review it.
5. Order page → *Remind me*. Admin → Reminders → new campaign dated within 7 days → *Schedule* → run the
   cron → email with an unsubscribe link → *Stop reminders* → the next campaign skips that address.

### 3.13 Loyalty and marketing (Phase 5)

Run the latest `supabase/shop-schema.sql` first (adds `shop_loyalty_ledger`, `shop_referral_codes`,
`shop_referrals`, `shop_campaigns`, `shop_looks`, the gift / points / referral columns on `shop_orders`
and the `shop_loyalty_*` functions — all RLS-locked with no public policies, functions service-role only).
Re-running it is safe. **No new environment variables**: nothing here uses an outside service. Every
switch is in **Admin → Store settings → Loyalty & marketing**, and everything that changes checkout or
prices is **off by default**.

| Setting | Default | What it does |
| --- | --- | --- |
| Loyalty points | off | Earn and redeem points |
| Points per ₹100 spent | 2 | Earned on what the items cost after discounts (shipping, COD and gift-wrap fees excluded), when the order is marked *Delivered* |
| Value of 1 point (₹) | 1 | |
| Max % of an order paid with points | 20 (1–50) | Of the items' price after every other discount |
| Minimum points to redeem | 50 | |
| Points expire after (days) | 365 (0 = never) | Oldest points are used first |
| Referral programme | off | |
| Friend's discount (₹) / minimum order (₹) | 100 / 499 | First order only |
| Referrer's reward (₹) | 100 | A single-use `REF-…` code, valid for *reward valid (days)* (90) |
| Max rewards per referrer | 10 (0 = no limit) | |
| Referral discount combines with coupons | off | When off, the bigger saving is used |
| Festival campaigns | on | When off, no campaign goes live |
| Gift options / gift wrap / wrap price | off / off / ₹49 | Message length limit 200 (20–500) |
| Shop the look / section title | off / "Shop the look" | |

**Loyalty points.** Signed-in customers see *Use N points, save ₹X* in the checkout summary. Points are
applied in `computeTotals` after every other discount (so they never cost free shipping), and
`shop_place_order` re-checks the balance under a row lock on the customer — two tabs can't spend the same
points. Everything is a row in `shop_loyalty_ledger` (*earn / redeem / restore / reverse / expire /
adjust*). Points are earned once per order when it's marked *Delivered*. Cancelling gives spent points
back and takes earned points away; a refund does both in proportion to the amount refunded (never
twice). The cron writes expiry rows. Customers see their balance, what expires in the next 30 days and
their history in **My account → Rewards**; staff see it on the customer's admin page and can add or take
away points with a reason (audit-logged, the balance can't go below zero). **Admin → Points & referrals**
shows the totals.

**Referrals.** Each signed-in customer gets a code and a link `/r/<CODE>` under **My account → Rewards**
(copy, WhatsApp share, system share). Opening the link stores the code in an httpOnly cookie for 30 days
and shows *A friend invited you* on the homepage. At checkout the friend gets the discount on their
first order above the minimum. Self-referral is refused when the friend's account, email (Gmail dots and
`+tags` ignored), phone, delivery address (PIN + first line), network (hashed IP of the referrer's recent
orders) or device (the referrer's cart keys) matches the referrer, and the database re-checks account,
email, phone, "first order" and "one referral per friend" when the order is placed. The cron rewards the
referrer once the friend's order is delivered and the return window has passed with no return; cancelled,
refunded or returned orders are voided. Rewards are emailed as a single-use code. Staff can void a
pending referral in **Admin → Points & referrals**.

**Festival campaigns.** **Admin → Campaigns** (owners and managers): start from the Diwali, Rakhi, Holi or
Christmas preset (name and slug only — the content is yours) or a blank one. A campaign has a start and
end (India time), a headline and description, an optional coupon and collection, and ticked banners.
While it's switched on and inside its dates the homepage shows a campaign band (headline, coupon code,
collection link and 4 of its products) and its banners; before and after, its banners are hidden and its
coupon says *This code isn't active yet* / *This offer has ended*. Nothing has to be scheduled: the
homepage refreshes every minute. Deleting a campaign switches its banners off.

**Gift options at checkout.** *Gift wrap (+₹X)* is added as a fee (GST at the shipping rate). *This is a
gift* opens a card message (character counter, limit from settings, checked again on the server) and
*Hide prices on the packing slip*. The admin order page shows a **Gift order** panel and every order has
**Packing slip / job sheet** (`/admin/api/orders/<id>/slip`): items, personalisation, GIFT WRAP / MESSAGE
CARD / NO PRICES flags and the message printed in a cut-out card. All text is escaped.

**Shop the look.** **Admin → Homepage & content → Shop the look**: upload a photo from your Instagram post
(JPG/PNG/WebP up to 8 MB, checked from its bytes) or paste an image link, which is downloaded once into
`shop-media/looks/` (https only, private and internal addresses refused at every redirect, 8 MB / 10 s
limit). Link up to 12 products and, optionally, the Instagram post. The homepage grid opens a dialog
(loaded only when tapped) listing the products. The shop never calls Instagram.

**Scheduled job.** The 15-minute cron (§3.5) also expires points and processes referral rewards.

**Manual test (staging):**
1. Store settings → Loyalty & marketing: turn on points, referrals, gift options and gift wrap, Shop the
   look.
2. Customer A: place an order, admin marks it *Delivered* → order history shows *N loyalty points
   earned*; My account → Rewards shows the balance. Admin → customer → *Adjust points* +100.
3. Customer A: checkout again → tick *Use N points* → total drops by at most 20 %. Cancel that order in
   admin → the points come back once.
4. Copy A's referral link; in a private window open it → *A friend invited you*. Check out as new customer
   B with a different email/phone/address → *Referral discount* row. Try again with A's phone → refused
   ("you can't use your own link"). Mark B's order delivered, set `delivered_at` back past the return window,
   run the cron → A gets a `REF-…` code by email.
5. Admin → Campaigns → *Diwali* → add dates (start now), a coupon, a collection and a banner, switch on →
   homepage shows the band and banner; set the end in the past → both disappear and the coupon is refused.
6. Checkout with *Gift wrap*, *This is a gift* (message) and *Hide prices* → admin order → *Gift order*
   panel → *Print packing slip* shows the card and no prices.
7. Admin → Homepage & content → *Add a look* (upload) → link 2 products → homepage → tap the photo.
8. Repeat 3–7 at 375 px wide.

### 3.14 Print farm, labels and admin tools (Phase 6)

Run the latest `supabase/shop-schema.sql` first. It's idempotent and adds:
- the **production** role;
- `shop_printers`, `shop_filament_spools`, `shop_filament_movements`, `shop_message_templates` and
  `shop_events` (RLS on, no public policies);
- columns for the production stage, priority and due date; printer, spool and grams per item;
  label and pickup per shipment; filament per variant;
- the functions `shop_filament_deduct`, `shop_filament_adjust`, `shop_analytics` and `shop_events_prune`
  (service role only).

Settings are under **Admin → Store settings → Production & shipping labels**:

| Setting | Default |
| --- | --- |
| Take filament off the spool when printing starts | off |
| Email the admins when a spool runs low | on |
| Parcel weight and size for courier bookings | 500 g, 20 × 15 × 10 cm |
| Book the pickup when a label is created | on |
| First-party analytics | off |
| Keep analytics events for | 395 days |

**Roles.** Owner, manager, staff and the new **production** role. A production account sees the
production queue, job sheets and **Filament & printers** only. It sees no prices (spool costs are hidden
too), and of the customer only the name and city. It lands on the board after signing in. Analytics and
Message templates are for owners and managers. The full matrix is on **Team & roles**.

**Production queue workflow** (**Admin → Production**):
1. Every confirmed order appears in **To print**. A COD order whose customer hasn't confirmed it shows
   a badge and can't move on until they do.
2. Open *Assign / details* on a card to set the priority (urgent cards go first), a due date (default:
   order date + processing days, Monday–Saturday), and a printer and filament spool per item.
3. Move cards by dragging them, or with the ← / → buttons (these work on phones):
   *To print → Printing → Finishing → QC → Packed*. The order status follows: To print = Processing;
   Printing, Finishing and QC = Printing (the customer gets the usual "Now printing" update); Packed =
   Ready for shipment. Every move is written to the order history (team only).
4. Filter the board by printer (or "not assigned"), material and due date (overdue, today, this week).
5. **Job sheets**: one per card, or *Job sheets A5 / A4* for every card shown. Each sheet lists the
   order number, SKU, variant, colour and material, quantity, personalisation and gift message in large
   type, the printer and spool, and tick boxes. Custom-print 3D files get a download link valid for
   1 hour. The QR code opens the order; for the production role it opens the order's card on the board.
   All text is escaped.
6. Status changes made on the order page or with bulk actions keep the board in step.

**Filament & printers** (**Admin → Filament & printers**):
- Add spools: material, colour, brand, weight, cost and low-stock weight. Correct the weight with
  *Adjust* (+ for a new reel, − for waste). Every change is logged, and a spool never goes below zero.
- Add or retire printers.
- *Material usage* records what each variant is printed in and the grams per unit. *Fill empty…*
  copies the product's material and colour option.
- *Running low* lists the low spools and the products whose colour has only low spools, or no spool.
- With *Take filament off the spool when printing starts* on, moving an order to Printing deducts
  grams × quantity from each item's assigned spool. This happens once per item and under a lock. When
  a spool reaches its low-stock weight, the admins get one email; the alert resets when it's refilled.

**Courier labels.**
- Shiprocket works once `SHIPROCKET_*` is set. Delhivery needs `DELHIVERY_API_TOKEN` and
  `DELHIVERY_PICKUP_LOCATION` (the warehouse name exactly as registered in Delhivery One).
  Store settings → Integrations shows which are configured.
- *Create shipment · Delhivery / Shiprocket* on the order page books the parcel and stores the AWB.
  It downloads the label PDF (https only, at most 5 MB, must be a PDF) into private storage
  (`shop-labels/…`) and books the pickup for the next working day.
- COD and partial-COD balances are sent as the cash to collect. Shiprocket can't collect only a
  balance, so use Delhivery for those orders.
- A booking can't run twice at once, and an order that already has a courier AWB isn't booked again.
- If the label isn't ready yet, use *Get label*. The label opens from *Courier label (PDF)*.

**Bulk actions** (**Admin → Orders**: tick orders, or *select all* on the page):
- *Mark ready*.
- *Create labels · Delhivery / Shiprocket*: up to 50 at a time. Each order succeeds or fails on its
  own, and the result lists every failure.
- *Print job sheets*, *Print invoices* (issued GST invoices on one page), *Print labels* (one PDF).
- *Mark shipped from AWB list*: paste or upload lines of `order_number, courier, AWB`. Each order is
  marked shipped and the customer gets the shipped email or WhatsApp. Bad lines are reported.

**Accounting (Tally) CSV** (*Admin → Orders → Accounting (Tally) CSV*, filtered by invoice date with
the From/To dates):
- One row per invoiced item with: voucher date (dd-mm-yyyy), *Sales*, invoice number, order number,
  party (business name if given), GSTIN, place of supply with state code, HSN, quantity, rate, taxable
  value, GST %, CGST + SGST (same state) or IGST, and the line total.
- Shipping, COD and gift-wrap charges are one extra row (SAC 996812, at the shipping GST rate).

**Message templates** (**Admin → Message templates**):
- **Emails.** Reword the subject and opening text of the customer emails: order confirmed, payment
  received/failed, COD confirmation, printing, photo, shipped, out for delivery, delivered, cancelled,
  refund, cart reminder, review request/reward, referral reward and return updates. Use placeholders
  such as `{{name}}`, `{{order_number}}`, `{{tracking_link}}`; the page lists the ones each message
  can use. Order details, buttons and links (tracking, unsubscribe…) are always added below your text.
- **WhatsApp / SMS.** These are pre-approved templates. Write the same text as the approved template;
  the placeholders, in the order you write them, become its variables. Submit the numbered version
  shown on the page to Meta (or DLT) and enter the approved template name.
- Everything is escaped, and the preview uses sample details. Unknown placeholders or broken
  brackets can't be saved. At send time, any problem (switched off, missing value, database error)
  falls back to the built-in wording.
- Sign-in codes, email verification and password emails always use the built-in text.

**Analytics** (**Admin → Analytics**). With *First-party analytics* on, the shop shows the cookie
banner (also without Google Analytics). Only visitors who press *Accept* send events: product view, add
to cart, checkout started, order, search. Events carry a random per-tab id, a product id or a cleaned
search phrase. No names, emails, phones or IPs are stored, and search phrases that look like an email
or phone number are dropped. The page shows:
- the funnel (sessions per step and the conversion between steps);
- top searches and searches with no results;
- the COD vs prepaid share;
- the COD refused/returned rate by PIN area (first three digits) and by state;
- best-selling colours and sizes;
- the average print-to-dispatch time (first move to Printing → shipped).

Order figures don't need consent. The cron deletes events older than the retention setting.

**Scheduled job.** The 15-minute cron (§3.5) also prunes old analytics events.

**Manual test (staging):**
1. Team & roles: invite a *production* user. Signed in, they see only Production and Filament, no
   prices and no phone numbers. Scanning a job-sheet QR takes them to the order's card.
2. Filament: add a spool (PLA Black, 300 g, alert at 150 g) and a printer; set Material usage for a
   product to PLA / Black / 20 g. Store settings: turn on *Take filament off…*.
3. Place a COD order of 8 and confirm it. On Production: assign the printer and spool, then press
   *Printing →*: the order is *Printing*, the spool shows 140 g and one "Low filament" email arrives.
   Drag the card through Finishing, QC and Packed: the order is *Ready for shipment*.
4. *Job sheets A5*: check the QR code, the personalisation in large type and that there are no prices.
5. Order page → *Create shipment · Delhivery* (staging account): AWB, *Courier label (PDF)* and the
   pickup date appear. Pressing it again isn't offered.
6. Orders: tick two orders → *Print labels* (one PDF). *Mark shipped from AWB list* with
   `SO-…,DTDC,123456`: the order is shipped and the customer emailed. Download the Tally CSV and import
   it into a test company.
7. Message templates → *Shipped · Email*: write a custom opening with `{{courier}}`, save, ship an
   order: the email uses it and still has the tracking button. Try `{{nope}}`: it can't be saved.
8. Turn on analytics, accept cookies in a private window, open a product and search for "zzz":
   Analytics shows the view and the search with no results.
9. Repeat 3, 6 and 8 at 375 px wide.

### 3.15 Help and trust (Phase 7)

Run the latest `supabase/shop-schema.sql` (it's idempotent and adds `shop_faqs`, with RLS on and no public
policies). **No new environment variables.** The settings are under **Admin → Store settings → Help & trust**.
None of these features changes prices or checkout totals.

| Setting | Default |
| --- | --- |
| WhatsApp chat button | on (shown only when the WhatsApp number is set in Store details) |
| Chat messages (other pages / product pages / order pages) | editable text with `{{product}}`, `{{link}}`, `{{order_number}}` |
| Product FAQs | on (shown only on products that have questions) |
| Trust badges | on (four editable lines; an empty line hides that badge) |
| Track my order page | on |

**WhatsApp chat button.**
- A green button sits in the bottom-right corner of every shop page except checkout and payment
  pages, where it would cover the form.
- On a product page the chat opens with the product name and its link. On an order page (and after a
  successful /track lookup) it opens with the order number. Elsewhere it uses the general message.
- A custom message with an unknown placeholder or broken brackets falls back to the general message.

**Product FAQs** (**Admin → Product FAQs**, Products permission; also linked from each product's edit
page):
- Add a question for one product, or for a whole category (it also shows on products in that
  category's sub-categories).
- The *Topic* list suggests questions for print time, durability, outdoor use and care. The
  answers are yours to write.
- The product page shows the product's own questions first, then the category's. A question with
  the same wording appears once, and at most 20 are shown.
- They're also added as FAQPage structured data for Google. Text is shown as plain text.

**Trust badges.** Up to four short lines (Made in Delhi, secure payment, returns, GST invoice) appear
under *Add to cart* and under the *Pay* button at checkout. Edit or clear each line in settings.

**Track my order** (`/track`, linked from the footer).
- The customer enters the order number and the mobile number used at checkout (the contact or
  the delivery number).
- A match shows the status, the steps, the estimated delivery, the courier with its tracking link,
  and the item names. It never shows the address, contact details or prices; the full order page
  still needs the secret link or signing in.
- Every miss gets the same message.
- Limits: 10 tries per visitor per 15 minutes and 10 per order number per hour. The phone number is
  compared in constant time.

**Manual test (staging):**
1. Store details: set the WhatsApp number. On a product page, tap the green button: WhatsApp opens
   with "…about <product>: <link>". On an order page it carries the order number. It doesn't
   appear at checkout.
2. Admin → Product FAQs → *Add a question*: pick a category and the topic *Outdoor use*, write an
   answer and save. Every product in that category shows it under *Questions & answers*. Add a
   product question too: it's listed first. Check the page in Google's Rich Results Test.
3. Store settings → Help & trust: change the returns badge text. It shows under Add to cart and at
   checkout. Clear it: that badge disappears.
4. Open /track: a wrong mobile number shows "We couldn't find an order…". The right one shows the
   status and courier, but no address or prices. Eleven quick tries are refused.
5. Repeat 1–4 at 375 px wide.

### 3.16 Installable app, Google feed, error monitoring (Phase 8)

Run the latest `supabase/shop-schema.sql` (it's idempotent and adds `shop_push_subscriptions`, with RLS on and no
public policies, and an optional `gtin` on variants). Settings are under **Admin → Store settings → App,
notifications & Google feed**. Store settings → Integrations shows *Push notifications* and *Error
monitoring* as configured or not.

| Setting | Default |
| --- | --- |
| App name / short name | 3D PRINTMONK Shop / PRINTMONK |
| Offer order notifications on the customer's device | on (only works once the VAPID keys are set) |
| Google Merchant product feed | **off** |
| Feed brand / Google product category | store name / empty |

**Installable app (PWA).**
- The shop has a web app manifest (`/manifest.webmanifest`), icons in `public/shop-icons/` (normal,
  maskable and a monochrome notification badge) and a theme colour, so phones offer *Add to Home
  screen* / *Install*.
- A small service worker (`/sw.js`, scope = the shop) shows an **offline page** when a page can't load.
  It deliberately caches nothing else, so prices, stock and carts are never stale.

**Push notifications for order updates** (off until `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` are set):
1. Generate the keys once: `npx web-push generate-vapid-keys`. Set `VAPID_SUBJECT` to a `mailto:`
   address (empty = the store's support email).
2. The order page (signed in, or via the secret order link) shows *Get a notification on this device
   … Turn on*. The browser asks for permission and the subscription is saved for that order only.
   Only someone who can see the order can follow it, and each order is limited to 10 devices.
3. Confirmed, printing, photo, shipped, out-for-delivery and delivered updates are also sent as a
   notification. It carries only the order number and a short status, and tapping it opens the
   order page. Each send is logged on the order history.
4. Devices the push service reports gone (404/410), or that fail five times in a row, are removed.
   *Turn off* removes the device.
5. If notifications are blocked in the browser, the page says so instead of offering the button.

**Google Merchant feed** (`/feeds/google.xml`, off until switched on):
- One item per active variant of every published, active product.
- Fields: id (SKU), title, description (HTML removed), link (`?variant=` selects that variant on
  the page), image + up to 10 more, availability, price and sale price in INR, brand, condition
  *new*, MPN.
- `gtin` when the variant has a valid barcode, otherwise `identifier_exists=no` (made-to-order prints).
- Also item group, Google category, product type (category path), colour/size from the variant
  options, shipping weight, and IN shipping from your first delivery method (free above its
  threshold).
- Everything is escaped. The feed is generated on request (switching it on or off takes effect at
  once) and sent with a 1-hour cache header.
- Add barcodes with the product CSV (new `gtin` column). The import checks the check digit; an empty
  cell keeps the current value.
- In Merchant Center: *Products → Feeds → Add → Scheduled fetch* with
  `<NEXT_PUBLIC_SHOP_URL>/feeds/google.xml`.

**Sitemap and review stars.**
- `/sitemap.xml` lists only active, published products, now with their photos for Google Images.
- The product's structured data adds the rating (`aggregateRating`) and up to five reviews only once
  the product has approved reviews.

**Error monitoring (Sentry)** (off until `SENTRY_DSN` is set):
- Server errors are sent to Sentry: page renders, route handlers and server actions (Next's
  `onRequestError`), unexpected API errors, and failed admin actions.
- Browser errors on shop and admin pages (uncaught errors, unhandled promise rejections, the error
  page) are posted to the shop's own `/api/errors`, which forwards them. So the DSN stays on the
  server, no CSP change is needed and ad blockers don't drop them. That endpoint allows 20 reports
  a minute per visitor, and each server instance sends at most 30 events a minute.
- **Personal data is stripped before anything leaves:**
  - never sent: cookies, headers, request bodies, query strings or user/IP fields;
  - masked in messages and stack traces: emails, phone numbers, long digit runs and bearer tokens;
  - removed from URLs: secret-looking parameters (`key`, `token`, `code`…) and tokens in paths
    (`/confirm/…`, `/review/…`, `/r/…`).
- In the Sentry project, also turn on *Prevent storing of IP addresses*.
- The existing `console.error` logging stays.

**Performance (Core Web Vitals).** Lighthouse 12 (mobile, simulated slow 4G) on a local production build:
- Product page: performance 92–95, LCP 2.7–3.2 s, CLS 0, TBT 110–130 ms.
- Checkout with an item in the cart: performance 90–93, LCP 3.0–3.4 s, CLS 0, TBT 130–140 ms.
- The cookie banner is kept compact. Drawn after the page loads, the earlier larger banner became the
  page's largest element (LCP 4.3 s, performance 77) whenever analytics was on.

Re-check after each release with:
```bash
npx lighthouse <url> --preset=perf --form-factor=mobile
```
Or use PageSpeed Insights on the live site (field data).

**Manual test (staging):**
1. Set the VAPID keys. On Android Chrome open the shop → menu → *Install app*: it opens full-screen
   with the shop icon. Turn on flight mode and open a page: the offline page appears.
2. Open an order (secret link) → *Turn on* → allow. In admin, mark it *Printing*: a notification
   arrives, and tapping it opens the order. *Turn off* stops them.
3. Turn on the Google feed and set a category. `/feeds/google.xml` lists every variant. Paste it in
   Merchant Center's feed debugger or *Test* a scheduled fetch. Draft products aren't in it.
4. Set `SENTRY_DSN` (a test project). Open `/shop/products?key=x`, run
   `setTimeout(() => { throw new Error("test a@b.com") })` in the console: Sentry shows *test [email]*
   with path `/products` and no cookies or user.
5. Run Lighthouse on a product page and checkout at mobile settings and note the numbers in the PR.

### 3.17 Guest orders and accounts

Guest checkout is on by default. A guest's order is saved with their name, email, phone and address
but no account (`customer_id` is empty). Guests follow, cancel, pay for and return their order through
the private link in every order email, and on *Track my order* (order number + mobile).

**Guest orders join the account automatically.** When a customer signs in (password or one-time code),
verifies their email, or resets their password, every earlier guest order placed with the same email
is added to their account and appears under *My orders*. The database function
`shop_link_guest_orders` does this only for an active account whose email is **verified**, so typing
someone else's email at sign-up never reveals their orders. Orders already on an account are never
moved. Loyalty points are not given for old orders: points are earned when an order is delivered.

**Admin → Customers → Guest buyers** lists everyone who ordered without an account: latest name and
phone, number of orders, amount spent (orders not cancelled, refunded or awaiting payment) and last
order date. Search by name, email or phone. Click a buyer to see their orders. *Has an account, not
verified yet* means an account with that email exists but its email isn't verified, so the orders
haven't moved yet. Data comes from `shop_guest_buyers`.

**Delivery addresses join the address book.** The delivery address of every order that belongs to
an account is saved to that customer's *Addresses* (database function `shop_remember_address`):
- when guest orders are added to an account (newest order first, so its address becomes the default);
- when a signed-in customer places an order, or creates the account at checkout.

The same address (line 1, line 2 and PIN, ignoring letter case) is never saved twice, the book stops
at 20 like the address book itself, and the first address becomes the default for delivery and
billing. Re-running `shop-schema.sql` also fills empty address books from each customer's latest order
(older accounts); books that already have an address are left alone.

**Require an account to check out** (Store settings → Storefront features, off by default). When on,
a shopper who isn't signed in must sign in, use a one-time code (if switched on), or choose a password
on the checkout page. The account is created with the order. The server enforces it: an order from a
guest without a password is refused, and an email that already has an account is asked to sign in.
Quote pay links (§3.10) still work without an account.

**Tests:** `src/shop/lib/guest-orders.test.ts`, `supabase/tests/guest-orders.test.sql`, `supabase/tests/remember-address.test.sql`.

**Manual test (staging):**
1. Order as a guest with an email you can read. Admin → Customers → *Guest buyers* lists you.
2. Sign up with the same email and open the verification link (or sign in with a one-time code).
   *My orders* now shows the guest order, and it has left the *Guest buyers* list.
3. Turn on *Require an account to check out*. Signed out, the checkout page asks for a password.
   Placing the order creates the account and signs you in. With an email that already has an account,
   the order is refused with *Please sign in*.

### 3.18 Sign-up, saved items and payment wording

**Sign-up confirms the email first.** The sign-up page asks for name, email, **mobile number (required)**
and password, then emails a 6-digit code. The account is created only when the right code is entered,
already verified, and the customer is signed in. It uses the same hashed, single-use, rate-limited
codes as one-time sign-in (`shop_login_codes`, 10 minutes, 5 tries, 3 codes per 15 minutes), kept
apart from sign-in codes, so a sign-up code can't sign anyone in. *Profile & security* also needs a
mobile number now. Older accounts without one (or made by a one-time email code) get the mobile number
from their next order. Accounts created with *Create an account* at checkout still get a verification
link by email, because the order is placed in the same step.

**Account → Saved for later** lists the items moved out of the cart with *Save for later*, with *Move
to cart* and *Remove*. The wishlist no longer asks signed-in customers to sign in.

**Online payment off** (Store settings → Payments, or Razorpay keys not set): the product page, cart,
checkout, homepage and footer stop mentioning UPI, cards, net banking or Razorpay, the secure-payment
trust badge is hidden, and checkout starts on cash on delivery with a *Place order* button.

**Checkout delivery dates** are for the whole order: they include the making time of the slowest item
in the cart (said under the delivery options), and before a PIN code is entered they're the all-India
estimate (also said there). With the same product and PIN they match the product page.

**PIN autofill** fills the state from the PIN offline. The city needs `PINCODE_LOOKUP_URL` (§4), e.g.
`https://api.postalpincode.in/pincode/{pin}`. The note under the address says what was filled.

**Product options vs store gift wrap.** A product's own personalisation option named "Gift wrap"
(like the sample keychain's, +₹30) is separate from the store's gift wrap add-on (§3.13). Turning the
store add-on off doesn't remove a product option: delete it in Admin → Products → the product →
Personalisation. Items already in carts keep the price they were added with until removed.

**Tests:** `src/shop/lib/storefront-review.test.ts`.

### 3.19 Sign in with Google, Facebook or Microsoft

"Continue with Google / Facebook / Microsoft" appears on the sign-in and sign-up pages for each
provider whose keys are set (Store settings → Storefront features → *Sign in with Google, Facebook
or Microsoft*, on by default; Integrations shows each one as configured or not configured).

**How it works.** A standard OAuth 2.0 authorization-code sign-in, done on the server: a random
`state` (and, for Google and Microsoft, a PKCE verifier and a nonce) is kept in a 10-minute
httpOnly cookie and checked when the provider sends the shopper back to
`/api/auth/<provider>/callback`. The shop then reads the person's id, name and email from the
provider. Then:
1. A provider account already linked to a customer signs into that customer.
2. Otherwise, if the email is **confirmed by the provider** (Google: `email_verified`; Facebook only
   returns confirmed emails; Microsoft: personal accounts, or work accounts whose domain Microsoft
   marks as verified) and a customer has that email, the provider account is linked to it. If that
   customer's email had never been verified, its password is replaced and its sessions ended, so
   nobody who created the account with someone else's email can keep using it.
3. Otherwise a new account is created with the email already verified. It has no password; the
   customer can set one with *Forgot password*.

No email from the provider → the shopper is asked to sign in with their email instead. Earlier guest
orders with the same email join the account (§3.17). Linked accounts are stored in
`shop_customer_identities` (RLS on, no public policies) and removed when the customer is deleted.

**Mobile number.** Accounts made this way (or with a one-time email code) have no mobile number yet, so
*My account* first asks for one ("Add your mobile number") before showing anything else.

**Set-up** (use your live shop URL; for the test site, `https://shop3dprintmonk.netlify.app` plus the
base path, e.g. `/shop` when `NEXT_PUBLIC_SHOP_BASE_PATH=/shop`):
- **Google:** Google Cloud Console → APIs & Services → *OAuth consent screen* (External; app name, support
  email, the shop domain) → *Credentials* → *Create credentials* → *OAuth client ID* → Web application.
  Authorised redirect URI: `<shop URL>/api/auth/google/callback`. Set `GOOGLE_CLIENT_ID` and
  `GOOGLE_CLIENT_SECRET` ★. Publish the consent screen (out of "Testing") for everyone to use it.
- **Facebook:** developers.facebook.com → *Create app* (Consumer / "Authenticate and request data from
  users") → add *Facebook Login* → Settings → *Valid OAuth Redirect URIs*:
  `<shop URL>/api/auth/facebook/callback`. Make sure the *email* permission is enabled. App settings →
  Basic: `FACEBOOK_APP_ID`, `FACEBOOK_APP_SECRET` ★; add a privacy policy URL and switch the app to *Live*.
- **Microsoft:** entra.microsoft.com → *App registrations* → *New registration*. Supported account types:
  "Personal Microsoft accounts only" (matches the default `MICROSOFT_TENANT=consumers`) or "any
  organisational directory and personal accounts" (set `MICROSOFT_TENANT=common`). Redirect URI (Web):
  `<shop URL>/api/auth/microsoft/callback`. *Certificates & secrets* → new client secret. Set
  `MICROSOFT_CLIENT_ID` and `MICROSOFT_CLIENT_SECRET` ★ (secrets expire: renew before the date shown).
  With `common`, work accounts sign in only if Microsoft marks their email domain as verified
  (optional claim `xms_edov` under *Token configuration*); others are asked to use their email.

Redeploy after setting the variables. The redirect URI must match exactly (https, path, no trailing slash).

**Tests:** `src/shop/lib/social.test.ts`, `supabase/tests/social.test.sql`.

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
| `SHIPROCKET_EMAIL` / `SHIPROCKET_PASSWORD` ★ / `SHIPROCKET_PICKUP_LOCATION` / `SHIPROCKET_PICKUP_PINCODE` | optional | Shiprocket API user (rates, bookings, labels, pickups) |
| `SHIPROCKET_API_BASE` | testing only | Point Shiprocket calls at a mock; empty in production |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` ★ / `VAPID_SUBJECT` | optional | Phase 8: push notifications for order updates (`npx web-push generate-vapid-keys`) |
| `SENTRY_DSN` / `SENTRY_ENVIRONMENT` / `SENTRY_RELEASE` | optional | Phase 8: error monitoring (server and browser errors, personal data stripped) |
| `DELHIVERY_PICKUP_LOCATION` / `DELHIVERY_SHIPPING_MODE` | optional | Phase 6: warehouse name registered in Delhivery One (with `DELHIVERY_API_TOKEN` turns on Delhivery bookings, labels and pickups); `Surface` (default) or `Express` |
| `WHATSAPP_ACCESS_TOKEN` ★ / `WHATSAPP_PHONE_NUMBER_ID` / `WHATSAPP_API_BASE` / `WHATSAPP_TEMPLATE_LANGUAGE` | optional | WhatsApp Cloud API (COD confirmation, one-time codes, cart reminders) |
| `WHATSAPP_TEMPLATE_COD_CONFIRM` / `WHATSAPP_TEMPLATE_OTP` / `WHATSAPP_TEMPLATE_CART_REMINDER` | optional | Approved template names (empty = don't use WhatsApp for it) |
| `WHATSAPP_TEMPLATE_ORDER_CONFIRMED` / `_ORDER_PRINTING` / `_ORDER_PHOTO` / `_ORDER_SHIPPED` / `_ORDER_OUT_FOR_DELIVERY` / `_ORDER_DELIVERED` / `_REVIEW_REQUEST` | optional | Phase 4 WhatsApp order updates and review requests (see §3.12); empty = email instead |
| `WHATSAPP_APP_SECRET` ★ / `WHATSAPP_VERIFY_TOKEN` ★ | optional | Incoming YES/NO replies webhook (signature + verify token) |
| `MSG91_AUTH_KEY` ★ / `MSG91_API_BASE` / `MSG91_TEMPLATE_COD_CONFIRM` / `MSG91_TEMPLATE_OTP` | optional | SMS fallback (Flow templates) |
| `PINCODE_LOOKUP_URL` | optional | PIN → city lookup URL with `{pin}`; state works offline without it |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` ★ | optional | Sign in with Google (§3.19) |
| `FACEBOOK_APP_ID` / `FACEBOOK_APP_SECRET` ★ | optional | Sign in with Facebook (§3.19) |
| `MICROSOFT_CLIENT_ID` / `MICROSOFT_CLIENT_SECRET` ★ / `MICROSOFT_TENANT` | optional | Sign in with Microsoft (§3.19); tenant defaults to `consumers` |
| `SOCIAL_AUTH_TEST_BASE` | testing only | Points all three providers at a mock server; leave empty in production |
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
- `src/shop/lib/phase3.test.ts` — online-payment discount (online only, %/₹, cap, after coupons and
  bulk tiers, spread over lines, free shipping kept, unsafe settings refused), template text cleaning,
  YES/NO replies, mobile formats, one-time code rules, PIN → state.
- `supabase/tests/phase3.test.sql` — RLS on the new tables, `shop_login_code_check` (right code once,
  attempt limit burns the code, expired), online-discount and COD-confirmation constraints.
- `src/shop/lib/phase5.test.ts` — points earned / redeemable / FIFO expiry / refunded share; points,
  referral and gift wrap in `computeTotals` (caps, coupon vs referral, stacking, free shipping kept, line
  sums); self-referral signals; reward timing; campaign states and presets; gift message cleaning;
  Instagram links and private-address checks for image imports.
- `supabase/tests/phase5.test.sql` — RLS and grants on the Phase 5 tables and functions, points earned
  once, redeemed under a lock and restored once, proportional reversal, FIFO expiry, non-negative
  adjustments, referrals (first order, self by phone, one per friend, voided on cancellation).
- `src/shop/lib/phase6.test.ts`: production stages ↔ order status, due dates and filters, board
  order, personalisation lines, affected products, grams; AWB sheet parsing; Tally rows (GST split,
  place of supply, fees SAC, India dates); template validation, escaping, links, fallback errors,
  WhatsApp variable order and numbering; search phrase cleaning.
- `supabase/tests/phase6.test.sql`: RLS and grants on the Phase 6 tables and functions, role / stage /
  event / channel checks, filament taken once per item under a lock, never below zero, one low
  alert, adjustments, analytics and pruning.
- `src/shop/lib/phase7.test.ts`: chat message filling and fallback, wa.me links, trust badges,
  FAQ merging and FAQPage data, order-number and mobile normalising for /track.
- `supabase/tests/phase7.test.sql`: RLS on `shop_faqs`, one scope per question, topic check,
  questions removed with their product.
- `src/shop/lib/phase8.test.ts`: Google feed (fields, GTIN check digit, escaping, HTML stripping,
  shipping, groups), manifest, push text and subscription validation, Sentry DSN parsing, scrubbing of
  emails/phones/secrets/query strings, event and envelope shape.
- `supabase/tests/phase8.test.sql`: RLS on push subscriptions, https endpoints only, one row per
  device per order, removed with the order, GTIN check.
- `src/shop/server/server.test.ts` — scrypt hashing, Razorpay checkout & webhook signatures,
  invoice amount-in-words, delivery estimates, role permissions (incl. `quotes` for pay links and the Phase 6 production role).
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
| WhatsApp Cloud API *(optional)* | COD confirmation, one-time codes, cart reminders, YES/NO replies | Access token, phone number id, template names, app secret, verify token |
| MSG91 *(optional)* | SMS fallback for COD confirmation and one-time codes | Auth key, Flow template ids |
| PIN lookup *(optional)* | City from PIN code at checkout | `PINCODE_LOOKUP_URL` (free postal API) |
| Cron runner | Releasing unpaid stock, clean-up, COD confirmation flags, cart reminders | `CRON_SECRET` (existing) |

## 8. Known limitations / next steps

- Supabase JS has no client-side transactions, so multi-step admin edits (product + images + variants)
  are applied step by step; failures are reported and safe to retry. All customer-facing money and stock
  operations run inside the PostgreSQL functions.
- Invoices are HTML (print / save as PDF from the browser). A server-side PDF renderer can be added later.
- The in-memory rate limiter is per process (fine for a single Hostinger Node app; use Redis/Upstash if you scale out).
- Delhivery is used for tracking; AWBs are created in the Delhivery panel and pasted into the order (automatic AWB/manifest creation through Delhivery's API can be added next).
- Shiprocket tracking webhooks are not wired yet.
- Email verification links are single-use; some corporate mail scanners pre-open links — customers can resend from their account.
