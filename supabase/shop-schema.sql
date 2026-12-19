-- ─────────────────────────────────────────────────────────────────────────────
-- 3D PRINTMONK SHOP — ecommerce schema (PostgreSQL / Supabase)
-- Run AFTER supabase/schema.sql, in Supabase → SQL Editor. Safe to re-run.
--
-- Security model: RLS is enabled on every table with NO public policies, so the
-- browser can never read or write these tables directly. All access goes through
-- the Next.js server using the service-role key, which enforces authentication,
-- authorisation and business rules. Money, stock and coupon usage are changed only
-- inside the transactional functions at the bottom of this file.
-- ─────────────────────────────────────────────────────────────────────────────

create extension if not exists pgcrypto;

-- ── Function privileges: secure by default ─────────────────────────────────
-- Supabase's default privileges grant EXECUTE on every new public function to
-- the API roles anon and authenticated, and PostgreSQL grants EXECUTE to PUBLIC
-- on every new function. Both would let anyone holding the public (publishable /
-- anon) key call the shop's SECURITY DEFINER functions through /rest/v1/rpc/*.
-- From here on, functions created by this role are not executable by those roles
-- unless a later statement grants it explicitly. (The definitive per-function
-- revoke is the block at the very end of this file, which also repairs existing
-- databases.) Nothing on this site calls database functions from the browser.
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'alter default privileges in schema public revoke execute on functions from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'alter default privileges in schema public revoke execute on functions from authenticated';
  end if;
end $$;
-- PUBLIC's EXECUTE comes from the global (not per-schema) defaults, so it can only be removed globally.
alter default privileges revoke execute on functions from public;

do $$ begin
  create type shop_order_status as enum (
    'pending_payment', 'payment_confirmed', 'processing', 'ready_for_shipment',
    'shipped', 'delivered', 'cancelled', 'refunded'
  );
exception when duplicate_object then null; end $$;

do $$ begin
  create type shop_payment_status as enum ('pending', 'cod_pending', 'paid', 'failed', 'refunded', 'partially_refunded');
exception when duplicate_object then null; end $$;

-- ── Customers & authentication ──────────────────────────────────────────────
create table if not exists public.shop_customers (
  id                     uuid primary key default gen_random_uuid(),
  email                  text not null,
  password_hash          text not null,
  full_name              text not null,
  phone                  text,
  email_verified_at      timestamptz,
  status                 text not null default 'active' check (status in ('active', 'suspended', 'deleted')),
  marketing_opt_in       boolean not null default false,
  failed_logins          integer not null default 0,
  locked_until           timestamptz,
  last_login_at          timestamptz,
  deletion_requested_at  timestamptz,
  deletion_reason        text,
  admin_notes            text,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now()
);
create unique index if not exists shop_customers_email_key on public.shop_customers (lower(email));
create index if not exists shop_customers_created_idx on public.shop_customers (created_at desc);

create table if not exists public.shop_customer_sessions (
  id           uuid primary key default gen_random_uuid(),
  customer_id  uuid not null references public.shop_customers (id) on delete cascade,
  token_hash   text not null unique,
  expires_at   timestamptz not null,
  user_agent   text,
  ip_hash      text,
  created_at   timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);
create index if not exists shop_customer_sessions_customer_idx on public.shop_customer_sessions (customer_id);

create table if not exists public.shop_admins (
  id             uuid primary key default gen_random_uuid(),
  email          text not null,
  password_hash  text not null,
  full_name      text not null,
  role           text not null default 'staff' check (role in ('owner', 'manager', 'staff')),
  status         text not null default 'active' check (status in ('active', 'disabled')),
  failed_logins  integer not null default 0,
  locked_until   timestamptz,
  last_login_at  timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create unique index if not exists shop_admins_email_key on public.shop_admins (lower(email));

create table if not exists public.shop_admin_sessions (
  id           uuid primary key default gen_random_uuid(),
  admin_id     uuid not null references public.shop_admins (id) on delete cascade,
  token_hash   text not null unique,
  expires_at   timestamptz not null,
  user_agent   text,
  ip_hash      text,
  created_at   timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);
create index if not exists shop_admin_sessions_admin_idx on public.shop_admin_sessions (admin_id);

-- One-time tokens (email verification, password reset) for customers and admins. Only hashes are stored.
create table if not exists public.shop_auth_tokens (
  id            uuid primary key default gen_random_uuid(),
  subject_type  text not null check (subject_type in ('customer', 'admin')),
  subject_id    uuid not null,
  purpose       text not null check (purpose in ('verify_email', 'reset_password')),
  token_hash    text not null unique,
  expires_at    timestamptz not null,
  used_at       timestamptz,
  created_at    timestamptz not null default now()
);
create index if not exists shop_auth_tokens_subject_idx on public.shop_auth_tokens (subject_type, subject_id, purpose);

create table if not exists public.shop_admin_audit (
  id          uuid primary key default gen_random_uuid(),
  admin_id    uuid references public.shop_admins (id) on delete set null,
  action      text not null,
  entity      text,
  entity_id   text,
  details     jsonb,
  created_at  timestamptz not null default now()
);
create index if not exists shop_admin_audit_created_idx on public.shop_admin_audit (created_at desc);

create table if not exists public.shop_addresses (
  id                   uuid primary key default gen_random_uuid(),
  customer_id          uuid not null references public.shop_customers (id) on delete cascade,
  label                text,
  full_name            text not null,
  phone                text not null,
  line1                text not null,
  line2                text,
  landmark             text,
  city                 text not null,
  state                text not null,
  pincode              text not null check (pincode ~ '^[1-9][0-9]{5}$'),
  country              text not null default 'IN',
  is_default_shipping  boolean not null default false,
  is_default_billing   boolean not null default false,
  created_at           timestamptz not null default now()
);
create index if not exists shop_addresses_customer_idx on public.shop_addresses (customer_id);

-- ── Catalogue ───────────────────────────────────────────────────────────────
-- array_to_string is only STABLE; tags are text[] so this wrapper is safe to mark IMMUTABLE for the search column.
create or replace function public.shop_tags_text(text[]) returns text language sql immutable parallel safe as $$ select array_to_string($1, ' ') $$;

create table if not exists public.shop_categories (
  id           uuid primary key default gen_random_uuid(),
  parent_id    uuid references public.shop_categories (id) on delete set null,
  slug         text not null unique,
  name         text not null,
  description  text,
  image_url    text,
  sort_order   integer not null default 100,
  is_active    boolean not null default true,
  created_at   timestamptz not null default now()
);
create index if not exists shop_categories_parent_idx on public.shop_categories (parent_id);

create table if not exists public.shop_products (
  id                 uuid primary key default gen_random_uuid(),
  slug               text not null unique,
  name               text not null,
  short_description  text,
  description        text,
  category_id        uuid references public.shop_categories (id) on delete set null,
  status             text not null default 'draft' check (status in ('draft', 'active', 'archived')),
  publish_at         timestamptz,                         -- scheduled publishing
  print_technology   text check (print_technology in ('fdm', 'sla', 'fdm_sla', 'other')),
  material           text,
  finish             text,
  colors             text[] not null default '{}',
  length_mm          numeric(10, 2),
  width_mm           numeric(10, 2),
  height_mm          numeric(10, 2),
  weight_g           numeric(10, 2),
  hsn_code           text,
  gst_rate           numeric(5, 2) not null default 18 check (gst_rate >= 0 and gst_rate <= 28),
  specifications     jsonb not null default '[]'::jsonb,  -- [{ "label": "Layer height", "value": "0.2 mm" }]
  customization      jsonb not null default '[]'::jsonb,  -- options, see src/shop/lib/types.ts
  lead_time_days     integer not null default 0 check (lead_time_days >= 0),
  is_featured        boolean not null default false,
  is_bestseller      boolean not null default false,
  is_new             boolean not null default false,
  tags               text[] not null default '{}',
  model_url          text,                                 -- optional STL/OBJ/3MF for the 3D preview
  seo_title          text,
  seo_description    text,
  sold_count         integer not null default 0,
  rating_avg         numeric(3, 2) not null default 0,
  rating_count       integer not null default 0,
  search             tsvector generated always as (
                       setweight(to_tsvector('simple', coalesce(name, '')), 'A') ||
                       setweight(to_tsvector('simple', coalesce(public.shop_tags_text(tags), '')), 'B') ||
                       setweight(to_tsvector('simple', coalesce(material, '') || ' ' || coalesce(short_description, '')), 'C') ||
                       setweight(to_tsvector('simple', coalesce(description, '')), 'D')
                     ) stored,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create index if not exists shop_products_status_idx on public.shop_products (status, publish_at);
create index if not exists shop_products_category_idx on public.shop_products (category_id);
create index if not exists shop_products_search_idx on public.shop_products using gin (search);
create index if not exists shop_products_created_idx on public.shop_products (created_at desc);

create table if not exists public.shop_product_images (
  id            uuid primary key default gen_random_uuid(),
  product_id    uuid not null references public.shop_products (id) on delete cascade,
  url           text not null,
  storage_path  text,
  alt           text,
  width         integer,
  height        integer,
  sort_order    integer not null default 0,          -- 0 = thumbnail / main image
  created_at    timestamptz not null default now()
);
create index if not exists shop_product_images_product_idx on public.shop_product_images (product_id, sort_order);

-- Every product has at least one variant; price & stock live here.
create table if not exists public.shop_variants (
  id                   uuid primary key default gen_random_uuid(),
  product_id           uuid not null references public.shop_products (id) on delete cascade,
  sku                  text not null,
  title                text not null default 'Default',
  options              jsonb not null default '{}'::jsonb,   -- { "Size": "M", "Color": "Orange" }
  price                numeric(12, 2) not null check (price >= 0),
  sale_price           numeric(12, 2) check (sale_price is null or sale_price >= 0),
  compare_at_price     numeric(12, 2),
  stock                integer not null default 0 check (stock >= 0),
  track_inventory      boolean not null default true,
  low_stock_threshold  integer not null default 5,
  weight_g             numeric(10, 2),
  is_active            boolean not null default true,
  sort_order           integer not null default 0,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);
create unique index if not exists shop_variants_sku_key on public.shop_variants (upper(sku));
create index if not exists shop_variants_product_idx on public.shop_variants (product_id, sort_order);

create table if not exists public.shop_inventory_movements (
  id           uuid primary key default gen_random_uuid(),
  variant_id   uuid not null references public.shop_variants (id) on delete cascade,
  delta        integer not null,
  stock_after  integer not null,
  reason       text not null check (reason in ('order', 'cancellation', 'refund', 'payment_expired', 'adjustment', 'restock', 'import', 'initial')),
  order_id     uuid,
  admin_id     uuid references public.shop_admins (id) on delete set null,
  note         text,
  created_at   timestamptz not null default now()
);
create index if not exists shop_inventory_movements_variant_idx on public.shop_inventory_movements (variant_id, created_at desc);

create table if not exists public.shop_collections (
  id           uuid primary key default gen_random_uuid(),
  slug         text not null unique,
  name         text not null,
  description  text,
  image_url    text,
  is_featured  boolean not null default true,
  is_seasonal  boolean not null default false,
  is_active    boolean not null default true,
  starts_at    timestamptz,
  ends_at      timestamptz,
  sort_order   integer not null default 100,
  created_at   timestamptz not null default now()
);

create table if not exists public.shop_collection_products (
  collection_id  uuid not null references public.shop_collections (id) on delete cascade,
  product_id     uuid not null references public.shop_products (id) on delete cascade,
  sort_order     integer not null default 0,
  primary key (collection_id, product_id)
);

-- Homepage hero slides and promotional banners (managed in /admin/content).
create table if not exists public.shop_banners (
  id          uuid primary key default gen_random_uuid(),
  placement   text not null default 'hero' check (placement in ('hero', 'promo', 'strip')),
  title       text not null,
  subtitle    text,
  cta_label   text,
  cta_url     text,
  image_url   text,
  theme       text not null default 'dark' check (theme in ('dark', 'light', 'accent')),
  is_active   boolean not null default true,
  starts_at   timestamptz,
  ends_at     timestamptz,
  sort_order  integer not null default 100,
  created_at  timestamptz not null default now()
);

create table if not exists public.shop_reviews (
  id                 uuid primary key default gen_random_uuid(),
  product_id         uuid not null references public.shop_products (id) on delete cascade,
  customer_id        uuid references public.shop_customers (id) on delete set null,
  author_name        text not null,
  rating             smallint not null check (rating between 1 and 5),
  title              text,
  body               text,
  status             text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  verified_purchase  boolean not null default false,
  created_at         timestamptz not null default now()
);
create unique index if not exists shop_reviews_one_per_customer on public.shop_reviews (product_id, customer_id);
create index if not exists shop_reviews_product_idx on public.shop_reviews (product_id, status, created_at desc);

-- ── Carts & wishlists ───────────────────────────────────────────────────────
-- owner_key: 'c:<customer uuid>' for signed-in customers, 'g:<sha256 of guest cookie>' for guests.
create table if not exists public.shop_carts (
  id           uuid primary key default gen_random_uuid(),
  owner_key    text not null unique,
  coupon_code  text,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists shop_carts_updated_idx on public.shop_carts (updated_at);

create table if not exists public.shop_cart_items (
  id                 uuid primary key default gen_random_uuid(),
  cart_id            uuid not null references public.shop_carts (id) on delete cascade,
  variant_id         uuid not null references public.shop_variants (id) on delete cascade,
  quantity           integer not null check (quantity > 0 and quantity <= 999),
  customization      jsonb not null default '{}'::jsonb,
  customization_key  text not null default '',
  saved_for_later    boolean not null default false,
  created_at         timestamptz not null default now(),
  unique (cart_id, variant_id, customization_key)
);

create table if not exists public.shop_wishlist_items (
  owner_key   text not null,
  product_id  uuid not null references public.shop_products (id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (owner_key, product_id)
);

-- ── Promotions ──────────────────────────────────────────────────────────────
create table if not exists public.shop_coupons (
  id                  uuid primary key default gen_random_uuid(),
  code                text not null,
  description         text,
  type                text not null check (type in ('percent', 'fixed', 'free_shipping')),
  value               numeric(12, 2) not null default 0 check (value >= 0),
  max_discount        numeric(12, 2),
  min_order_value     numeric(12, 2) not null default 0,
  applies_to          text not null default 'all' check (applies_to in ('all', 'products', 'categories')),
  product_ids         uuid[] not null default '{}',
  category_ids        uuid[] not null default '{}',
  starts_at           timestamptz,
  ends_at             timestamptz,
  usage_limit         integer,
  per_customer_limit  integer,
  first_order_only    boolean not null default false,
  free_shipping       boolean not null default false,   -- percent/fixed coupons can also waive shipping
  is_active           boolean not null default true,
  used_count          integer not null default 0,
  created_at          timestamptz not null default now(),
  constraint shop_coupons_percent check (type <> 'percent' or value <= 100)
);
create unique index if not exists shop_coupons_code_key on public.shop_coupons (upper(code));

-- ── Orders ──────────────────────────────────────────────────────────────────
create table if not exists public.shop_orders (
  id                  uuid primary key default gen_random_uuid(),
  order_number        text not null unique,
  idempotency_key     text unique,
  access_key          text not null,                       -- secret for guest order links
  owner_key           text,                                -- cart to clear once paid
  customer_id         uuid references public.shop_customers (id) on delete set null,
  email               text not null,
  phone               text not null,
  customer_name       text not null,
  status              shop_order_status not null default 'pending_payment',
  payment_status      shop_payment_status not null default 'pending',
  payment_method      text not null check (payment_method in ('razorpay', 'cod', 'cod_advance')),
  shipping_address    jsonb not null,
  billing_address     jsonb not null,
  gstin               text,
  business_name       text,
  shipping_method     text not null,
  shipping_method_label text,
  estimated_delivery_from date,
  estimated_delivery_to   date,
  subtotal            numeric(12, 2) not null,
  discount_total      numeric(12, 2) not null default 0,
  shipping_total      numeric(12, 2) not null default 0,
  cod_fee             numeric(12, 2) not null default 0,
  tax_total           numeric(12, 2) not null default 0,
  grand_total         numeric(12, 2) not null check (grand_total >= 0),
  prices_include_tax  boolean not null default true,
  tax_breakdown       jsonb not null default '{}'::jsonb,  -- { type: 'intra'|'inter', cgst, sgst, igst, lines… }
  coupon_id           uuid references public.shop_coupons (id) on delete set null,
  coupon_code         text,
  notes               text,
  invoice_number      text unique,
  invoice_date        timestamptz,
  stock_released      boolean not null default false,
  needs_review        boolean not null default false,
  ip_hash             text,
  paid_at             timestamptz,
  cancelled_at        timestamptz,
  cancel_reason       text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
create index if not exists shop_orders_created_idx on public.shop_orders (created_at desc);
create index if not exists shop_orders_customer_idx on public.shop_orders (customer_id, created_at desc);
create index if not exists shop_orders_status_idx on public.shop_orders (status, created_at desc);
create index if not exists shop_orders_payment_idx on public.shop_orders (payment_status, created_at desc);

-- Partial cash on delivery ('cod_advance'): part paid online up front, the balance in cash on delivery.
-- Added after the table so existing databases pick it up when this file is re-run.
alter table public.shop_orders add column if not exists advance_amount numeric(12,2) not null default 0;
do $$ begin
  alter table public.shop_orders drop constraint if exists shop_orders_payment_method_check;
  alter table public.shop_orders add constraint shop_orders_payment_method_check
    check (payment_method in ('razorpay', 'cod', 'cod_advance'));
  alter table public.shop_orders drop constraint if exists shop_orders_advance_check;
  alter table public.shop_orders add constraint shop_orders_advance_check
    check (advance_amount >= 0 and advance_amount <= grand_total and (payment_method = 'cod_advance' or advance_amount = 0));
end $$;
create index if not exists shop_orders_email_idx on public.shop_orders (lower(email));

create table if not exists public.shop_order_items (
  id                   uuid primary key default gen_random_uuid(),
  order_id             uuid not null references public.shop_orders (id) on delete cascade,
  product_id           uuid references public.shop_products (id) on delete set null,
  variant_id           uuid references public.shop_variants (id) on delete set null,
  product_name         text not null,
  variant_title        text,
  sku                  text,
  image_url            text,
  hsn_code             text,
  quantity             integer not null check (quantity > 0),
  unit_price           numeric(12, 2) not null,       -- incl. customisation surcharges
  customization        jsonb not null default '{}'::jsonb,
  line_subtotal        numeric(12, 2) not null,       -- unit_price × quantity
  discount             numeric(12, 2) not null default 0,
  tax_rate             numeric(5, 2) not null default 0,
  tax_amount           numeric(12, 2) not null default 0,
  line_total           numeric(12, 2) not null
);
create index if not exists shop_order_items_order_idx on public.shop_order_items (order_id);
create index if not exists shop_order_items_product_idx on public.shop_order_items (product_id);

create table if not exists public.shop_order_events (
  id              uuid primary key default gen_random_uuid(),
  order_id        uuid not null references public.shop_orders (id) on delete cascade,
  status          shop_order_status,
  payment_status  shop_payment_status,
  note            text,
  actor           text not null default 'system',
  is_customer_visible boolean not null default true,
  created_at      timestamptz not null default now()
);
create index if not exists shop_order_events_order_idx on public.shop_order_events (order_id, created_at);

create table if not exists public.shop_coupon_redemptions (
  id           uuid primary key default gen_random_uuid(),
  coupon_id    uuid not null references public.shop_coupons (id) on delete cascade,
  order_id     uuid not null unique references public.shop_orders (id) on delete cascade,
  customer_id  uuid,
  email        text not null,
  created_at   timestamptz not null default now()
);
create index if not exists shop_coupon_redemptions_coupon_idx on public.shop_coupon_redemptions (coupon_id, lower(email));

create table if not exists public.shop_payments (
  id                   uuid primary key default gen_random_uuid(),
  order_id             uuid not null references public.shop_orders (id) on delete cascade,
  provider             text not null,
  provider_order_id    text unique,
  provider_payment_id  text unique,
  amount               numeric(12, 2) not null,
  currency             text not null default 'INR',
  status               text not null default 'created' check (status in ('created', 'authorized', 'captured', 'failed', 'refunded')),
  method               text,
  error_code           text,
  error_description    text,
  raw                  jsonb,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);
create index if not exists shop_payments_order_idx on public.shop_payments (order_id);

create table if not exists public.shop_refunds (
  id                  uuid primary key default gen_random_uuid(),
  order_id            uuid not null references public.shop_orders (id) on delete cascade,
  payment_id          uuid references public.shop_payments (id) on delete set null,
  provider_refund_id  text unique,
  amount              numeric(12, 2) not null check (amount > 0),
  reason              text,
  status              text not null default 'pending' check (status in ('pending', 'processed', 'failed', 'manual')),
  admin_id            uuid references public.shop_admins (id) on delete set null,
  created_at          timestamptz not null default now()
);

create table if not exists public.shop_shipments (
  id               uuid primary key default gen_random_uuid(),
  order_id         uuid not null references public.shop_orders (id) on delete cascade,
  provider         text not null default 'manual',
  carrier          text,
  tracking_number  text,
  tracking_url     text,
  provider_ref     text,
  status           text not null default 'pending' check (status in ('pending', 'packed', 'shipped', 'in_transit', 'out_for_delivery', 'delivered', 'returned', 'cancelled')),
  events           jsonb not null default '[]'::jsonb,
  shipped_at       timestamptz,
  delivered_at     timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index if not exists shop_shipments_order_idx on public.shop_shipments (order_id);

-- Payment gateway webhooks: event ids are recorded so retries are processed once.
create table if not exists public.shop_webhook_events (
  id           text primary key,
  provider     text not null,
  event        text not null,
  payload      jsonb,
  received_at  timestamptz not null default now()
);

create table if not exists public.shop_settings (
  key         text primary key,
  value       jsonb not null,
  updated_at  timestamptz not null default now()
);

create table if not exists public.shop_newsletter (
  id          uuid primary key default gen_random_uuid(),
  email       text not null,
  status      text not null default 'subscribed' check (status in ('subscribed', 'unsubscribed')),
  source      text,
  created_at  timestamptz not null default now()
);
create unique index if not exists shop_newsletter_email_key on public.shop_newsletter (lower(email));

-- GST invoices must be numbered consecutively per financial year.
create table if not exists public.shop_invoice_counters (
  financial_year  text primary key,
  last_number     integer not null default 0
);

-- ── updated_at triggers ────────────────────────────────────────────────────
create or replace function public.shop_touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;

do $$
declare t text;
begin
  foreach t in array array['shop_customers', 'shop_admins', 'shop_products', 'shop_variants', 'shop_carts', 'shop_orders', 'shop_payments', 'shop_shipments'] loop
    execute format('drop trigger if exists %I_touch on public.%I', t, t);
    execute format('create trigger %I_touch before update on public.%I for each row execute function public.shop_touch_updated_at()', t, t);
  end loop;
end $$;

-- ═════════════════════════════════════════════════════════════════════════════
--  Transactional business functions (called by the server through RPC)
-- ═════════════════════════════════════════════════════════════════════════════

-- Place an order atomically: lock & decrement stock, record movements, enforce
-- coupon limits, insert the order + items + first event. Either everything is
-- saved or nothing is. Re-sending the same idempotency key returns the first order.
create or replace function public.shop_place_order(p_order jsonb, p_items jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_existing   record;
  v_order_id   uuid;
  v_item       jsonb;
  v_variant    record;
  v_qty        integer;
  v_coupon     record;
  v_email      text := lower(p_order->>'email');
  v_customer   uuid := nullif(p_order->>'customer_id', '')::uuid;
  v_used       integer;
  v_prior      integer;
  v_stock      integer;
  v_link       record;
  v_link_id    uuid;
  v_print      record;
  v_points     integer := coalesce((p_order->>'loyalty_points_redeemed')::integer, 0);
  v_ref_code   text := nullif(p_order->>'referral_code', '');
  v_ref        record;
  v_phone10    text := right(regexp_replace(coalesce(p_order->>'phone', ''), '\D', '', 'g'), 10);
begin
  if p_order->>'idempotency_key' is not null then
    select id, order_number into v_existing from shop_orders where idempotency_key = p_order->>'idempotency_key';
    if found then
      return jsonb_build_object('id', v_existing.id, 'order_number', v_existing.order_number, 'duplicate', true);
    end if;
  end if;

  -- Lines without a variant are only allowed for custom prints and pay-link orders (Phase 2).
  if exists (select 1 from jsonb_array_elements(p_items) e
              where nullif(e.value->>'variant_id', '') is null
                and nullif(e.value->>'custom_print_id', '') is null
                and nullif(p_order->>'pay_link_id', '') is null) then
    raise exception 'SHOP_UNAVAILABLE:item';
  end if;

  -- Pay link: must be active and unexpired; one live order per link.
  if nullif(p_order->>'pay_link_id', '') is not null then
    select * into v_link from shop_pay_links where id = (p_order->>'pay_link_id')::uuid for update;
    if not found or v_link.status <> 'active' or v_link.valid_until <= now() then
      raise exception 'SHOP_PAY_LINK_INVALID';
    end if;
    v_link_id := v_link.id;
    if v_link.order_id is not null then
      select id, order_number into v_existing from shop_orders
       where id = v_link.order_id and status <> 'cancelled' and payment_status in ('pending', 'failed');
      if found then
        return jsonb_build_object('id', v_existing.id, 'order_number', v_existing.order_number, 'duplicate', true);
      end if;
    end if;
  end if;

  -- Custom prints: the stored, server-priced print must still be in this shopper's cart at the same price.
  for v_item in select value from jsonb_array_elements(p_items) where nullif(value->>'custom_print_id', '') is not null order by value->>'custom_print_id' loop
    select * into v_print from shop_custom_prints where id = (v_item->>'custom_print_id')::uuid for update;
    if not found or v_print.owner_key is distinct from p_order->>'owner_key'
       or abs(v_print.unit_price - (v_item->>'unit_price')::numeric) > 0.005
       or v_print.quantity <> (v_item->>'quantity')::integer then
      raise exception 'SHOP_CUSTOM_CHANGED';
    end if;
    if v_print.status = 'reserved' then
      -- Still reserved by an earlier unpaid attempt: allowed only if that order wasn't paid.
      if exists (select 1 from shop_orders o where o.id = v_print.order_id and o.payment_status not in ('pending', 'failed') and o.status <> 'cancelled') then
        raise exception 'SHOP_CUSTOM_CHANGED';
      end if;
    elsif v_print.status <> 'in_cart' then
      raise exception 'SHOP_CUSTOM_CHANGED';
    end if;
  end loop;

  -- Lock variants in a stable order to avoid deadlocks between concurrent checkouts.
  for v_item in select value from jsonb_array_elements(p_items) where nullif(value->>'variant_id', '') is not null order by value->>'variant_id' loop
    v_qty := (v_item->>'quantity')::integer;
    select v.id, v.stock, v.track_inventory, v.is_active, p.status, p.name
      into v_variant
      from shop_variants v join shop_products p on p.id = v.product_id
     where v.id = (v_item->>'variant_id')::uuid
     for update of v;
    if not found or not v_variant.is_active or v_variant.status <> 'active' then
      raise exception 'SHOP_UNAVAILABLE:%', coalesce(v_item->>'product_name', v_item->>'variant_id');
    end if;
    if v_variant.track_inventory and v_variant.stock < v_qty then
      raise exception 'SHOP_OUT_OF_STOCK:%:%', v_variant.name, v_variant.stock;
    end if;
  end loop;

  -- Coupon limits are checked under a row lock so concurrent orders can't exceed them.
  if p_order->>'coupon_id' is not null then
    select * into v_coupon from shop_coupons where id = (p_order->>'coupon_id')::uuid for update;
    if not found or not v_coupon.is_active then raise exception 'SHOP_COUPON_INVALID'; end if;
    if v_coupon.usage_limit is not null and v_coupon.used_count >= v_coupon.usage_limit then
      raise exception 'SHOP_COUPON_EXHAUSTED';
    end if;
    if v_coupon.per_customer_limit is not null then
      select count(*) into v_used from shop_coupon_redemptions r
       where r.coupon_id = v_coupon.id and (lower(r.email) = v_email or (v_customer is not null and r.customer_id = v_customer));
      if v_used >= v_coupon.per_customer_limit then raise exception 'SHOP_COUPON_CUSTOMER_LIMIT'; end if;
    end if;
    if v_coupon.first_order_only then
      select count(*) into v_prior from shop_orders o
       where (lower(o.email) = v_email or (v_customer is not null and o.customer_id = v_customer))
         and o.status not in ('cancelled') and o.payment_status in ('paid', 'cod_pending', 'refunded', 'partially_refunded');
      if v_prior > 0 then raise exception 'SHOP_COUPON_FIRST_ORDER'; end if;
    end if;
  end if;

  -- Loyalty points (Phase 5): the balance is checked under a lock on the customer.
  if v_points < 0 or (v_points > 0 and v_customer is null) then raise exception 'SHOP_POINTS_INVALID'; end if;
  if v_points > 0 then
    perform 1 from shop_customers where id = v_customer for update;
    if shop_loyalty_balance(v_customer) < v_points then raise exception 'SHOP_POINTS_CHANGED'; end if;
  end if;

  -- Referral (Phase 5): a friend's first order only, never the referrer's own details.
  -- (Address and device checks are done by the server before this.)
  if v_ref_code is not null then
    select c.customer_id, c.is_active, cu.email, cu.phone, cu.status into v_ref
      from shop_referral_codes c join shop_customers cu on cu.id = c.customer_id
     where c.code = v_ref_code;
    if not found or not v_ref.is_active or v_ref.status <> 'active' then raise exception 'SHOP_REFERRAL_INVALID'; end if;
    if v_ref.customer_id = v_customer or lower(v_ref.email) = v_email
       or (length(v_phone10) = 10 and right(regexp_replace(coalesce(v_ref.phone, ''), '\D', '', 'g'), 10) = v_phone10) then
      raise exception 'SHOP_REFERRAL_SELF';
    end if;
    if exists (select 1 from shop_orders o
                where o.status <> 'cancelled'
                  and (lower(o.email) = v_email or (v_customer is not null and o.customer_id = v_customer)
                       or (length(v_phone10) = 10 and right(regexp_replace(o.phone, '\D', '', 'g'), 10) = v_phone10))) then
      raise exception 'SHOP_REFERRAL_FIRST_ORDER';
    end if;
  end if;

  insert into shop_orders (
    order_number, idempotency_key, access_key, owner_key, customer_id, email, phone, customer_name,
    status, payment_status, payment_method, shipping_address, billing_address, gstin, business_name,
    shipping_method, shipping_method_label, estimated_delivery_from, estimated_delivery_to,
    subtotal, discount_total, shipping_total, cod_fee, tax_total, grand_total, prices_include_tax, tax_breakdown,
    coupon_id, coupon_code, notes, ip_hash, advance_amount, pay_link_id, prepaid_discount,
    gift_message, gift_wrap, gift_wrap_fee, hide_prices, loyalty_points_redeemed, loyalty_discount, referral_code, referral_discount
  ) values (
    p_order->>'order_number', p_order->>'idempotency_key', p_order->>'access_key', p_order->>'owner_key', v_customer,
    p_order->>'email', p_order->>'phone', p_order->>'customer_name',
    (p_order->>'status')::shop_order_status, (p_order->>'payment_status')::shop_payment_status, p_order->>'payment_method',
    p_order->'shipping_address', p_order->'billing_address', nullif(p_order->>'gstin', ''), nullif(p_order->>'business_name', ''),
    p_order->>'shipping_method', p_order->>'shipping_method_label',
    nullif(p_order->>'estimated_delivery_from', '')::date, nullif(p_order->>'estimated_delivery_to', '')::date,
    (p_order->>'subtotal')::numeric, (p_order->>'discount_total')::numeric, (p_order->>'shipping_total')::numeric,
    (p_order->>'cod_fee')::numeric, (p_order->>'tax_total')::numeric, (p_order->>'grand_total')::numeric,
    coalesce((p_order->>'prices_include_tax')::boolean, true), coalesce(p_order->'tax_breakdown', '{}'::jsonb),
    nullif(p_order->>'coupon_id', '')::uuid, nullif(p_order->>'coupon_code', ''), nullif(p_order->>'notes', ''), p_order->>'ip_hash',
    coalesce((p_order->>'advance_amount')::numeric, 0), nullif(p_order->>'pay_link_id', '')::uuid,
    coalesce((p_order->>'prepaid_discount')::numeric, 0),
    nullif(p_order->>'gift_message', ''), coalesce((p_order->>'gift_wrap')::boolean, false), coalesce((p_order->>'gift_wrap_fee')::numeric, 0),
    coalesce((p_order->>'hide_prices')::boolean, false), v_points, coalesce((p_order->>'loyalty_discount')::numeric, 0),
    v_ref_code, coalesce((p_order->>'referral_discount')::numeric, 0)
  ) returning id into v_order_id;

  if v_link_id is not null then
    update shop_pay_links set order_id = v_order_id, updated_at = now() where id = v_link_id;
  end if;

  for v_item in select value from jsonb_array_elements(p_items) loop
    v_qty := (v_item->>'quantity')::integer;
    insert into shop_order_items (
      order_id, product_id, variant_id, product_name, variant_title, sku, image_url, hsn_code, quantity,
      unit_price, customization, line_subtotal, discount, tax_rate, tax_amount, line_total, custom_print_id
    ) values (
      v_order_id, nullif(v_item->>'product_id', '')::uuid, nullif(v_item->>'variant_id', '')::uuid, v_item->>'product_name', v_item->>'variant_title',
      v_item->>'sku', v_item->>'image_url', v_item->>'hsn_code', v_qty, (v_item->>'unit_price')::numeric,
      coalesce(v_item->'customization', '{}'::jsonb), (v_item->>'line_subtotal')::numeric, (v_item->>'discount')::numeric,
      (v_item->>'tax_rate')::numeric, (v_item->>'tax_amount')::numeric, (v_item->>'line_total')::numeric,
      nullif(v_item->>'custom_print_id', '')::uuid
    );
    if nullif(v_item->>'custom_print_id', '') is not null then
      update shop_custom_prints set status = 'reserved', order_id = v_order_id, updated_at = now()
       where id = (v_item->>'custom_print_id')::uuid;
    end if;
    update shop_variants set stock = stock - v_qty
     where id = nullif(v_item->>'variant_id', '')::uuid and track_inventory
     returning stock into v_stock;
    if found then
      insert into shop_inventory_movements (variant_id, delta, stock_after, reason, order_id, note)
      values ((v_item->>'variant_id')::uuid, -v_qty, v_stock, 'order', v_order_id, p_order->>'order_number');
    end if;
  end loop;

  if p_order->>'coupon_id' is not null then
    update shop_coupons set used_count = used_count + 1 where id = (p_order->>'coupon_id')::uuid;
    insert into shop_coupon_redemptions (coupon_id, order_id, customer_id, email)
    values ((p_order->>'coupon_id')::uuid, v_order_id, v_customer, p_order->>'email');
  end if;

  if v_points > 0 then
    insert into shop_loyalty_ledger (customer_id, order_id, kind, points, note)
    values (v_customer, v_order_id, 'redeem', -v_points, 'Used on order ' || (p_order->>'order_number'));
  end if;

  if v_ref_code is not null then
    begin
      insert into shop_referrals (referrer_id, code, order_id, friend_customer_id, friend_email, friend_key, friend_phone, friend_discount)
      values (v_ref.customer_id, v_ref_code, v_order_id, v_customer, p_order->>'email',
              coalesce(nullif(p_order->>'referral_friend_key', ''), v_email), nullif(v_phone10, ''),
              coalesce((p_order->>'referral_discount')::numeric, 0));
    exception when unique_violation then
      raise exception 'SHOP_REFERRAL_USED';
    end;
  end if;

  insert into shop_order_events (order_id, status, payment_status, note, actor)
  values (v_order_id, (p_order->>'status')::shop_order_status, (p_order->>'payment_status')::shop_payment_status, 'Order placed', 'customer');

  return jsonb_build_object('id', v_order_id, 'order_number', p_order->>'order_number', 'duplicate', false);
end $$;

-- Return reserved stock (unpaid order expired, cancellation, refund). Runs once per order.
create or replace function public.shop_release_order_stock(p_order_id uuid, p_reason text, p_release_coupon boolean default true)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order record;
  v_item  record;
  v_stock integer;
begin
  select * into v_order from shop_orders where id = p_order_id for update;
  if not found or v_order.stock_released then return false; end if;

  for v_item in select variant_id, quantity from shop_order_items where order_id = p_order_id and variant_id is not null order by variant_id loop
    update shop_variants set stock = stock + v_item.quantity
     where id = v_item.variant_id and track_inventory
     returning stock into v_stock;
    if found then
      insert into shop_inventory_movements (variant_id, delta, stock_after, reason, order_id, note)
      values (v_item.variant_id, v_item.quantity, v_stock, p_reason, p_order_id, v_order.order_number);
    end if;
  end loop;

  if p_release_coupon and v_order.coupon_id is not null then
    delete from shop_coupon_redemptions where order_id = p_order_id;
    if found then update shop_coupons set used_count = greatest(used_count - 1, 0) where id = v_order.coupon_id; end if;
  end if;

  -- Phase 5: give back loyalty points spent on the order, take back points earned on it,
  -- and free a pending referral so the friend can use it on another order.
  perform shop_loyalty_settle(p_order_id, 1);
  update shop_referrals set status = 'void', voided_at = now(), void_reason = left('Order ' || p_reason, 200)
   where order_id = p_order_id and status = 'pending';

  update shop_orders set stock_released = true where id = p_order_id;
  return true;
end $$;

-- Record a verified payment. Idempotent: only the first call changes the order
-- (returns transitioned = true), so webhooks + browser callbacks can't double-process.
create or replace function public.shop_mark_order_paid(
  p_order_id uuid, p_provider_order_id text, p_provider_payment_id text, p_amount numeric, p_method text, p_raw jsonb
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order record;
  v_late  boolean := false;
begin
  select * into v_order from shop_orders where id = p_order_id for update;
  if not found then raise exception 'SHOP_ORDER_NOT_FOUND'; end if;

  insert into shop_payments (order_id, provider, provider_order_id, provider_payment_id, amount, status, method, raw)
  values (p_order_id, 'razorpay', p_provider_order_id, p_provider_payment_id, p_amount, 'captured', p_method, p_raw)
  on conflict (provider_order_id) do update
    set provider_payment_id = excluded.provider_payment_id, status = 'captured', method = excluded.method,
        raw = excluded.raw, amount = excluded.amount, error_code = null, error_description = null;

  if v_order.payment_status = 'paid'
     or (v_order.payment_method = 'cod_advance' and v_order.payment_status not in ('pending', 'failed')) then
    return jsonb_build_object('transitioned', false, 'order_number', v_order.order_number);
  end if;

  -- Payment arrived after the unpaid order had expired: keep the money, flag for review.
  v_late := v_order.stock_released or v_order.status = 'cancelled';

  -- Phase 2: a paid order uses up its custom prints and its pay link (links work only once).
  update shop_custom_prints set status = 'ordered', order_id = p_order_id, updated_at = now()
   where id in (select custom_print_id from shop_order_items where order_id = p_order_id and custom_print_id is not null);
  if v_order.pay_link_id is not null then
    update shop_pay_links set status = 'used', order_id = p_order_id, used_at = now(), updated_at = now()
     where id = v_order.pay_link_id;
  end if;

  -- Partial COD: the online payment is only the advance. The balance stays due in cash
  -- ('cod_pending') and the order becomes fully paid when it is delivered.
  if v_order.payment_method = 'cod_advance' then
    update shop_orders
       set payment_status = 'cod_pending',
           status = case when status in ('pending_payment', 'cancelled') then 'payment_confirmed'::shop_order_status else status end,
           needs_review = needs_review or v_late or abs(p_amount - advance_amount) > 0.01,
           cancelled_at = case when v_late then null else cancelled_at end
     where id = p_order_id;
    update shop_products p set sold_count = sold_count + i.qty
      from (select product_id, sum(quantity) qty from shop_order_items where order_id = p_order_id and product_id is not null group by product_id) i
     where p.id = i.product_id;
    insert into shop_order_events (order_id, status, payment_status, note, actor)
    values (p_order_id, 'payment_confirmed', 'cod_pending',
            case when v_late then 'Advance received after the order expired — stock must be re-checked'
                 else 'Advance payment of ₹' || p_amount || ' received — balance due on delivery' end, 'system');
    return jsonb_build_object('transitioned', true, 'order_number', v_order.order_number, 'late', v_late, 'advance', true);
  end if;

  update shop_orders
     set payment_status = 'paid',
         status = case when status in ('pending_payment', 'cancelled') then 'payment_confirmed'::shop_order_status else status end,
         paid_at = now(),
         needs_review = needs_review or v_late or abs(p_amount - grand_total) > 0.01,
         cancelled_at = case when v_late then null else cancelled_at end
   where id = p_order_id;

  update shop_products p set sold_count = sold_count + i.qty
    from (select product_id, sum(quantity) qty from shop_order_items where order_id = p_order_id and product_id is not null group by product_id) i
   where p.id = i.product_id;

  insert into shop_order_events (order_id, status, payment_status, note, actor)
  values (p_order_id, 'payment_confirmed', 'paid',
          case when v_late then 'Payment received after the order expired — stock must be re-checked' else 'Payment received' end, 'system');

  return jsonb_build_object('transitioned', true, 'order_number', v_order.order_number, 'late', v_late);
end $$;

-- Manual stock change from the admin (adjustment / restock / import), with history.
create or replace function public.shop_adjust_stock(p_variant_id uuid, p_delta integer, p_reason text, p_note text, p_admin_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare v_stock integer;
begin
  update shop_variants set stock = stock + p_delta where id = p_variant_id returning stock into v_stock;
  if not found then raise exception 'SHOP_VARIANT_NOT_FOUND'; end if;
  if v_stock < 0 then raise exception 'SHOP_NEGATIVE_STOCK'; end if;
  insert into shop_inventory_movements (variant_id, delta, stock_after, reason, admin_id, note)
  values (p_variant_id, p_delta, v_stock, p_reason, p_admin_id, p_note);
  return v_stock;
end $$;

-- Consecutive GST invoice numbers per Indian financial year (April–March), e.g. "PM/2026-27/00042".
create or replace function public.shop_assign_invoice_number(p_order_id uuid, p_prefix text default 'PM')
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_existing text;
  v_now      timestamp := (now() at time zone 'Asia/Kolkata');
  v_start    integer := case when extract(month from v_now) >= 4 then extract(year from v_now)::int else extract(year from v_now)::int - 1 end;
  v_fy       text := v_start::text || '-' || lpad(((v_start + 1) % 100)::text, 2, '0');
  v_n        integer;
  v_number   text;
begin
  select invoice_number into v_existing from shop_orders where id = p_order_id for update;
  if not found then raise exception 'SHOP_ORDER_NOT_FOUND'; end if;
  if v_existing is not null then return v_existing; end if;
  insert into shop_invoice_counters (financial_year, last_number) values (v_fy, 1)
  on conflict (financial_year) do update set last_number = shop_invoice_counters.last_number + 1
  returning last_number into v_n;
  v_number := p_prefix || '/' || v_fy || '/' || lpad(v_n::text, 5, '0');
  update shop_orders set invoice_number = v_number, invoice_date = now() where id = p_order_id;
  return v_number;
end $$;

-- Catalogue listing: search, filters, sorting and pagination in one round trip.
create or replace function public.shop_catalog(
  p_query text default null,
  p_category_ids uuid[] default null,
  p_collection_id uuid default null,
  p_min_price numeric default null,
  p_max_price numeric default null,
  p_in_stock boolean default false,
  p_on_sale boolean default false,
  p_material text default null,
  p_technology text default null,
  p_sort text default 'relevance',
  p_limit integer default 24,
  p_offset integer default 0,
  p_product_ids uuid[] default null
) returns table (
  id uuid, slug text, name text, short_description text, category_id uuid, material text, print_technology text,
  is_featured boolean, is_bestseller boolean, is_new boolean, rating_avg numeric, rating_count integer, sold_count integer,
  created_at timestamptz, price numeric, sale_price numeric, effective_price numeric, max_price numeric,
  in_stock boolean, variant_count integer, image_url text, image_alt text, hover_image_url text, is_customizable boolean,
  total_count bigint
)
language sql
stable
security definer
set search_path = public
as $$
  with q as (
    select case when coalesce(trim(p_query), '') = '' then null else websearch_to_tsquery('simple', p_query) end as tsq,
           nullif(trim(p_query), '') as raw
  ),
  base as (
    select p.*,
           (select min(coalesce(v.sale_price, v.price)) from shop_variants v where v.product_id = p.id and v.is_active) as eff_price,
           (select min(v.price) from shop_variants v where v.product_id = p.id and v.is_active) as min_price,
           (select max(coalesce(v.sale_price, v.price)) from shop_variants v where v.product_id = p.id and v.is_active) as top_price,
           (select bool_or(v.sale_price is not null and v.sale_price < v.price) from shop_variants v where v.product_id = p.id and v.is_active) as has_sale,
           (select bool_or(not v.track_inventory or v.stock > 0) from shop_variants v where v.product_id = p.id and v.is_active) as available,
           (select count(*)::int from shop_variants v where v.product_id = p.id and v.is_active) as n_variants,
           case when (select tsq from q) is null then 0 else ts_rank(p.search, (select tsq from q)) end as rank
      from shop_products p
     where p.status = 'active'
       and (p.publish_at is null or p.publish_at <= now())
       and (p_category_ids is null or p.category_id = any (p_category_ids))
       and (p_product_ids is null or p.id = any (p_product_ids))
       and (p_collection_id is null or exists (select 1 from shop_collection_products cp where cp.collection_id = p_collection_id and cp.product_id = p.id))
       and (p_material is null or p.material ilike p_material)
       and (p_technology is null or p.print_technology = p_technology or (p.print_technology = 'fdm_sla' and p_technology in ('fdm', 'sla')))
       and ((select raw from q) is null
            or p.search @@ (select tsq from q)
            or p.name ilike '%' || replace(replace((select raw from q), '%', ''), '_', '') || '%')
  ),
  filtered as (
    select * from base
     where n_variants > 0
       and (p_min_price is null or eff_price >= p_min_price)
       and (p_max_price is null or eff_price <= p_max_price)
       and (not p_in_stock or available)
       and (not p_on_sale or has_sale)
  )
  select f.id, f.slug, f.name, f.short_description, f.category_id, f.material, f.print_technology,
         f.is_featured, f.is_bestseller, f.is_new, f.rating_avg, f.rating_count, f.sold_count, f.created_at,
         f.min_price, (select min(v.sale_price) from shop_variants v where v.product_id = f.id and v.is_active and v.sale_price < v.price),
         f.eff_price, f.top_price, f.available, f.n_variants,
         (select i.url from shop_product_images i where i.product_id = f.id order by i.sort_order, i.created_at limit 1),
         (select i.alt from shop_product_images i where i.product_id = f.id order by i.sort_order, i.created_at limit 1),
         (select i.url from shop_product_images i where i.product_id = f.id order by i.sort_order, i.created_at offset 1 limit 1),
         jsonb_array_length(f.customization) > 0,
         count(*) over ()
    from filtered f
   order by
     case when p_sort = 'price_asc' then f.eff_price end asc nulls last,
     case when p_sort = 'price_desc' then f.eff_price end desc nulls last,
     case when p_sort = 'newest' then f.created_at end desc,
     case when p_sort = 'popular' then f.sold_count end desc,
     case when p_sort = 'rating' then f.rating_avg end desc,
     case when p_sort = 'relevance' then f.rank end desc,
     f.available desc, f.is_featured desc, f.sold_count desc, f.created_at desc
   limit greatest(1, least(p_limit, 100)) offset greatest(0, p_offset);
$$;

-- Dashboard figures for a date range (paid + COD orders count as sales).
create or replace function public.shop_dashboard(p_from timestamptz, p_to timestamptz)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with sales as (
    select * from shop_orders
     where created_at >= p_from and created_at < p_to
       and payment_status in ('paid', 'cod_pending', 'partially_refunded')
       and status not in ('cancelled', 'refunded')
  )
  select jsonb_build_object(
    'total_sales', coalesce((select sum(grand_total) from sales), 0),
    'total_orders', (select count(*) from sales),
    'average_order_value', coalesce((select round(avg(grand_total), 2) from sales), 0),
    'new_customers', (select count(*) from shop_customers where created_at >= p_from and created_at < p_to and status <> 'deleted'),
    'total_customers', (select count(*) from shop_customers where status <> 'deleted'),
    'pending_payment', (select count(*) from shop_orders where status = 'pending_payment' and created_at > now() - interval '2 days'),
    'to_process', (select count(*) from shop_orders where status in ('payment_confirmed', 'processing')),
    'awaiting_shipment', (select count(*) from shop_orders where status = 'ready_for_shipment'),
    'needs_review', (select count(*) from shop_orders where needs_review),
    'revenue_by_day', coalesce((
      select jsonb_agg(jsonb_build_object('day', d.day, 'revenue', d.revenue, 'orders', d.orders) order by d.day)
        from (
          select to_char(gs.day, 'YYYY-MM-DD') as day,
                 coalesce(sum(s.grand_total), 0) as revenue,
                 count(s.id) as orders
            from generate_series(date_trunc('day', p_from at time zone 'Asia/Kolkata'),
                                 date_trunc('day', (p_to - interval '1 second') at time zone 'Asia/Kolkata'),
                                 interval '1 day') as gs(day)
            left join sales s on date_trunc('day', s.created_at at time zone 'Asia/Kolkata') = gs.day
           group by gs.day
        ) d), '[]'::jsonb),
    'bestsellers', coalesce((
      select jsonb_agg(b order by b.units desc)
        from (
          select i.product_id, max(i.product_name) as name, sum(i.quantity) as units, sum(i.line_total) as revenue
            from shop_order_items i join sales s on s.id = i.order_id
           group by i.product_id
           order by sum(i.quantity) desc
           limit 5
        ) b), '[]'::jsonb),
    'low_stock', coalesce((
      select jsonb_agg(l)
        from (
          select v.id as variant_id, v.sku, v.stock, v.low_stock_threshold, p.id as product_id, p.name, v.title
            from shop_variants v join shop_products p on p.id = v.product_id
           where v.track_inventory and v.is_active and p.status = 'active' and v.stock <= v.low_stock_threshold
           order by v.stock asc
           limit 10
        ) l), '[]'::jsonb)
  );
$$;

-- ── Privileges & Row Level Security ────────────────────────────────────────
grant usage on schema public to service_role;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;

-- Function EXECUTE privileges are locked down in the final block of this file.

do $$
declare t text;
begin
  foreach t in array array[
    'shop_customers', 'shop_customer_sessions', 'shop_admins', 'shop_admin_sessions', 'shop_auth_tokens', 'shop_admin_audit',
    'shop_addresses', 'shop_categories', 'shop_products', 'shop_product_images', 'shop_variants', 'shop_inventory_movements',
    'shop_collections', 'shop_collection_products', 'shop_banners', 'shop_reviews', 'shop_carts', 'shop_cart_items',
    'shop_wishlist_items', 'shop_coupons', 'shop_orders', 'shop_order_items', 'shop_order_events', 'shop_coupon_redemptions',
    'shop_payments', 'shop_refunds', 'shop_shipments', 'shop_webhook_events', 'shop_settings', 'shop_newsletter', 'shop_invoice_counters'
  ] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- ── Storage: public bucket for product photos, 3D preview models and banners ─
-- Uploads happen only from the admin dashboard (server-side, validated).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('shop-media', 'shop-media', true, 52428800,
        array['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'model/stl', 'application/octet-stream', 'model/3mf', 'text/plain', 'video/mp4', 'video/webm'])
on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- ── v2: courier tracking (Delhivery) — safe to re-run ──────────────────────
alter table public.shop_shipments add column if not exists last_status text;          -- courier's own wording, e.g. "In Transit"
alter table public.shop_shipments add column if not exists last_status_type text;     -- Delhivery StatusType: UD / DL / RT / PU / CN …
alter table public.shop_shipments add column if not exists last_location text;
alter table public.shop_shipments add column if not exists last_event_at timestamptz;
alter table public.shop_shipments add column if not exists expected_delivery date;
alter table public.shop_shipments add column if not exists last_synced_at timestamptz;
alter table public.shop_shipments add column if not exists sync_error text;
create index if not exists shop_shipments_tracking_idx on public.shop_shipments (provider, status) where tracking_number is not null;
create index if not exists shop_shipments_awb_idx on public.shop_shipments (tracking_number);

-- ── v3: durable rate limits, atomic login lockout, one-time admin setup ────
-- Serverless hosts (Netlify) run many short-lived instances, so in-memory
-- counters are not enough. These live in the database and are shared by all.

-- Fixed-window rate limit counters. `key` is a salted hash (never a raw IP/email).
create table if not exists public.shop_rate_limits (
  key          text primary key,
  window_start timestamptz not null,
  hits         integer not null,
  expires_at   timestamptz not null
);
create index if not exists shop_rate_limits_expires_idx on public.shop_rate_limits (expires_at);
alter table public.shop_rate_limits enable row level security;

-- Counts one hit atomically; returns {"allowed": bool, "retry_after": seconds}.
create or replace function public.shop_rate_limit_hit(p_key text, p_limit integer, p_window_seconds integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare r public.shop_rate_limits;
begin
  insert into public.shop_rate_limits as t (key, window_start, hits, expires_at)
  values (p_key, now(), 1, now() + make_interval(secs => p_window_seconds))
  on conflict (key) do update set
    window_start = case when t.expires_at <= now() then now() else t.window_start end,
    hits         = case when t.expires_at <= now() then 1 else t.hits + 1 end,
    expires_at   = case when t.expires_at <= now() then now() + make_interval(secs => p_window_seconds) else t.expires_at end
  returning * into r;
  return jsonb_build_object(
    'allowed', r.hits <= p_limit,
    'retry_after', greatest(0, ceil(extract(epoch from (r.expires_at - now())))::int)
  );
end $$;

-- Reserves one login attempt for an account BEFORE the password is checked, so even
-- parallel requests can't exceed p_max attempts. The attempt that reaches p_max sets
-- locked_until; while locked, no attempt is granted. A successful login resets the
-- counter (done by the server). Returns false when the account is locked.
create or replace function public.shop_login_attempt(p_kind text, p_id uuid, p_max integer, p_lock_minutes integer)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare granted boolean;
begin
  if p_kind = 'admin' then
    update public.shop_admins set
      failed_logins = case when failed_logins + 1 >= p_max then 0 else failed_logins + 1 end,
      locked_until  = case when failed_logins + 1 >= p_max then now() + make_interval(mins => p_lock_minutes) else null end
    where id = p_id and (locked_until is null or locked_until <= now())
    returning true into granted;
  elsif p_kind = 'customer' then
    update public.shop_customers set
      failed_logins = case when failed_logins + 1 >= p_max then 0 else failed_logins + 1 end,
      locked_until  = case when failed_logins + 1 >= p_max then now() + make_interval(mins => p_lock_minutes) else null end
    where id = p_id and (locked_until is null or locked_until <= now())
    returning true into granted;
  else
    raise exception 'unknown account kind %', p_kind;
  end if;
  return coalesce(granted, false);
end $$;

-- Creates the first (owner) admin only if no admin exists — atomic, so two
-- simultaneous setup requests can't both succeed. Returns null once any admin exists.
create or replace function public.shop_create_first_admin(p_email text, p_full_name text, p_password_hash text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare new_id uuid;
begin
  lock table public.shop_admins in share row exclusive mode;
  if exists (select 1 from public.shop_admins) then
    return null;
  end if;
  insert into public.shop_admins (email, full_name, role, password_hash)
  values (lower(trim(p_email)), p_full_name, 'owner', p_password_hash)
  returning id into new_id;
  return new_id;
end $$;

-- ── v3: product presentation and discovery (Phase 1) — safe to re-run ─────

-- Product videos and printing timelapses (files in the shop-media bucket).
create table if not exists public.shop_product_media (
  id            uuid primary key default gen_random_uuid(),
  product_id    uuid not null references public.shop_products (id) on delete cascade,
  kind          text not null check (kind in ('video', 'timelapse')),
  url           text not null,
  storage_path  text,
  poster_url    text,
  poster_path   text,
  title         text,
  sort_order    integer not null default 0,
  created_at    timestamptz not null default now()
);
create index if not exists shop_product_media_product_idx on public.shop_product_media (product_id, sort_order);

-- Per-variant size: dimensions for "Compare sizes" and an optional size-reference photo.
alter table public.shop_variants add column if not exists length_mm numeric(10, 2);
alter table public.shop_variants add column if not exists width_mm numeric(10, 2);
alter table public.shop_variants add column if not exists height_mm numeric(10, 2);
alter table public.shop_variants add column if not exists size_reference_url text;

-- Colour swatches per option value: { "Black": { "hex": "#111111" }, "Marble": { "imageUrl": "https://…" } }
alter table public.shop_products add column if not exists option_swatches jsonb not null default '{}'::jsonb;
-- Gift finder tags.
alter table public.shop_products add column if not exists gift_recipients text[] not null default '{}';
alter table public.shop_products add column if not exists gift_occasions text[] not null default '{}';
create index if not exists shop_products_gift_recipients_idx on public.shop_products using gin (gift_recipients);
create index if not exists shop_products_gift_occasions_idx on public.shop_products using gin (gift_occasions);

-- "Frequently bought together" bundles: 2–5 variants and a discount (₹ per bundle or % of the bundle).
create table if not exists public.shop_bundles (
  id              uuid primary key default gen_random_uuid(),
  name            text not null,
  description     text,
  discount_type   text not null check (discount_type in ('percent', 'fixed')),
  discount_value  numeric(12, 2) not null check (discount_value >= 0),
  is_active       boolean not null default true,
  sort_order      integer not null default 0,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint shop_bundles_percent_check check (discount_type <> 'percent' or discount_value <= 90)
);
create table if not exists public.shop_bundle_items (
  id          uuid primary key default gen_random_uuid(),
  bundle_id   uuid not null references public.shop_bundles (id) on delete cascade,
  variant_id  uuid not null references public.shop_variants (id) on delete cascade,
  quantity    integer not null default 1 check (quantity between 1 and 10),
  sort_order  integer not null default 0,
  unique (bundle_id, variant_id)
);
create index if not exists shop_bundle_items_variant_idx on public.shop_bundle_items (variant_id);

do $$
declare t text;
begin
  foreach t in array array['shop_product_media', 'shop_bundles', 'shop_bundle_items'] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- "Customers also bought": products that appear in the same (non-cancelled) orders in the last year.
create or replace function public.shop_also_bought(p_product_id uuid, p_limit integer default 8)
returns table (product_id uuid, together integer)
language sql
stable
security definer
set search_path = public
as $$
  select oi2.product_id, count(distinct oi2.order_id)::integer as together
    from shop_order_items oi1
    join shop_orders o on o.id = oi1.order_id
                      and o.status not in ('pending_payment', 'cancelled', 'refunded')
                      and o.created_at > now() - interval '365 days'
    join shop_order_items oi2 on oi2.order_id = oi1.order_id
                             and oi2.product_id is not null
                             and oi2.product_id <> p_product_id
    join shop_products p on p.id = oi2.product_id and p.status = 'active'
   where oi1.product_id = p_product_id
   group by oi2.product_id
   order by together desc, oi2.product_id
   limit least(greatest(coalesce(p_limit, 8), 1), 24);
$$;

-- ── v4: custom 3D printing, pay links and bulk pricing (Phase 2) — safe to re-run ──

-- Bulk / B2B quantity tiers: [{ "minQty": 10, "percent": 5 }, …]. A variant's tiers override its product's.
alter table public.shop_products add column if not exists bulk_tiers jsonb not null default '[]'::jsonb;
alter table public.shop_variants add column if not exists bulk_tiers jsonb;
-- Show "Request bulk quote" from this quantity (null = store default).
alter table public.shop_products add column if not exists bulk_quote_min_qty integer;
do $$ begin
  alter table public.shop_products drop constraint if exists shop_products_bulk_tiers_check;
  alter table public.shop_products add constraint shop_products_bulk_tiers_check check (jsonb_typeof(bulk_tiers) = 'array');
  alter table public.shop_variants drop constraint if exists shop_variants_bulk_tiers_check;
  alter table public.shop_variants add constraint shop_variants_bulk_tiers_check check (bulk_tiers is null or jsonb_typeof(bulk_tiers) = 'array');
  alter table public.shop_products drop constraint if exists shop_products_bulk_quote_check;
  alter table public.shop_products add constraint shop_products_bulk_quote_check check (bulk_quote_min_qty is null or bulk_quote_min_qty between 2 and 100000);
end $$;

-- Upload-to-buy custom prints. The file lives in the private quote bucket; the price is
-- computed on the server from the measured model and the pricing config.
create table if not exists public.shop_custom_prints (
  id             uuid primary key default gen_random_uuid(),
  owner_key      text not null,
  storage_path   text not null,
  file_name      text not null,
  file_ext       text not null check (file_ext in ('stl', 'obj', '3mf')),
  file_size      bigint not null check (file_size > 0),
  analysis       jsonb not null,
  -- Options and price are set when the customer adds the print to the cart ('measured' → 'in_cart').
  technology     text check (technology in ('fdm', 'sla')),
  material_slug  text,
  material_name  text,
  colour         text,
  quality        text check (quality in ('draft', 'standard', 'fine')),
  quantity       integer check (quantity between 1 and 999),
  unit_price     numeric(12, 2) check (unit_price > 0),
  gst_rate       numeric(5, 2) not null default 18,
  status         text not null default 'measured' check (status in ('measured', 'in_cart', 'reserved', 'ordered', 'removed')),
  order_id       uuid references public.shop_orders (id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  expires_at     timestamptz not null default now() + interval '30 days'
);
create index if not exists shop_custom_prints_owner_idx on public.shop_custom_prints (owner_key, status);
create index if not exists shop_custom_prints_order_idx on public.shop_custom_prints (order_id);
create index if not exists shop_custom_prints_cleanup_idx on public.shop_custom_prints (status, expires_at);
do $$ begin
  alter table public.shop_custom_prints drop constraint if exists shop_custom_prints_priced_check;
  alter table public.shop_custom_prints add constraint shop_custom_prints_priced_check
    check (status in ('measured', 'removed') or (unit_price is not null and quantity is not null and material_slug is not null and colour is not null and quality is not null and technology is not null));
end $$;

-- Quote-to-order pay links: fixed items and price, a validity date, one paid order.
-- Only the SHA-256 of the secret in /pay/<secret> is stored.
create table if not exists public.shop_pay_links (
  id               uuid primary key default gen_random_uuid(),
  token_hash       text not null unique,
  reference        text not null unique,
  enquiry_id       uuid references public.enquiries (id) on delete set null,
  customer_name    text not null,
  email            text not null,
  phone            text not null,
  items            jsonb not null check (jsonb_typeof(items) = 'array'),
  shipping_amount  numeric(12, 2) not null default 0 check (shipping_amount >= 0),
  total            numeric(12, 2) not null check (total > 0),
  note             text,
  valid_until      timestamptz not null,
  status           text not null default 'active' check (status in ('active', 'used', 'cancelled')),
  order_id         uuid references public.shop_orders (id) on delete set null,
  created_by       uuid references public.shop_admins (id) on delete set null,
  used_at          timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index if not exists shop_pay_links_created_idx on public.shop_pay_links (created_at desc);

alter table public.shop_order_items add column if not exists custom_print_id uuid references public.shop_custom_prints (id) on delete set null;
alter table public.shop_orders add column if not exists pay_link_id uuid references public.shop_pay_links (id) on delete set null;
create index if not exists shop_orders_pay_link_idx on public.shop_orders (pay_link_id) where pay_link_id is not null;

do $$
declare t text;
begin
  foreach t in array array['shop_custom_prints', 'shop_pay_links'] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- Clean up custom prints nobody bought: returns the storage paths so the server can delete the files.
create or replace function public.shop_expire_custom_prints(p_limit integer default 200)
returns table (id uuid, storage_path text)
language plpgsql
security definer
set search_path = public
as $$
begin
  return query
  with gone as (
    select c.id from shop_custom_prints c
     where c.expires_at < now() and c.status in ('measured', 'in_cart', 'removed')
     order by c.expires_at
     limit least(greatest(coalesce(p_limit, 200), 1), 1000)
     for update skip locked
  )
  delete from shop_custom_prints c using gone where c.id = gone.id
  returning c.id, c.storage_path;
end $$;

-- ── Phase 3: checkout and payment ───────────────────────────────────────────
-- Discount for paying online: stored per order, only ever on online (Razorpay) orders.
alter table public.shop_orders add column if not exists prepaid_discount numeric(12, 2) not null default 0;
do $$ begin
  alter table public.shop_orders drop constraint if exists shop_orders_prepaid_discount_check;
  alter table public.shop_orders add constraint shop_orders_prepaid_discount_check
    check (prepaid_discount >= 0 and (prepaid_discount = 0 or payment_method = 'razorpay'));
end $$;

-- COD confirmation: the customer confirms by link (token hash only) or by replying YES.
alter table public.shop_orders add column if not exists cod_confirm_status text;
alter table public.shop_orders add column if not exists cod_confirm_token_hash text;
alter table public.shop_orders add column if not exists cod_confirm_channel text;
alter table public.shop_orders add column if not exists cod_confirm_sent_at timestamptz;
alter table public.shop_orders add column if not exists cod_confirmed_at timestamptz;
alter table public.shop_orders add column if not exists cod_confirm_flagged_at timestamptz;
do $$ begin
  alter table public.shop_orders drop constraint if exists shop_orders_cod_confirm_status_check;
  alter table public.shop_orders add constraint shop_orders_cod_confirm_status_check
    check (cod_confirm_status is null or cod_confirm_status in ('pending', 'confirmed', 'cancelled'));
end $$;
create unique index if not exists shop_orders_cod_confirm_token_idx on public.shop_orders (cod_confirm_token_hash) where cod_confirm_token_hash is not null;
create index if not exists shop_orders_cod_pending_idx on public.shop_orders (cod_confirm_sent_at) where cod_confirm_status = 'pending';

-- One-time sign-in codes. Only salted hashes of the identifier's code are stored.
create table if not exists public.shop_login_codes (
  id               uuid primary key default gen_random_uuid(),
  identifier_hash  text not null,
  channel          text not null check (channel in ('email', 'phone')),
  salt             text not null,
  code_hash        text not null,
  attempts         integer not null default 0,
  expires_at       timestamptz not null,
  consumed_at      timestamptz,
  ip_hash          text,
  created_at       timestamptz not null default now()
);
create index if not exists shop_login_codes_identifier_idx on public.shop_login_codes (identifier_hash, created_at desc);
create index if not exists shop_login_codes_expires_idx on public.shop_login_codes (expires_at);

-- PIN code → city/state answers from the lookup API, cached for 30 days.
create table if not exists public.shop_pincode_cache (
  pincode     text primary key check (pincode ~ '^[1-9][0-9]{5}$'),
  city        text,
  state       text,
  fetched_at  timestamptz not null default now()
);

-- Abandoned cart recovery: how to reach the shopper (only with consent), and the one reminder.
alter table public.shop_carts add column if not exists contact_email text;
alter table public.shop_carts add column if not exists contact_phone text;
alter table public.shop_carts add column if not exists contact_name text;
alter table public.shop_carts add column if not exists marketing_consent boolean not null default false;
alter table public.shop_carts add column if not exists whatsapp_consent boolean not null default false;
alter table public.shop_carts add column if not exists contact_at timestamptz;
alter table public.shop_carts add column if not exists reminder_sent_at timestamptz;
alter table public.shop_carts add column if not exists reminder_token_hash text;
alter table public.shop_carts add column if not exists reminder_coupon text;
alter table public.shop_carts add column if not exists recovered_at timestamptz;
create unique index if not exists shop_carts_reminder_token_idx on public.shop_carts (reminder_token_hash) where reminder_token_hash is not null;
create index if not exists shop_carts_reminder_due_idx on public.shop_carts (updated_at) where reminder_sent_at is null;

-- "Don't send me cart reminders": hashes of the email / 10-digit mobile.
create table if not exists public.shop_cart_reminder_optouts (
  contact_hash  text primary key,
  created_at    timestamptz not null default now()
);

do $$
declare t text;
begin
  foreach t in array array['shop_login_codes', 'shop_pincode_cache', 'shop_cart_reminder_optouts'] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- Check a one-time code atomically: locks the row, counts the attempt, and
-- consumes the code on success or on the last allowed wrong guess.
-- Returns 'ok' | 'wrong' | 'locked' | 'expired'.
create or replace function public.shop_login_code_check(p_id uuid, p_code_hash text, p_max_attempts integer default 5)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare r shop_login_codes%rowtype;
begin
  select * into r from shop_login_codes where id = p_id for update;
  if not found or r.consumed_at is not null or r.expires_at <= now() then
    return 'expired';
  end if;
  if r.code_hash = p_code_hash then
    update shop_login_codes set attempts = attempts + 1, consumed_at = now() where id = p_id;
    return 'ok';
  end if;
  update shop_login_codes set attempts = attempts + 1 where id = p_id returning * into r;
  if r.attempts >= greatest(coalesce(p_max_attempts, 5), 1) then
    update shop_login_codes set consumed_at = now() where id = p_id; -- last wrong guess burns the code
    return 'locked';
  end if;
  return 'wrong';
end $$;

-- ── Phase 4: after purchase — safe to re-run ───────────────────────────────
-- New order status "Printing" between Processing and Ready for shipment.
-- (Postgres can't use a new enum value in the same transaction, so nothing below refers to it.)
alter type public.shop_order_status add value if not exists 'printing' before 'ready_for_shipment';

-- WhatsApp order updates (checkout opt-in), photo of the finished item, delivery time
-- (starts the return window and the review / "order again" timers) and one-off sends.
alter table public.shop_orders add column if not exists whatsapp_updates boolean not null default false;
alter table public.shop_orders add column if not exists printing_photo_path text;
alter table public.shop_orders add column if not exists printing_photo_at timestamptz;
alter table public.shop_orders add column if not exists delivered_at timestamptz;
alter table public.shop_orders add column if not exists review_token_hash text;
alter table public.shop_orders add column if not exists review_request_sent_at timestamptz;
alter table public.shop_orders add column if not exists reorder_reminder_sent_at timestamptz;
create unique index if not exists shop_orders_review_token_idx on public.shop_orders (review_token_hash) where review_token_hash is not null;
create index if not exists shop_orders_delivered_idx on public.shop_orders (delivered_at) where delivered_at is not null;
-- Orders delivered before this version: take the time of their "Delivered" history entry.
update public.shop_orders o
   set delivered_at = coalesce(
     (select max(e.created_at) from public.shop_order_events e where e.order_id = o.id and e.status = 'delivered'),
     (select max(s.delivered_at) from public.shop_shipments s where s.order_id = o.id),
     o.updated_at)
 where o.status = 'delivered' and o.delivered_at is null;

-- Stock movements caused by returns (restock) and replacements (a new unit goes out).
do $$ begin
  alter table public.shop_inventory_movements drop constraint if exists shop_inventory_movements_reason_check;
  alter table public.shop_inventory_movements add constraint shop_inventory_movements_reason_check
    check (reason in ('order', 'cancellation', 'refund', 'payment_expired', 'adjustment', 'restock', 'import', 'initial', 'return', 'replacement'));
end $$;

-- Self-service returns and replacements.
create table if not exists public.shop_returns (
  id                  uuid primary key default gen_random_uuid(),
  return_number       text not null unique,
  order_id            uuid not null references public.shop_orders (id) on delete cascade,
  customer_id         uuid references public.shop_customers (id) on delete set null,
  type                text not null check (type in ('return', 'replacement')),
  status              text not null default 'requested' check (status in ('requested', 'approved', 'rejected', 'received', 'refunded', 'replaced', 'closed')),
  reason              text not null,
  details             text check (char_length(details) <= 2000),
  admin_note          text check (char_length(admin_note) <= 1000),
  refund_amount       numeric(12, 2) check (refund_amount is null or refund_amount >= 0),
  restocked_at        timestamptz,
  replacement_sent_at timestamptz,
  decided_at          timestamptz,
  closed_at           timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
create index if not exists shop_returns_order_idx on public.shop_returns (order_id, created_at desc);
create index if not exists shop_returns_status_idx on public.shop_returns (status, created_at desc);

create table if not exists public.shop_return_items (
  return_id      uuid not null references public.shop_returns (id) on delete cascade,
  order_item_id  uuid not null references public.shop_order_items (id) on delete cascade,
  quantity       integer not null check (quantity > 0),
  primary key (return_id, order_item_id)
);

create table if not exists public.shop_return_photos (
  id            uuid primary key default gen_random_uuid(),
  return_id     uuid not null references public.shop_returns (id) on delete cascade,
  storage_path  text not null,
  created_at    timestamptz not null default now()
);
create index if not exists shop_return_photos_return_idx on public.shop_return_photos (return_id);

drop trigger if exists shop_returns_updated_at on public.shop_returns;
create trigger shop_returns_updated_at before update on public.shop_returns for each row execute function public.shop_touch_updated_at();

-- Reviews: linked to the order they came from (verified buyers only), with optional photos
-- and the one-time reward coupon for photo reviews.
alter table public.shop_reviews add column if not exists order_id uuid references public.shop_orders (id) on delete set null;
alter table public.shop_reviews add column if not exists photo_paths text[] not null default '{}';
alter table public.shop_reviews add column if not exists photo_urls text[] not null default '{}';
alter table public.shop_reviews add column if not exists reward_coupon text;
alter table public.shop_reviews add column if not exists rewarded_at timestamptz;
create unique index if not exists shop_reviews_one_per_order on public.shop_reviews (product_id, order_id) where order_id is not null;

-- Re-order and occasion reminders (opt-in; every email carries an unsubscribe link).
create table if not exists public.shop_reminder_subscribers (
  id               uuid primary key default gen_random_uuid(),
  email            text not null,
  name             text,
  customer_id      uuid references public.shop_customers (id) on delete set null,
  -- Random, only good for unsubscribing; kept as-is so every past email's link keeps working.
  unsubscribe_token text not null unique,
  source           text,
  subscribed_at    timestamptz not null default now(),
  unsubscribed_at  timestamptz,
  last_sent_at     timestamptz
);
create unique index if not exists shop_reminder_subscribers_email_idx on public.shop_reminder_subscribers (lower(email));

create table if not exists public.shop_reminder_campaigns (
  id            uuid primary key default gen_random_uuid(),
  name          text not null check (char_length(name) between 1 and 120),
  subject       text not null check (char_length(subject) between 1 and 150),
  message       text not null check (char_length(message) between 1 and 2000),
  occasion_date date not null,
  days_before   integer not null default 7 check (days_before between 0 and 60),
  coupon_code   text,
  link_path     text not null default '/' check (link_path ~ '^/[A-Za-z0-9/_?=&.-]*$'),
  status        text not null default 'draft' check (status in ('draft', 'scheduled', 'sending', 'sent', 'cancelled')),
  sent_count    integer not null default 0,
  sent_at       timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists shop_reminder_campaigns_due_idx on public.shop_reminder_campaigns (occasion_date) where status in ('scheduled', 'sending');
drop trigger if exists shop_reminder_campaigns_updated_at on public.shop_reminder_campaigns;
create trigger shop_reminder_campaigns_updated_at before update on public.shop_reminder_campaigns for each row execute function public.shop_touch_updated_at();

create table if not exists public.shop_reminder_sends (
  campaign_id    uuid not null references public.shop_reminder_campaigns (id) on delete cascade,
  subscriber_id  uuid not null references public.shop_reminder_subscribers (id) on delete cascade,
  sent_at        timestamptz not null default now(),
  primary key (campaign_id, subscriber_id)
);

do $$
declare t text;
begin
  foreach t in array array['shop_returns', 'shop_return_items', 'shop_return_photos', 'shop_reminder_subscribers', 'shop_reminder_campaigns', 'shop_reminder_sends'] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- Create a return/replacement request atomically. Locks the order so two requests can't
-- claim the same units; checks the order is delivered and each quantity is still free.
-- p_items: [{"order_item_id": uuid, "quantity": int}]. Returns {"id", "return_number"}.
-- The return window and the personalised-item rule are checked by the server before this.
create or replace function public.shop_request_return(p_order_id uuid, p_return jsonb, p_items jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order  record;
  v_item   jsonb;
  v_qty    integer;
  v_bought integer;
  v_taken  integer;
  v_id     uuid;
  v_number text := p_return->>'return_number';
begin
  select * into v_order from shop_orders where id = p_order_id for update;
  if not found then raise exception 'SHOP_RETURN_ORDER'; end if;
  if v_order.status::text <> 'delivered' then raise exception 'SHOP_RETURN_NOT_DELIVERED'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'SHOP_RETURN_ITEMS'; end if;
  if coalesce(p_return->>'type', '') not in ('return', 'replacement') then raise exception 'SHOP_RETURN_TYPE'; end if;

  for v_item in select value from jsonb_array_elements(p_items) loop
    v_qty := (v_item->>'quantity')::integer;
    select quantity into v_bought from shop_order_items where id = (v_item->>'order_item_id')::uuid and order_id = p_order_id;
    if not found or v_qty is null or v_qty < 1 then raise exception 'SHOP_RETURN_ITEMS'; end if;
    select coalesce(sum(ri.quantity), 0) into v_taken
      from shop_return_items ri join shop_returns r on r.id = ri.return_id
     where ri.order_item_id = (v_item->>'order_item_id')::uuid and r.status <> 'rejected';
    if v_taken + v_qty > v_bought then raise exception 'SHOP_RETURN_QUANTITY'; end if;
  end loop;

  insert into shop_returns (return_number, order_id, customer_id, type, reason, details)
  values (v_number, p_order_id, v_order.customer_id, p_return->>'type', p_return->>'reason', nullif(p_return->>'details', ''))
  returning id into v_id;
  insert into shop_return_items (return_id, order_item_id, quantity)
  select v_id, (value->>'order_item_id')::uuid, (value->>'quantity')::integer from jsonb_array_elements(p_items);
  return jsonb_build_object('id', v_id, 'return_number', v_number);
end $$;

-- Stock for a return: 'restock' puts the returned units back on sale, 'replace' takes the
-- replacement units out. Each happens at most once per return; untracked variants are skipped.
create or replace function public.shop_return_stock(p_return_id uuid, p_action text, p_admin_id uuid default null)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ret   record;
  v_item  record;
  v_stock integer;
  v_delta integer;
begin
  if p_action not in ('restock', 'replace') then raise exception 'SHOP_RETURN_ACTION'; end if;
  select r.*, o.order_number into v_ret from shop_returns r join shop_orders o on o.id = r.order_id where r.id = p_return_id for update of r;
  if not found then return false; end if;
  if p_action = 'restock' and v_ret.restocked_at is not null then return false; end if;
  if p_action = 'replace' and v_ret.replacement_sent_at is not null then return false; end if;

  for v_item in
    select oi.variant_id, ri.quantity from shop_return_items ri join shop_order_items oi on oi.id = ri.order_item_id
     where ri.return_id = p_return_id and oi.variant_id is not null order by oi.variant_id
  loop
    v_delta := case when p_action = 'restock' then v_item.quantity else -v_item.quantity end;
    update shop_variants set stock = greatest(stock + v_delta, 0) where id = v_item.variant_id and track_inventory returning stock into v_stock;
    if found then
      insert into shop_inventory_movements (variant_id, delta, stock_after, reason, order_id, admin_id, note)
      values (v_item.variant_id, v_delta, v_stock, case when p_action = 'restock' then 'return' else 'replacement' end, v_ret.order_id, p_admin_id, v_ret.return_number);
    end if;
  end loop;

  if p_action = 'restock' then update shop_returns set restocked_at = now() where id = p_return_id;
  else update shop_returns set replacement_sent_at = now() where id = p_return_id; end if;
  return true;
end $$;

-- ── Phase 5: loyalty and marketing — safe to re-run ────────────────────────
-- Order fields: gift options, loyalty points used/earned/given back, referral discount.
alter table public.shop_orders add column if not exists gift_message text;
alter table public.shop_orders add column if not exists gift_wrap boolean not null default false;
alter table public.shop_orders add column if not exists gift_wrap_fee numeric(12, 2) not null default 0;
alter table public.shop_orders add column if not exists hide_prices boolean not null default false;
alter table public.shop_orders add column if not exists loyalty_points_redeemed integer not null default 0;
alter table public.shop_orders add column if not exists loyalty_discount numeric(12, 2) not null default 0;
alter table public.shop_orders add column if not exists loyalty_points_earned integer not null default 0;
alter table public.shop_orders add column if not exists loyalty_points_restored integer not null default 0;
alter table public.shop_orders add column if not exists loyalty_points_reversed integer not null default 0;
alter table public.shop_orders add column if not exists loyalty_settled_fraction numeric(6, 4) not null default 0;
alter table public.shop_orders add column if not exists referral_code text;
alter table public.shop_orders add column if not exists referral_discount numeric(12, 2) not null default 0;
do $$ begin
  alter table public.shop_orders add constraint shop_orders_gift_message_len check (gift_message is null or char_length(gift_message) <= 500);
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.shop_orders add constraint shop_orders_loyalty_nonneg check (loyalty_points_redeemed >= 0 and loyalty_points_earned >= 0 and loyalty_discount >= 0 and gift_wrap_fee >= 0 and referral_discount >= 0);
exception when duplicate_object then null; end $$;

-- Loyalty points ledger: one row per change; the balance is the sum. Earned rows carry an
-- expiry; points are used oldest first (see shop_loyalty_expire).
create table if not exists public.shop_loyalty_ledger (
  id           uuid primary key default gen_random_uuid(),
  customer_id  uuid not null references public.shop_customers (id) on delete cascade,
  order_id     uuid references public.shop_orders (id) on delete set null,
  kind         text not null check (kind in ('earn', 'redeem', 'restore', 'reverse', 'expire', 'adjust')),
  points       integer not null check (points <> 0),
  expires_at   timestamptz,
  note         text check (char_length(note) <= 300),
  admin_id     uuid,
  created_at   timestamptz not null default now()
);
create index if not exists shop_loyalty_ledger_customer_idx on public.shop_loyalty_ledger (customer_id, created_at desc);
create unique index if not exists shop_loyalty_one_earn_per_order on public.shop_loyalty_ledger (order_id) where kind = 'earn';
create unique index if not exists shop_loyalty_one_redeem_per_order on public.shop_loyalty_ledger (order_id) where kind = 'redeem';

-- Referral programme: one code per customer; one referral per friend (by email and by phone).
create table if not exists public.shop_referral_codes (
  customer_id  uuid primary key references public.shop_customers (id) on delete cascade,
  code         text not null unique check (code ~ '^[A-Z0-9]{6,12}$'),
  is_active    boolean not null default true,
  created_at   timestamptz not null default now()
);

create table if not exists public.shop_referrals (
  id                  uuid primary key default gen_random_uuid(),
  referrer_id         uuid not null references public.shop_customers (id) on delete cascade,
  code                text not null,
  order_id            uuid not null unique references public.shop_orders (id) on delete cascade,
  friend_customer_id  uuid references public.shop_customers (id) on delete set null,
  friend_email        text not null,
  friend_key          text not null,
  friend_phone        text,
  friend_discount     numeric(12, 2) not null default 0,
  status              text not null default 'pending' check (status in ('pending', 'rewarded', 'void')),
  reward_amount       numeric(12, 2),
  reward_coupon       text,
  rewarded_at         timestamptz,
  voided_at           timestamptz,
  void_reason         text check (char_length(void_reason) <= 200),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);
create index if not exists shop_referrals_referrer_idx on public.shop_referrals (referrer_id, created_at desc);
create index if not exists shop_referrals_pending_idx on public.shop_referrals (status) where status = 'pending';
create unique index if not exists shop_referrals_one_per_friend on public.shop_referrals (friend_key) where status <> 'void';
create unique index if not exists shop_referrals_one_per_phone on public.shop_referrals (friend_phone) where status <> 'void' and friend_phone is not null;
drop trigger if exists shop_referrals_updated_at on public.shop_referrals;
create trigger shop_referrals_updated_at before update on public.shop_referrals for each row execute function public.shop_touch_updated_at();

-- Festival campaigns: banners, a coupon and a collection that go live and end with the campaign.
create table if not exists public.shop_campaigns (
  id             uuid primary key default gen_random_uuid(),
  name           text not null check (char_length(name) between 1 and 120),
  slug           text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{0,79}$'),
  preset         text,
  theme          text not null default 'accent' check (theme in ('dark', 'light', 'accent')),
  headline       text check (char_length(headline) <= 150),
  description    text check (char_length(description) <= 600),
  starts_at      timestamptz,
  ends_at        timestamptz,
  is_enabled     boolean not null default false,
  coupon_id      uuid references public.shop_coupons (id) on delete set null,
  collection_id  uuid references public.shop_collections (id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint shop_campaigns_dates check (starts_at is null or ends_at is null or ends_at > starts_at)
);
create index if not exists shop_campaigns_window_idx on public.shop_campaigns (starts_at, ends_at) where is_enabled;
drop trigger if exists shop_campaigns_updated_at on public.shop_campaigns;
create trigger shop_campaigns_updated_at before update on public.shop_campaigns for each row execute function public.shop_touch_updated_at();
alter table public.shop_banners add column if not exists campaign_id uuid references public.shop_campaigns (id) on delete set null;
create index if not exists shop_banners_campaign_idx on public.shop_banners (campaign_id) where campaign_id is not null;

-- "Shop the look": Instagram photos (stored in shop-media) linked to products.
create table if not exists public.shop_looks (
  id             uuid primary key default gen_random_uuid(),
  image_url      text not null check (image_url ~ '^https://'),
  image_path     text,
  caption        text check (char_length(caption) <= 300),
  instagram_url  text check (instagram_url is null or instagram_url ~ '^https://www\.instagram\.com/(p|reel|tv)/[A-Za-z0-9_-]+/$'),
  product_ids    uuid[] not null default '{}',
  sort_order     integer not null default 100,
  is_active      boolean not null default true,
  created_at     timestamptz not null default now()
);

do $$
declare t text;
begin
  foreach t in array array['shop_loyalty_ledger', 'shop_referral_codes', 'shop_referrals', 'shop_campaigns', 'shop_looks'] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- Expire points that are past their date. Points are used oldest first, so whatever has left
-- the balance (redeemed, reversed, expired) counts against the oldest lots. One customer, or
-- everyone (cron) when p_customer is null. Returns the points expired.
create or replace function public.shop_loyalty_expire(p_customer uuid default null)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  c     uuid;
  due   integer;
  total integer := 0;
begin
  for c in
    select l.customer_id from shop_loyalty_ledger l
     where (p_customer is null or l.customer_id = p_customer)
     group by l.customer_id
    having coalesce(sum(l.points) filter (where l.points > 0 and l.expires_at is not null and l.expires_at <= now()), 0)
         > coalesce(-sum(l.points) filter (where l.points < 0), 0)
  loop
    perform 1 from shop_customers where id = c for update;
    select coalesce(sum(points) filter (where points > 0 and expires_at is not null and expires_at <= now()), 0)
         - coalesce(-sum(points) filter (where points < 0), 0)
      into due from shop_loyalty_ledger where customer_id = c;
    if due > 0 then
      insert into shop_loyalty_ledger (customer_id, kind, points, note) values (c, 'expire', -due, 'Points expired');
      total := total + due;
    end if;
  end loop;
  return total;
end $$;

-- Current balance (after expiring anything that is due).
create or replace function public.shop_loyalty_balance(p_customer uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
begin
  perform shop_loyalty_expire(p_customer);
  return coalesce((select sum(points) from shop_loyalty_ledger where customer_id = p_customer), 0);
end $$;

-- Refunds and cancellations: give back points spent on the order and take back points earned
-- on it, in proportion to the share refunded (0–1). Only ever moves forward, so calling it
-- again with the same or a smaller share changes nothing.
create or replace function public.shop_loyalty_settle(p_order_id uuid, p_fraction numeric)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  o         record;
  f         numeric;
  v_restore integer;
  v_reverse integer;
  v_expiry  timestamptz;
begin
  select id, customer_id, order_number, loyalty_points_redeemed, loyalty_points_earned, loyalty_points_restored,
         loyalty_points_reversed, loyalty_settled_fraction
    into o from shop_orders where id = p_order_id for update;
  if not found then return null; end if;
  f := greatest(o.loyalty_settled_fraction, least(greatest(coalesce(p_fraction, 0), 0), 1));
  v_restore := greatest(0, round(o.loyalty_points_redeemed * f)::integer - o.loyalty_points_restored);
  v_reverse := greatest(0, round(o.loyalty_points_earned * f)::integer - o.loyalty_points_reversed);
  if o.customer_id is not null then
    if v_restore > 0 then
      -- Given-back points expire with the customer's newest earned points (never sooner than a
      -- month); when earned points don't expire, neither do these.
      select max(expires_at) into v_expiry
        from shop_loyalty_ledger where customer_id = o.customer_id and kind = 'earn' and expires_at is not null;
      if v_expiry is not null then v_expiry := greatest(v_expiry, now() + interval '30 days'); end if;
      insert into shop_loyalty_ledger (customer_id, order_id, kind, points, expires_at, note)
      values (o.customer_id, o.id, 'restore', v_restore, v_expiry, 'Points given back: ' || o.order_number);
    end if;
    if v_reverse > 0 then
      insert into shop_loyalty_ledger (customer_id, order_id, kind, points, note)
      values (o.customer_id, o.id, 'reverse', -v_reverse, 'Points taken back (refund): ' || o.order_number);
    end if;
  else
    v_restore := 0; v_reverse := 0;
  end if;
  update shop_orders
     set loyalty_settled_fraction = f,
         loyalty_points_restored = loyalty_points_restored + v_restore,
         loyalty_points_reversed = loyalty_points_reversed + v_reverse
   where id = p_order_id;
  return jsonb_build_object('restored', v_restore, 'reversed', v_reverse, 'fraction', f);
end $$;

-- Points for a delivered order (once per order; signed-in customers only). An order that was
-- already partly refunded keeps only the points for what was kept.
create or replace function public.shop_loyalty_earn(p_order_id uuid, p_points integer, p_expires_at timestamptz)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  o record;
begin
  select id, customer_id, order_number, status, loyalty_points_earned, loyalty_settled_fraction
    into o from shop_orders where id = p_order_id for update;
  if not found or o.customer_id is null or o.loyalty_points_earned > 0 or coalesce(p_points, 0) <= 0
     or o.status in ('cancelled', 'refunded') then
    return 0;
  end if;
  insert into shop_loyalty_ledger (customer_id, order_id, kind, points, expires_at, note)
  values (o.customer_id, o.id, 'earn', p_points, p_expires_at, 'Points for order ' || o.order_number);
  update shop_orders set loyalty_points_earned = p_points where id = p_order_id;
  if o.loyalty_settled_fraction > 0 then
    perform shop_loyalty_settle(p_order_id, o.loyalty_settled_fraction);
  end if;
  return p_points;
end $$;

-- Admin correction (+/- points). The balance can't go below zero.
create or replace function public.shop_loyalty_adjust(p_customer uuid, p_points integer, p_note text, p_admin_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  bal integer;
begin
  if coalesce(p_points, 0) = 0 then raise exception 'SHOP_POINTS_INVALID'; end if;
  perform 1 from shop_customers where id = p_customer for update;
  if not found then raise exception 'SHOP_POINTS_INVALID'; end if;
  bal := shop_loyalty_balance(p_customer);
  if bal + p_points < 0 then raise exception 'SHOP_POINTS_NEGATIVE:%', bal; end if;
  insert into shop_loyalty_ledger (customer_id, kind, points, note, admin_id)
  values (p_customer, 'adjust', p_points, left(coalesce(nullif(trim(p_note), ''), 'Adjusted by the team'), 300), p_admin_id);
  return bal + p_points;
end $$;

-- ── Phase 6: admin and print-farm workflow — safe to re-run ────────────────
-- Production role: sees the production queue, job sheets and filament only.
do $$ begin
  alter table public.shop_admins drop constraint if exists shop_admins_role_check;
  alter table public.shop_admins add constraint shop_admins_role_check check (role in ('owner', 'manager', 'staff', 'production'));
end $$;

-- Printers on the farm (assigned per order item on the production board).
create table if not exists public.shop_printers (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(name) between 1 and 60),
  model       text check (model is null or char_length(model) <= 80),
  is_active   boolean not null default true,
  sort_order  integer not null default 100,
  created_at  timestamptz not null default now()
);
create unique index if not exists shop_printers_name_key on public.shop_printers (lower(name));

-- Filament spools and every change to their weight.
create table if not exists public.shop_filament_spools (
  id                 uuid primary key default gen_random_uuid(),
  material           text not null check (char_length(material) between 1 and 40),
  colour             text not null check (char_length(colour) between 1 and 40),
  brand              text check (brand is null or char_length(brand) <= 60),
  weight_total_g     numeric(10, 1) not null default 1000 check (weight_total_g > 0),
  weight_left_g      numeric(10, 1) not null check (weight_left_g >= 0),
  cost               numeric(12, 2) check (cost is null or cost >= 0),
  low_threshold_g    numeric(10, 1) not null default 150 check (low_threshold_g >= 0),
  low_alert_sent_at  timestamptz,
  is_active          boolean not null default true,
  notes              text check (notes is null or char_length(notes) <= 300),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create index if not exists shop_filament_spools_mc_idx on public.shop_filament_spools (lower(material), lower(colour));
create table if not exists public.shop_filament_movements (
  id              uuid primary key default gen_random_uuid(),
  spool_id        uuid not null references public.shop_filament_spools (id) on delete cascade,
  order_id        uuid references public.shop_orders (id) on delete set null,
  order_item_id   uuid,
  delta_g         numeric(10, 1) not null,
  weight_after_g  numeric(10, 1) not null,
  reason          text not null,
  actor           text not null default 'system',
  created_at      timestamptz not null default now()
);
create index if not exists shop_filament_movements_spool_idx on public.shop_filament_movements (spool_id, created_at desc);
do $$ begin
  if not exists (select 1 from pg_trigger where tgname = 'shop_filament_spools_updated') then
    create trigger shop_filament_spools_updated before update on public.shop_filament_spools for each row execute function public.shop_touch_updated_at();
  end if;
end $$;

-- What each variant is printed in, and how many grams one unit takes.
alter table public.shop_variants add column if not exists filament_material text;
alter table public.shop_variants add column if not exists filament_colour text;
alter table public.shop_variants add column if not exists filament_grams numeric(10, 1);
do $$ begin
  alter table public.shop_variants add constraint shop_variants_filament_chk check (
    (filament_material is null or char_length(filament_material) <= 40) and (filament_colour is null or char_length(filament_colour) <= 40)
    and (filament_grams is null or (filament_grams >= 0 and filament_grams <= 100000)));
exception when duplicate_object then null; end $$;

-- Production board: stage, priority and due date per order; printer and spool per item.
alter table public.shop_orders add column if not exists production_stage text;
alter table public.shop_orders add column if not exists production_priority text not null default 'normal';
alter table public.shop_orders add column if not exists production_due_on date;
alter table public.shop_orders add column if not exists production_stage_at timestamptz;
do $$ begin
  alter table public.shop_orders add constraint shop_orders_production_chk check (
    (production_stage is null or production_stage in ('to_print', 'printing', 'finishing', 'qc', 'packed'))
    and production_priority in ('normal', 'high', 'urgent'));
exception when duplicate_object then null; end $$;
alter table public.shop_order_items add column if not exists printer_id uuid references public.shop_printers (id) on delete set null;
alter table public.shop_order_items add column if not exists spool_id uuid references public.shop_filament_spools (id) on delete set null;
alter table public.shop_order_items add column if not exists filament_deducted_g numeric(10, 1);

-- Courier labels and pickups (Shiprocket / Delhivery).
alter table public.shop_shipments add column if not exists label_path text;
alter table public.shop_shipments add column if not exists pickup_ref text;
alter table public.shop_shipments add column if not exists pickup_on date;
-- Claim while a courier booking is in flight, so a double click can't book two parcels.
alter table public.shop_orders add column if not exists shipment_booking_at timestamptz;

-- Custom wording for customer emails and WhatsApp/SMS messages (built-in text is the fallback).
create table if not exists public.shop_message_templates (
  key            text not null check (key ~ '^[a-z][a-z0-9_]{1,60}$'),
  channel        text not null check (channel in ('email', 'whatsapp', 'sms')),
  subject        text check (subject is null or char_length(subject) <= 200),
  body           text not null check (char_length(body) between 1 and 4000),
  template_name  text check (template_name is null or template_name ~ '^[A-Za-z0-9_.-]{1,100}$'),
  is_enabled     boolean not null default true,
  updated_by     text,
  updated_at     timestamptz not null default now(),
  primary key (key, channel)
);

-- First-party analytics events: no personal data (random per-tab session id, product id, a
-- cleaned search phrase). Only recorded after the visitor accepts analytics cookies.
create table if not exists public.shop_events (
  id          bigint generated always as identity primary key,
  name        text not null check (name in ('product_view', 'add_to_cart', 'checkout_start', 'order', 'search')),
  session_id  text not null check (session_id ~ '^[A-Za-z0-9_-]{8,40}$'),
  product_id  uuid,
  query       text check (query is null or char_length(query) <= 80),
  results     integer check (results is null or results >= 0),
  created_at  timestamptz not null default now()
);
create index if not exists shop_events_time_idx on public.shop_events (created_at);
create index if not exists shop_events_name_time_idx on public.shop_events (name, created_at);

do $$
declare t text;
begin
  foreach t in array array['shop_printers', 'shop_filament_spools', 'shop_filament_movements', 'shop_message_templates', 'shop_events'] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- Takes the filament for an order's items off their spools when printing starts. Once per item
-- (filament_deducted_g is set), under a lock on each spool; a spool never goes below zero.
-- Returns {"grams": total, "low": [spools that just crossed their low-stock threshold]}.
create or replace function public.shop_filament_deduct(p_order_id uuid, p_actor text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  it record;
  sp shop_filament_spools;
  grams numeric;
  total numeric := 0;
  low jsonb := '[]'::jsonb;
begin
  perform 1 from shop_orders where id = p_order_id for update;
  if not found then return jsonb_build_object('grams', 0, 'low', low); end if;
  for it in
    select i.id, i.spool_id, i.quantity, coalesce(v.filament_grams, 0) as per_unit
      from shop_order_items i left join shop_variants v on v.id = i.variant_id
     where i.order_id = p_order_id and i.spool_id is not null and i.filament_deducted_g is null
  loop
    grams := round(it.per_unit * it.quantity, 1);
    if grams <= 0 then continue; end if;
    select * into sp from shop_filament_spools where id = it.spool_id for update;
    if not found then continue; end if;
    update shop_filament_spools set weight_left_g = greatest(0, weight_left_g - grams) where id = sp.id
      returning * into sp;
    insert into shop_filament_movements (spool_id, order_id, order_item_id, delta_g, weight_after_g, reason, actor)
    values (sp.id, p_order_id, it.id, -grams, sp.weight_left_g, 'Printing started', coalesce(p_actor, 'system'));
    update shop_order_items set filament_deducted_g = grams where id = it.id;
    total := total + grams;
    if sp.weight_left_g <= sp.low_threshold_g and sp.low_alert_sent_at is null then
      update shop_filament_spools set low_alert_sent_at = now() where id = sp.id;
      low := low || jsonb_build_object('id', sp.id, 'material', sp.material, 'colour', sp.colour, 'left', sp.weight_left_g);
    end if;
  end loop;
  return jsonb_build_object('grams', total, 'low', low);
end $$;

-- Manual spool correction (+ new reel, − waste). Never below zero; clears the low alert once refilled.
create or replace function public.shop_filament_adjust(p_spool uuid, p_delta numeric, p_reason text, p_actor text)
returns numeric
language plpgsql
security definer
set search_path = public
as $$
declare
  sp shop_filament_spools;
begin
  if coalesce(p_delta, 0) = 0 then raise exception 'SHOP_FILAMENT_INVALID'; end if;
  select * into sp from shop_filament_spools where id = p_spool for update;
  if not found then raise exception 'SHOP_FILAMENT_INVALID'; end if;
  if sp.weight_left_g + p_delta < 0 then raise exception 'SHOP_FILAMENT_NEGATIVE:%', sp.weight_left_g; end if;
  update shop_filament_spools
     set weight_left_g = weight_left_g + p_delta,
         low_alert_sent_at = case when weight_left_g + p_delta > low_threshold_g then null else low_alert_sent_at end
   where id = p_spool returning * into sp;
  insert into shop_filament_movements (spool_id, delta_g, weight_after_g, reason, actor)
  values (p_spool, p_delta, sp.weight_left_g, left(coalesce(nullif(trim(p_reason), ''), 'Adjusted'), 200), coalesce(p_actor, 'system'));
  return sp.weight_left_g;
end $$;

-- Analytics for the admin page, for orders and events in [p_from, p_to).
create or replace function public.shop_analytics(p_from timestamptz, p_to timestamptz)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with ev as (
    select * from shop_events where created_at >= p_from and created_at < p_to
  ),
  placed as (
    select o.* from shop_orders o
     where o.created_at >= p_from and o.created_at < p_to
       and o.status <> 'pending_payment'
       and not (o.status = 'cancelled' and o.payment_method <> 'cod' and o.paid_at is null)
  ),
  shipped_cod as (
    select o.id, left(o.shipping_address->>'pincode', 3) as prefix, coalesce(o.shipping_address->>'state', '—') as state,
           (o.status in ('cancelled', 'refunded') or exists (select 1 from shop_shipments s where s.order_id = o.id and s.status = 'returned')) as refused
      from shop_orders o
     where o.created_at >= p_from and o.created_at < p_to and o.payment_method in ('cod', 'cod_advance')
       and exists (select 1 from shop_order_events e where e.order_id = o.id and e.status = 'shipped')
  ),
  sold as (
    select i.quantity, v.options from shop_order_items i join placed o on o.id = i.order_id left join shop_variants v on v.id = i.variant_id
  ),
  p2d as (
    select extract(epoch from (s.at - p.at)) / 3600.0 as hours
      from (select order_id, min(created_at) as at from shop_order_events where status = 'printing' group by order_id) p
      join (select order_id, min(created_at) as at from shop_order_events where status = 'shipped' group by order_id) s on s.order_id = p.order_id
     where s.at >= p_from and s.at < p_to and s.at > p.at
  )
  select jsonb_build_object(
    'funnel', jsonb_build_object(
      'product_view', (select count(distinct session_id) from ev where name = 'product_view'),
      'add_to_cart', (select count(distinct session_id) from ev where name = 'add_to_cart'),
      'checkout_start', (select count(distinct session_id) from ev where name = 'checkout_start'),
      'order', (select count(distinct session_id) from ev where name = 'order')),
    'orders', (select count(*) from placed),
    'payment_mix', coalesce((select jsonb_agg(jsonb_build_object('method', payment_method, 'orders', n) order by n desc)
                               from (select payment_method, count(*) n from placed group by 1) x), '[]'::jsonb),
    'top_searches', coalesce((select jsonb_agg(jsonb_build_object('query', query, 'count', n, 'results', r) order by n desc)
                                from (select query, count(*) n, round(avg(results)) r from ev where name = 'search' and query is not null
                                       group by query order by n desc limit 15) x), '[]'::jsonb),
    'no_results', coalesce((select jsonb_agg(jsonb_build_object('query', query, 'count', n) order by n desc)
                              from (select query, count(*) n from ev where name = 'search' and results = 0 and query is not null
                                     group by query order by n desc limit 15) x), '[]'::jsonb),
    'cod_by_prefix', coalesce((select jsonb_agg(jsonb_build_object('key', prefix, 'shipped', n, 'refused', r) order by n desc)
                                 from (select prefix, count(*) n, count(*) filter (where refused) r from shipped_cod group by prefix order by count(*) desc limit 20) x), '[]'::jsonb),
    'cod_by_state', coalesce((select jsonb_agg(jsonb_build_object('key', state, 'shipped', n, 'refused', r) order by n desc)
                                from (select state, count(*) n, count(*) filter (where refused) r from shipped_cod group by state order by count(*) desc limit 20) x), '[]'::jsonb),
    'colours', coalesce((select jsonb_agg(jsonb_build_object('value', c, 'units', n) order by n desc)
                           from (select coalesce(options->>'Color', options->>'Colour', options->>'color', options->>'colour') c, sum(quantity) n
                                   from sold group by 1 having coalesce(options->>'Color', options->>'Colour', options->>'color', options->>'colour') is not null
                                   order by 2 desc limit 10) x), '[]'::jsonb),
    'sizes', coalesce((select jsonb_agg(jsonb_build_object('value', z, 'units', n) order by n desc)
                         from (select coalesce(options->>'Size', options->>'size') z, sum(quantity) n
                                 from sold group by 1 having coalesce(options->>'Size', options->>'size') is not null
                                 order by 2 desc limit 10) x), '[]'::jsonb),
    'print_to_dispatch', jsonb_build_object('orders', (select count(*) from p2d), 'avg_hours', (select round(avg(hours)::numeric, 1) from p2d))
  );
$$;

-- Events are kept for a limited time (cron).
create or replace function public.shop_events_prune(p_days integer)
returns integer
language sql
security definer
set search_path = public
as $$
  with d as (delete from shop_events where created_at < now() - make_interval(days => greatest(p_days, 30)) returning 1)
  select count(*)::integer from d;
$$;

-- ── Phase 7: trust and support — safe to re-run ─────────────────────────────
-- Product FAQ: questions for one product, or for every product in a category (and its sub-categories).
create table if not exists public.shop_faqs (
  id           uuid primary key default gen_random_uuid(),
  product_id   uuid references public.shop_products (id) on delete cascade,
  category_id  uuid references public.shop_categories (id) on delete cascade,
  topic        text check (topic is null or topic in ('print_time', 'durability', 'outdoor', 'care', 'other')),
  question     text not null check (char_length(question) between 3 and 200),
  answer       text not null check (char_length(answer) between 1 and 2000),
  sort_order   integer not null default 100,
  is_active    boolean not null default true,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint shop_faqs_one_scope check ((product_id is null) <> (category_id is null))
);
create index if not exists shop_faqs_product_idx on public.shop_faqs (product_id, sort_order) where product_id is not null;
create index if not exists shop_faqs_category_idx on public.shop_faqs (category_id, sort_order) where category_id is not null;
do $$ begin
  if not exists (select 1 from pg_trigger where tgname = 'shop_faqs_touch') then
    create trigger shop_faqs_touch before update on public.shop_faqs for each row execute function public.shop_touch_updated_at();
  end if;
end $$;
alter table public.shop_faqs enable row level security;

-- ── Phase 8: installable app and push notifications — safe to re-run ────────
-- One row per device (push endpoint) per order it follows. The endpoint and keys come from the
-- browser's push service; no personal data. Removed when the service says it's gone (404/410).
create table if not exists public.shop_push_subscriptions (
  id            uuid primary key default gen_random_uuid(),
  endpoint      text not null check (endpoint ~ '^https://' and char_length(endpoint) <= 1000),
  p256dh        text not null check (char_length(p256dh) between 20 and 200),
  auth          text not null check (char_length(auth) between 8 and 100),
  order_id      uuid not null references public.shop_orders (id) on delete cascade,
  customer_id   uuid references public.shop_customers (id) on delete cascade,
  created_at    timestamptz not null default now(),
  last_sent_at  timestamptz,
  failures      integer not null default 0,
  unique (endpoint, order_id)
);
create index if not exists shop_push_subscriptions_order_idx on public.shop_push_subscriptions (order_id);
alter table public.shop_push_subscriptions enable row level security;

-- Google Merchant feed: barcode (GTIN-8/12/13/14) when a variant has one; most 3D prints don't.
alter table public.shop_variants add column if not exists gtin text;
do $$ begin
  alter table public.shop_variants add constraint shop_variants_gtin_chk check (gtin is null or gtin ~ '^(\d{8}|\d{12,14})$');
exception when duplicate_object then null; end $$;

-- ── Guest orders — safe to re-run ───────────────────────────────────────────
-- Orders placed without an account keep customer_id null. When a customer has a VERIFIED email,
-- their earlier guest orders with that email are added to the account (on sign-in and on email
-- verification). Admin → Customers → Guest buyers lists buyers who still have no linked account.
create index if not exists shop_orders_guest_email_idx on public.shop_orders (lower(email)) where customer_id is null;

-- Saves a delivery address (as stored on an order: fullName, phone, line1, line2, landmark, city,
-- state, pincode) to the customer's address book, unless the same address (line 1, line 2, PIN) is
-- already there or the book is full (20, as in the address book). The first address becomes the
-- default for delivery and billing. Returns whether it was added.
create or replace function public.shop_remember_address(p_customer_id uuid, p_address jsonb)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text := btrim(coalesce(p_address->>'fullName', ''));
  v_phone text := btrim(coalesce(p_address->>'phone', ''));
  v_line1 text := btrim(coalesce(p_address->>'line1', ''));
  v_line2 text := nullif(btrim(coalesce(p_address->>'line2', '')), '');
  v_city text := btrim(coalesce(p_address->>'city', ''));
  v_state text := btrim(coalesce(p_address->>'state', ''));
  v_pin text := btrim(coalesce(p_address->>'pincode', ''));
  v_first boolean;
begin
  if p_customer_id is null or p_address is null or jsonb_typeof(p_address) <> 'object' then return false; end if;
  if v_name = '' or v_phone = '' or v_line1 = '' or v_city = '' or v_state = '' or v_pin !~ '^[1-9][0-9]{5}$' then return false; end if;
  -- One customer at a time, so two orders can't both add the "first" (default) address.
  perform pg_advisory_xact_lock(hashtext('shop_addresses:' || p_customer_id::text));
  if not exists (select 1 from shop_customers where id = p_customer_id and status = 'active') then return false; end if;
  if exists (
    select 1 from shop_addresses a
     where a.customer_id = p_customer_id and a.pincode = v_pin
       and lower(btrim(a.line1)) = lower(v_line1) and lower(coalesce(btrim(a.line2), '')) = lower(coalesce(v_line2, ''))
  ) then return false; end if;
  if (select count(*) from shop_addresses where customer_id = p_customer_id) >= 20 then return false; end if;
  v_first := not exists (select 1 from shop_addresses where customer_id = p_customer_id);
  insert into shop_addresses (customer_id, full_name, phone, line1, line2, landmark, city, state, pincode, country, is_default_shipping, is_default_billing)
  values (p_customer_id, left(v_name, 120), left(v_phone, 20), left(v_line1, 200), left(v_line2, 200),
          left(nullif(btrim(coalesce(p_address->>'landmark', '')), ''), 120), left(v_city, 80), left(v_state, 80), v_pin, 'IN', v_first, v_first);
  return true;
end;
$$;

create or replace function public.shop_link_guest_orders(p_customer_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email text;
  v_count integer;
  v_addrs jsonb[];
  v_addr jsonb;
begin
  select lower(email) into v_email
    from shop_customers
   where id = p_customer_id and status = 'active' and email_verified_at is not null;
  if v_email is null then return 0; end if;
  with linked as (
    update shop_orders set customer_id = p_customer_id
     where customer_id is null and lower(email) = v_email
    returning shipping_address, created_at
  )
  select count(*), array_agg(shipping_address order by created_at desc) into v_count, v_addrs from linked;
  -- Their delivery addresses go to the address book, newest first (so the newest becomes the default).
  if v_count > 0 then
    foreach v_addr in array v_addrs loop
      perform shop_remember_address(p_customer_id, v_addr);
    end loop;
  end if;
  return v_count;
end;
$$;

-- Backfill: customers with an empty address book get the delivery address of their latest order
-- (orders linked or placed before addresses were remembered). Only empty books are touched, so
-- re-running this file changes nothing for anyone who already has an address.
do $$
declare r record;
begin
  for r in
    select distinct on (o.customer_id) o.customer_id, o.shipping_address
      from public.shop_orders o
      join public.shop_customers c on c.id = o.customer_id and c.status = 'active'
     where not exists (select 1 from public.shop_addresses a where a.customer_id = o.customer_id)
     order by o.customer_id, o.created_at desc
  loop
    perform public.shop_remember_address(r.customer_id, r.shipping_address);
  end loop;
end $$;

-- One row per guest email: latest name/phone, order count, value of orders not cancelled,
-- refunded or awaiting payment, last order date, whether an account with that email exists,
-- and total_count (rows matching the search, for paging).
create or replace function public.shop_guest_buyers(p_search text, p_limit integer, p_offset integer)
returns table (email text, full_name text, phone text, orders bigint, spent numeric, last_order_at timestamptz, has_account boolean, total_count bigint)
language sql
stable
security definer
set search_path = public
as $$
  with g as (
    select lower(o.email) as email,
           (array_agg(o.customer_name order by o.created_at desc))[1] as full_name,
           (array_agg(o.phone order by o.created_at desc))[1] as phone,
           count(*) as orders,
           coalesce(sum(o.grand_total) filter (where o.status not in ('cancelled', 'refunded', 'pending_payment')), 0) as spent,
           max(o.created_at) as last_order_at
      from shop_orders o
     where o.customer_id is null
     group by lower(o.email)
  ), f as (
    select g.* from g
     where coalesce(btrim(p_search), '') = ''
        or strpos(g.email, lower(btrim(p_search))) > 0
        or strpos(lower(g.full_name), lower(btrim(p_search))) > 0
        or strpos(g.phone, btrim(p_search)) > 0
  )
  select f.email, f.full_name, f.phone, f.orders, f.spent, f.last_order_at,
         exists (select 1 from shop_customers c where lower(c.email) = f.email and c.status <> 'deleted') as has_account,
         count(*) over () as total_count
    from f
   order by f.last_order_at desc
   limit least(greatest(coalesce(p_limit, 50), 1), 200)
  offset greatest(coalesce(p_offset, 0), 0);
$$;

-- ── Social sign-in (Google, Facebook, Microsoft) — safe to re-run ─────────
-- One row per provider account linked to a customer. `subject` is the provider's stable user id.
-- Written only by the server (service role); no personal data beyond the email the provider gave.
create table if not exists public.shop_customer_identities (
  id             uuid primary key default gen_random_uuid(),
  customer_id    uuid not null references public.shop_customers (id) on delete cascade,
  provider       text not null check (provider in ('google', 'facebook', 'microsoft')),
  subject        text not null check (char_length(subject) between 1 and 255),
  email          text,
  created_at     timestamptz not null default now(),
  last_login_at  timestamptz,
  unique (provider, subject)
);
create index if not exists shop_customer_identities_customer_idx on public.shop_customer_identities (customer_id);
alter table public.shop_customer_identities enable row level security;

-- ── Lock down shop functions (keep this block LAST) ─────────────────────────
-- Every shop_* function is server-only: the Next.js server calls them with the
-- service-role key. Revoke EXECUTE from PUBLIC, anon and authenticated for every
-- signature (so overloads are covered) and grant it to service_role. Idempotent:
-- re-running this file also repairs databases created by older versions of it.
do $$
declare
  fn regprocedure;
begin
  for fn in
    select p.oid::regprocedure
      from pg_proc p
     where p.pronamespace = 'public'::regnamespace
       and p.proname like 'shop\_%'
       and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e') -- skip extension-owned
  loop
    execute format('revoke execute on function %s from public', fn);
    if exists (select 1 from pg_roles where rolname = 'anon') then
      execute format('revoke execute on function %s from anon', fn);
    end if;
    if exists (select 1 from pg_roles where rolname = 'authenticated') then
      execute format('revoke execute on function %s from authenticated', fn);
    end if;
    if exists (select 1 from pg_roles where rolname = 'service_role') then
      execute format('grant execute on function %s to service_role', fn);
    end if;
  end loop;
end $$;
