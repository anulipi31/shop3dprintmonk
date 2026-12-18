-- TEST ONLY (run by scripts/test-sql.sh): Phase 1 product presentation & discovery tables
-- and shop_also_bought, executed as the server role.
\set ON_ERROR_STOP on

-- Every shop table has row-level security on, and the Phase 1 tables have no policies (server-only).
do $$
declare t text; n integer;
begin
  for t in select c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname like 'shop\_%' and not c.relrowsecurity loop
    raise exception 'FAIL: RLS is off on %', t;
  end loop;
  select count(*) into n from pg_policies where schemaname = 'public' and tablename in ('shop_product_media', 'shop_bundles', 'shop_bundle_items');
  if n > 0 then raise exception 'FAIL: Phase 1 tables must have no policies (found %)', n; end if;
  raise notice 'PASS discovery: RLS on every shop_* table, no public policies on media/bundles';
end $$;

set role service_role;

do $$
declare
  pa uuid; pb uuid; pc uuid; va uuid; vb uuid; vc uuid; o1 uuid; o2 uuid; o3 uuid; bid uuid; ok boolean; ids uuid[];
  tag text := substr(gen_random_uuid()::text, 1, 8);
begin
  insert into public.shop_products (slug, name, status) values ('t-a-' || tag, 'Test A', 'active') returning id into pa;
  insert into public.shop_products (slug, name, status) values ('t-b-' || tag, 'Test B', 'active') returning id into pb;
  insert into public.shop_products (slug, name, status) values ('t-c-' || tag, 'Test C', 'active') returning id into pc;
  insert into public.shop_variants (product_id, sku, price, stock) values (pa, 'TA-' || tag, 100, 5) returning id into va;
  insert into public.shop_variants (product_id, sku, price, stock) values (pb, 'TB-' || tag, 200, 5) returning id into vb;
  insert into public.shop_variants (product_id, sku, price, stock) values (pc, 'TC-' || tag, 300, 5) returning id into vc;

  -- A + B bought together twice (delivered / confirmed); A + C only in an unpaid order.
  insert into public.shop_orders (order_number, access_key, email, phone, customer_name, status, payment_status, payment_method, shipping_address, billing_address, shipping_method, subtotal, grand_total)
  values ('SO-T1-' || tag, 'k', 't@example.com', '9999999999', 'T', 'delivered', 'paid', 'razorpay', '{}', '{}', 'standard', 300, 300) returning id into o1;
  insert into public.shop_orders (order_number, access_key, email, phone, customer_name, status, payment_status, payment_method, shipping_address, billing_address, shipping_method, subtotal, grand_total)
  values ('SO-T2-' || tag, 'k', 't@example.com', '9999999999', 'T', 'payment_confirmed', 'paid', 'razorpay', '{}', '{}', 'standard', 300, 300) returning id into o2;
  insert into public.shop_orders (order_number, access_key, email, phone, customer_name, status, payment_status, payment_method, shipping_address, billing_address, shipping_method, subtotal, grand_total)
  values ('SO-T3-' || tag, 'k', 't@example.com', '9999999999', 'T', 'pending_payment', 'pending', 'razorpay', '{}', '{}', 'standard', 400, 400) returning id into o3;
  insert into public.shop_order_items (order_id, product_id, variant_id, product_name, quantity, unit_price, line_subtotal, line_total) values
    (o1, pa, va, 'A', 1, 100, 100, 100), (o1, pb, vb, 'B', 1, 200, 200, 200),
    (o2, pa, va, 'A', 1, 100, 100, 100), (o2, pb, vb, 'B', 1, 200, 200, 200),
    (o3, pa, va, 'A', 1, 100, 100, 100), (o3, pc, vc, 'C', 1, 300, 300, 300);

  select array_agg(product_id order by together desc) into ids from public.shop_also_bought(pa, 8);
  if ids is distinct from array[pb] then raise exception 'FAIL also bought: expected only B, got %', ids; end if;
  if (select together from public.shop_also_bought(pa) where product_id = pb) <> 2 then raise exception 'FAIL also bought count'; end if;
  update public.shop_products set status = 'draft' where id = pb;
  if exists (select 1 from public.shop_also_bought(pa)) then raise exception 'FAIL: hidden product suggested'; end if;
  update public.shop_products set status = 'active' where id = pb;
  if (select count(*) from public.shop_also_bought(pa, 0)) <> 1 or (select count(*) from public.shop_also_bought(pa, 1000)) <> 1 then raise exception 'FAIL: limit clamping'; end if;
  raise notice 'PASS discovery: shop_also_bought counts paid orders only and skips hidden products';

  -- Bundles: % capped at 90, quantity 1–10, an item only once per bundle, items removed with the bundle.
  begin
    insert into public.shop_bundles (name, discount_type, discount_value) values ('Too much', 'percent', 95); ok := false;
  exception when check_violation then ok := true; end;
  if not ok then raise exception 'FAIL: 95%% bundle accepted'; end if;
  insert into public.shop_bundles (name, discount_type, discount_value) values ('Desk set', 'fixed', 50) returning id into bid;
  insert into public.shop_bundle_items (bundle_id, variant_id, quantity) values (bid, va, 1), (bid, vb, 2);
  begin
    insert into public.shop_bundle_items (bundle_id, variant_id, quantity) values (bid, vc, 0); ok := false;
  exception when check_violation then ok := true; end;
  if not ok then raise exception 'FAIL: zero-quantity bundle item accepted'; end if;
  begin
    insert into public.shop_bundle_items (bundle_id, variant_id, quantity) values (bid, va, 1); ok := false;
  exception when unique_violation then ok := true; end;
  if not ok then raise exception 'FAIL: duplicate bundle item accepted'; end if;
  delete from public.shop_bundles where id = bid;
  if exists (select 1 from public.shop_bundle_items where bundle_id = bid) then raise exception 'FAIL: bundle items not removed'; end if;
  raise notice 'PASS discovery: bundle constraints';

  -- Media rows only accept video/timelapse and go away with the product; variant sizes are stored.
  begin
    insert into public.shop_product_media (product_id, kind, url) values (pa, 'gif', 'x'); ok := false;
  exception when check_violation then ok := true; end;
  if not ok then raise exception 'FAIL: unknown media kind accepted'; end if;
  insert into public.shop_product_media (product_id, kind, url) values (pc, 'timelapse', 'https://example.com/v.mp4');
  update public.shop_variants set length_mm = 120, width_mm = 80, height_mm = 15.5 where id = va;
  update public.shop_products set option_swatches = '{"Red":{"hex":"#ff0000"}}', gift_recipients = '{Her}', gift_occasions = '{Birthday}' where id = pa;

  delete from public.shop_order_items where order_id in (o1, o2, o3);
  delete from public.shop_orders where id in (o1, o2, o3);
  delete from public.shop_products where id in (pa, pb, pc);
  if exists (select 1 from public.shop_product_media where product_id = pc) then raise exception 'FAIL: media not removed with product'; end if;
  raise notice 'PASS discovery: media kinds, variant sizes, swatches and gift tags';
end $$;
