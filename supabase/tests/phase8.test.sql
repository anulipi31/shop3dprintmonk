-- TEST ONLY (run by scripts/test-sql.sh): Phase 8 — push subscriptions (RLS, https endpoints,
-- one row per device per order, removed with the order) and the variant GTIN check.
\set ON_ERROR_STOP on

do $$
declare n integer;
begin
  if not (select relrowsecurity from pg_class where oid = 'public.shop_push_subscriptions'::regclass) then raise exception 'FAIL: RLS is off on shop_push_subscriptions'; end if;
  select count(*) into n from pg_policies where schemaname = 'public' and tablename = 'shop_push_subscriptions';
  if n > 0 then raise exception 'FAIL: shop_push_subscriptions must have no policies (found %)', n; end if;
  raise notice 'PASS phase 8: RLS on push subscriptions, no public policies';
end $$;

set role service_role;
do $$
declare
  tag text := substr(gen_random_uuid()::text, 1, 8);
  p uuid; v uuid; o uuid; ok boolean; r jsonb; items jsonb;
  ep text := 'https://fcm.googleapis.com/fcm/send/' || tag;
begin
  insert into public.shop_products (slug, name, status) values ('p8-' || tag, 'P8 Clip', 'active') returning id into p;
  insert into public.shop_variants (product_id, sku, price, stock, gtin) values (p, 'P8-' || tag, 99, 10, '4006381333931') returning id into v;
  begin
    update public.shop_variants set gtin = '12345' where id = v;
    ok := false;
  exception when check_violation then ok := true; end;
  if not ok then raise exception 'FAIL: malformed GTIN accepted'; end if;
  items := jsonb_build_array(jsonb_build_object('product_id', p, 'variant_id', v, 'product_name', 'P8 Clip', 'quantity', 1, 'unit_price', 99, 'line_subtotal', 99, 'discount', 0, 'tax_rate', 0, 'tax_amount', 0, 'line_total', 99));
  r := public.shop_place_order(jsonb_build_object('order_number', 'SO-P8A-' || tag, 'access_key', 'k', 'owner_key', 'g:' || tag, 'email', 'p8-' || tag || '@example.com', 'phone', '9876500008', 'customer_name', 'P8',
    'status', 'processing', 'payment_status', 'cod_pending', 'payment_method', 'cod', 'shipping_address', '{}'::jsonb, 'billing_address', '{}'::jsonb,
    'shipping_method', 'standard', 'subtotal', 99, 'discount_total', 0, 'shipping_total', 0, 'cod_fee', 0, 'tax_total', 0, 'grand_total', 99), items);
  o := (r->>'id')::uuid;
  insert into public.shop_push_subscriptions (endpoint, p256dh, auth, order_id) values (ep, repeat('B', 87), repeat('A', 22), o);
  begin
    insert into public.shop_push_subscriptions (endpoint, p256dh, auth, order_id) values (ep, repeat('B', 87), repeat('A', 22), o);
    ok := false;
  exception when unique_violation then ok := true; end;
  if not ok then raise exception 'FAIL: same device subscribed twice to one order'; end if;
  begin
    insert into public.shop_push_subscriptions (endpoint, p256dh, auth, order_id) values ('http://insecure.example/x', repeat('B', 87), repeat('A', 22), o);
    ok := false;
  exception when check_violation then ok := true; end;
  if not ok then raise exception 'FAIL: non-https push endpoint accepted'; end if;
  delete from public.shop_orders where id = o;
  if exists (select 1 from public.shop_push_subscriptions where order_id = o) then raise exception 'FAIL: subscriptions not removed with the order'; end if;
  raise notice 'PASS push subscriptions: https only, once per device per order, removed with the order; GTIN checked';
end $$;
reset role;
