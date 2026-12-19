-- TEST ONLY (run by scripts/test-sql.sh): guest orders — linked to an account only after the
-- email is verified (and never to suspended accounts or other emails), and the guest buyers list.
\set ON_ERROR_STOP on

set role service_role;
do $$
declare
  tag text := substr(gen_random_uuid()::text, 1, 8);
  em text := 'guest-' || tag || '@example.com';
  other text := 'other-' || tag || '@example.com';
  p uuid; v uuid; c uuid; c2 uuid; n integer; r record; items jsonb;
begin
  insert into public.shop_products (slug, name, status) values ('go-' || tag, 'Guest Clip', 'active') returning id into p;
  insert into public.shop_variants (product_id, sku, price, stock) values (p, 'GO-' || tag, 100, 50) returning id into v;
  items := jsonb_build_array(jsonb_build_object('product_id', p, 'variant_id', v, 'product_name', 'Guest Clip', 'quantity', 1, 'unit_price', 100, 'line_subtotal', 100, 'discount', 0, 'tax_rate', 0, 'tax_amount', 0, 'line_total', 100));
  -- Two guest orders with the same email (one in a different letter case, one cancelled), one with another email.
  perform public.shop_place_order(jsonb_build_object('order_number', 'SO-GOA-' || tag, 'access_key', 'k', 'owner_key', 'g:a' || tag, 'email', em, 'phone', '9876500001', 'customer_name', 'Old Name',
    'status', 'processing', 'payment_status', 'cod_pending', 'payment_method', 'cod', 'shipping_address', '{}'::jsonb, 'billing_address', '{}'::jsonb,
    'shipping_method', 'standard', 'subtotal', 100, 'discount_total', 0, 'shipping_total', 0, 'cod_fee', 0, 'tax_total', 0, 'grand_total', 100), items);
  perform public.shop_place_order(jsonb_build_object('order_number', 'SO-GOB-' || tag, 'access_key', 'k', 'owner_key', 'g:b' || tag, 'email', upper(em), 'phone', '9876500002', 'customer_name', 'New Name',
    'status', 'processing', 'payment_status', 'cod_pending', 'payment_method', 'cod', 'shipping_address', '{}'::jsonb, 'billing_address', '{}'::jsonb,
    'shipping_method', 'standard', 'subtotal', 100, 'discount_total', 0, 'shipping_total', 0, 'cod_fee', 0, 'tax_total', 0, 'grand_total', 100), items);
  perform public.shop_place_order(jsonb_build_object('order_number', 'SO-GOC-' || tag, 'access_key', 'k', 'owner_key', 'g:c' || tag, 'email', em, 'phone', '9876500002', 'customer_name', 'New Name',
    'status', 'cancelled', 'payment_status', 'cod_pending', 'payment_method', 'cod', 'shipping_address', '{}'::jsonb, 'billing_address', '{}'::jsonb,
    'shipping_method', 'standard', 'subtotal', 100, 'discount_total', 0, 'shipping_total', 0, 'cod_fee', 0, 'tax_total', 0, 'grand_total', 100), items);
  perform public.shop_place_order(jsonb_build_object('order_number', 'SO-GOD-' || tag, 'access_key', 'k', 'owner_key', 'g:d' || tag, 'email', other, 'phone', '9876500003', 'customer_name', 'Other',
    'status', 'processing', 'payment_status', 'cod_pending', 'payment_method', 'cod', 'shipping_address', '{}'::jsonb, 'billing_address', '{}'::jsonb,
    'shipping_method', 'standard', 'subtotal', 100, 'discount_total', 0, 'shipping_total', 0, 'cod_fee', 0, 'tax_total', 0, 'grand_total', 100), items);

  -- All orders in this transaction share one timestamp: make the first one older.
  update public.shop_orders set created_at = now() - interval '2 days' where order_number = 'SO-GOA-' || tag;

  -- Guest buyers list: one row per email (case-insensitive), latest name, spent excludes cancelled.
  select * into r from public.shop_guest_buyers(em, 50, 0);
  if r.email is distinct from em or r.orders <> 3 or r.spent <> 200 or r.full_name <> 'New Name' or r.has_account or r.total_count <> 1 then
    raise exception 'FAIL: guest buyers row wrong: %', row_to_json(r);
  end if;
  select count(*) into n from public.shop_guest_buyers('9876500003', 50, 0);
  if n <> 1 then raise exception 'FAIL: phone search found % rows', n; end if;
  select count(*) into n from public.shop_guest_buyers('%', 50, 0);
  if n <> 0 then raise exception 'FAIL: %% treated as a wildcard'; end if;

  -- Unverified account: nothing is linked.
  insert into public.shop_customers (email, password_hash, full_name) values (em, 'x', 'Guest') returning id into c;
  if public.shop_link_guest_orders(c) <> 0 then raise exception 'FAIL: linked orders before the email was verified'; end if;
  if not (select has_account from public.shop_guest_buyers(em, 50, 0)) then raise exception 'FAIL: has_account not set'; end if;

  -- Suspended account: nothing is linked.
  update public.shop_customers set email_verified_at = now(), status = 'suspended' where id = c;
  if public.shop_link_guest_orders(c) <> 0 then raise exception 'FAIL: linked orders to a suspended account'; end if;

  -- Verified and active: the 3 orders with this email are linked, the other email's order is not.
  update public.shop_customers set status = 'active' where id = c;
  n := public.shop_link_guest_orders(c);
  if n <> 3 then raise exception 'FAIL: expected 3 linked orders, got %', n; end if;
  if exists (select 1 from public.shop_orders where order_number = 'SO-GOD-' || tag and customer_id is not null) then raise exception 'FAIL: another email''s order was linked'; end if;
  if public.shop_link_guest_orders(c) <> 0 then raise exception 'FAIL: linking is not idempotent'; end if;
  if exists (select 1 from public.shop_guest_buyers(em, 50, 0)) then raise exception 'FAIL: linked buyer still listed as a guest'; end if;

  -- Orders already on another account are never moved.
  insert into public.shop_customers (email, password_hash, full_name, email_verified_at) values (other, 'x', 'Other', now()) returning id into c2;
  update public.shop_orders set customer_id = c where order_number = 'SO-GOD-' || tag;
  if public.shop_link_guest_orders(c2) <> 0 then raise exception 'FAIL: moved an order from another account'; end if;
  raise notice 'PASS guest orders: linked only after verification, same email only, idempotent; guest buyers list';
end $$;
reset role;
