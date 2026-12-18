-- TEST ONLY (run by scripts/test-sql.sh): Phase 6 print-farm workflow — production role, RLS and
-- grants on the new tables, filament deduction (once per item, under a lock, never below zero,
-- one low-stock alert), manual spool adjustments, production fields, analytics and event pruning.
\set ON_ERROR_STOP on

do $$
declare t text; n integer; f text;
begin
  foreach t in array array['shop_printers', 'shop_filament_spools', 'shop_filament_movements', 'shop_message_templates', 'shop_events'] loop
    if not (select relrowsecurity from pg_class where oid = ('public.' || t)::regclass) then raise exception 'FAIL: RLS is off on %', t; end if;
  end loop;
  select count(*) into n from pg_policies where schemaname = 'public' and tablename in ('shop_printers', 'shop_filament_spools', 'shop_filament_movements', 'shop_message_templates', 'shop_events');
  if n > 0 then raise exception 'FAIL: Phase 6 tables must have no policies (found %)', n; end if;
  foreach f in array array['public.shop_filament_deduct(uuid, text)', 'public.shop_filament_adjust(uuid, numeric, text, text)',
                           'public.shop_analytics(timestamp with time zone, timestamp with time zone)', 'public.shop_events_prune(integer)'] loop
    foreach t in array array['anon', 'authenticated', 'public'] loop
      if has_function_privilege(t, f, 'execute') then raise exception 'FAIL: % can run %', t, f; end if;
    end loop;
    if not has_function_privilege('service_role', f, 'execute') then raise exception 'FAIL: service_role cannot run %', f; end if;
  end loop;
  raise notice 'PASS phase 6: RLS on new tables, no public policies, print-farm functions are server-only';
end $$;

set role service_role;

do $$
declare
  tag text := substr(gen_random_uuid()::text, 1, 8);
  ok boolean;
begin
  insert into public.shop_admins (email, full_name, password_hash, role) values ('prod-' || tag || '@example.com', 'Print Farm', 'x', 'production');
  begin
    insert into public.shop_admins (email, full_name, password_hash, role) values ('bad-' || tag || '@example.com', 'Bad', 'x', 'superuser');
    ok := false;
  exception when check_violation then ok := true; end;
  if not ok then raise exception 'FAIL: unknown admin role accepted'; end if;
  begin
    update public.shop_orders set production_stage = 'nowhere' where id = (select id from public.shop_orders limit 1);
    ok := not found;
  exception when check_violation then ok := true; end;
  if not ok then raise exception 'FAIL: unknown production stage accepted'; end if;
  begin
    insert into public.shop_events (name, session_id) values ('page_view', 'abcdefgh123');
    ok := false;
  exception when check_violation then ok := true; end;
  if not ok then raise exception 'FAIL: unknown event name accepted'; end if;
  begin
    insert into public.shop_message_templates (key, channel, body) values ('order_shipped', 'fax', 'x');
    ok := false;
  exception when check_violation then ok := true; end;
  if not ok then raise exception 'FAIL: unknown template channel accepted'; end if;
  raise notice 'PASS production role, stages, event names and template channels are checked';
end $$;

do $$
declare
  tag text := substr(gen_random_uuid()::text, 1, 8);
  p uuid; v uuid; s uuid; o uuid; r jsonb; left_g numeric; n integer; ok boolean;
  items jsonb; ord jsonb;
begin
  insert into public.shop_products (slug, name, status) values ('p6-' || tag, 'P6 Planter', 'active') returning id into p;
  insert into public.shop_variants (product_id, sku, price, stock, filament_material, filament_colour, filament_grams)
    values (p, 'P6-' || tag, 300, 50, 'PLA', 'Black', 80) returning id into v;
  insert into public.shop_filament_spools (material, colour, weight_total_g, weight_left_g, low_threshold_g) values ('PLA', 'Black', 1000, 300, 150) returning id into s;
  items := jsonb_build_array(jsonb_build_object('product_id', p, 'variant_id', v, 'product_name', 'P6 Planter', 'quantity', 2, 'unit_price', 300, 'line_subtotal', 600, 'discount', 0, 'tax_rate', 0, 'tax_amount', 0, 'line_total', 600));
  ord := jsonb_build_object('order_number', 'SO-P6A-' || tag, 'access_key', 'k', 'owner_key', 'g:' || tag, 'email', 'p6-' || tag || '@example.com', 'phone', '9876500006', 'customer_name', 'P6 Buyer',
    'status', 'processing', 'payment_status', 'cod_pending', 'payment_method', 'cod', 'shipping_address', '{"city":"Delhi","state":"Delhi","pincode":"110030"}'::jsonb, 'billing_address', '{}'::jsonb,
    'shipping_method', 'standard', 'subtotal', 600, 'discount_total', 0, 'shipping_total', 0, 'cod_fee', 0, 'tax_total', 0, 'grand_total', 600);
  r := public.shop_place_order(ord, items);
  o := (r->>'id')::uuid;
  update public.shop_order_items set spool_id = s where order_id = o;

  -- 2 × 80 g = 160 g: 300 → 140 g, below the 150 g threshold → one alert.
  r := public.shop_filament_deduct(o, 'test');
  select weight_left_g into left_g from public.shop_filament_spools where id = s;
  if (r->>'grams')::numeric <> 160 or left_g <> 140 then raise exception 'FAIL: deduct gave % g, spool left %', r->>'grams', left_g; end if;
  if jsonb_array_length(r->'low') <> 1 then raise exception 'FAIL: expected one low-stock alert, got %', r->'low'; end if;
  if not exists (select 1 from public.shop_order_items where order_id = o and filament_deducted_g = 160) then raise exception 'FAIL: item not marked as deducted'; end if;
  -- Once per item.
  r := public.shop_filament_deduct(o, 'test');
  select weight_left_g into left_g from public.shop_filament_spools where id = s;
  if (r->>'grams')::numeric <> 0 or left_g <> 140 then raise exception 'FAIL: filament taken twice'; end if;
  select count(*) into n from public.shop_filament_movements where spool_id = s and order_id = o;
  if n <> 1 then raise exception 'FAIL: expected one movement, got %', n; end if;
  raise notice 'PASS filament: taken once per item under a lock, logged, one low-stock alert';

  -- Never below zero: a second order needing 160 g from 140 g leaves 0.
  r := public.shop_place_order(ord || jsonb_build_object('order_number', 'SO-P6B-' || tag), items);
  update public.shop_order_items set spool_id = s where order_id = (r->>'id')::uuid;
  r := public.shop_filament_deduct((r->>'id')::uuid, 'test');
  select weight_left_g into left_g from public.shop_filament_spools where id = s;
  if left_g <> 0 then raise exception 'FAIL: spool went to %', left_g; end if;
  if jsonb_array_length(r->'low') <> 0 then raise exception 'FAIL: low alert sent twice'; end if;

  -- Manual adjustments: never negative; refilling clears the alert.
  begin
    perform public.shop_filament_adjust(s, -10, 'waste', 'test');
    ok := false;
  exception when others then ok := sqlerrm like 'SHOP_FILAMENT_NEGATIVE%'; end;
  if not ok then raise exception 'FAIL: spool adjusted below zero'; end if;
  if public.shop_filament_adjust(s, 1000, 'New reel', 'test') <> 1000 then raise exception 'FAIL: refill'; end if;
  if exists (select 1 from public.shop_filament_spools where id = s and low_alert_sent_at is not null) then raise exception 'FAIL: low alert not cleared after refill'; end if;
  raise notice 'PASS filament: never below zero, adjustments logged, alert cleared after refill';

  -- Analytics: events and orders.
  insert into public.shop_events (name, session_id, product_id) values ('product_view', 's1' || tag, p), ('product_view', 's2' || tag, p), ('add_to_cart', 's1' || tag, null);
  insert into public.shop_events (name, session_id, query, results) values ('search', 's1' || tag, 'zz-' || tag, 0);
  r := public.shop_analytics(now() - interval '1 hour', now() + interval '1 hour');
  if (r->'funnel'->>'product_view')::int < 2 or (r->'funnel'->>'add_to_cart')::int < 1 then raise exception 'FAIL: funnel %', r->'funnel'; end if;
  if not (r->'no_results') @> jsonb_build_array(jsonb_build_object('query', 'zz-' || tag)) then raise exception 'FAIL: no-result search missing %', r->'no_results'; end if;
  if (r->>'orders')::int < 2 then raise exception 'FAIL: orders %', r->>'orders'; end if;
  update public.shop_events set created_at = now() - interval '500 days' where session_id = 's2' || tag;
  if public.shop_events_prune(395) < 1 then raise exception 'FAIL: old events not pruned'; end if;
  if exists (select 1 from public.shop_events where session_id = 's2' || tag) then raise exception 'FAIL: old event still there'; end if;
  raise notice 'PASS analytics: funnel, searches without results, orders; old events pruned';
end $$;

reset role;
