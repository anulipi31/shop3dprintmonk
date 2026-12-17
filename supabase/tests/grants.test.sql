-- ─────────────────────────────────────────────────────────────────────────────
-- TEST ONLY (run by scripts/test-sql.sh). Asserts that, after
--   supabase-bootstrap.sql → schema.sql → seed.sql → shop-schema.sql → shop-seed.sql
-- the API roles cannot execute any shop_* function while the server
-- (service_role) can still run the full shop flow. Raises an exception on failure.
-- ─────────────────────────────────────────────────────────────────────────────
\set ON_ERROR_STOP on

-- 1. The owner's verification query (docs/SHOP.md §3.1) must return zero rows.
do $$
declare n int;
begin
  select count(*) into n
    from pg_proc p
    join information_schema.routine_privileges rp
      on rp.routine_schema = 'public' and rp.routine_name = p.proname
   where p.pronamespace = 'public'::regnamespace
     and p.proname like 'shop_%'
     and rp.privilege_type = 'EXECUTE'
     and rp.grantee in ('PUBLIC', 'anon', 'authenticated');
  if n <> 0 then raise exception 'FAIL: % EXECUTE grant(s) on shop_* functions for PUBLIC/anon/authenticated', n; end if;
  raise notice 'PASS verification query returns 0 rows';
end $$;

-- 2. Every shop_* function (every overload) is denied to anon/authenticated and allowed for service_role.
do $$
declare f record; role text;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p
            where p.pronamespace = 'public'::regnamespace and p.proname like 'shop\_%'
  loop
    foreach role in array array['anon', 'authenticated'] loop
      if has_function_privilege(role, f.sig, 'EXECUTE') then
        raise exception 'FAIL: % can execute %', role, f.sig;
      end if;
    end loop;
    if not has_function_privilege('service_role', f.sig, 'EXECUTE') then
      raise exception 'FAIL: service_role cannot execute %', f.sig;
    end if;
  end loop;
  -- main-site trigger functions are server-only too
  for f in select p.oid::regprocedure as sig from pg_proc p
            where p.pronamespace = 'public'::regnamespace and p.proname in ('touch_updated_at', 'log_enquiry_status')
  loop
    if has_function_privilege('anon', f.sig, 'EXECUTE') or has_function_privilege('authenticated', f.sig, 'EXECUTE') then
      raise exception 'FAIL: API role can execute %', f.sig;
    end if;
  end loop;
  raise notice 'PASS anon/authenticated denied on every shop_* function; service_role allowed';
end $$;

-- 3. Real calls as the API roles fail with permission denied (what PostgREST /rest/v1/rpc would hit).
set role anon;
do $$ begin
  perform public.shop_dashboard(now() - interval '30 days', now());
  raise exception 'FAIL: anon executed shop_dashboard';
exception when insufficient_privilege then raise notice 'PASS anon → shop_dashboard: permission denied (42501)';
end $$;
do $$ begin
  perform public.shop_mark_order_paid(gen_random_uuid(), 'x', 'y', 1, 'upi', '{}'::jsonb);
  raise exception 'FAIL: anon executed shop_mark_order_paid';
exception when insufficient_privilege then raise notice 'PASS anon → shop_mark_order_paid: permission denied';
end $$;
reset role;
set role authenticated;
do $$ begin
  perform public.shop_adjust_stock(gen_random_uuid(), 5, 'restock', 'x', null);
  raise exception 'FAIL: authenticated executed shop_adjust_stock';
exception when insufficient_privilege then raise notice 'PASS authenticated → shop_adjust_stock: permission denied';
end $$;
reset role;

-- 4. The server (service_role) still runs the whole flow.
set role service_role;
do $$
declare
  vr record; o jsonb; order_id uuid; n int; dash jsonb; inv text; stock_before int; stock_after int;
begin
  select count(*) into n from public.shop_catalog(p_limit => 50);
  if n = 0 then raise exception 'FAIL: shop_catalog returned no products for service_role'; end if;

  select sv.id, sv.sku, sv.price, sv.stock, sv.product_id, sp.name into vr
    from public.shop_variants sv join public.shop_products sp on sp.id = sv.product_id
   where sv.is_active and sv.track_inventory and sv.stock >= 2 and sp.status = 'active'
   limit 1;
  if vr.id is null then raise exception 'FAIL: no seeded in-stock variant'; end if;
  stock_before := vr.stock;

  o := public.shop_place_order(
    jsonb_build_object(
      'order_number', 'TEST-' || substr(md5(random()::text), 1, 8),
      'idempotency_key', gen_random_uuid()::text,
      'owner_key', gen_random_uuid()::text,
      'access_key', gen_random_uuid()::text,
      'email', 'test@example.com', 'customer_name', 'Test', 'phone', '9999999999',
      'status', 'pending_payment', 'payment_status', 'pending', 'payment_method', 'razorpay',
      'prices_include_tax', true, 'subtotal', vr.price, 'discount_total', 0, 'shipping_total', 0,
      'cod_fee', 0, 'tax_total', 0, 'grand_total', vr.price,
      'shipping_address', jsonb_build_object('name', 'Test', 'line1', 'x', 'city', 'Delhi', 'state', 'Delhi', 'pincode', '110030', 'phone', '9999999999'),
      'billing_address', jsonb_build_object('name', 'Test', 'line1', 'x', 'city', 'Delhi', 'state', 'Delhi', 'pincode', '110030', 'phone', '9999999999'),
      'tax_breakdown', '{}'::jsonb, 'shipping_method', 'standard', 'shipping_method_label', 'Standard'
    ),
    jsonb_build_array(jsonb_build_object(
      'variant_id', vr.id, 'product_id', vr.product_id, 'product_name', vr.name, 'sku', vr.sku, 'variant_title', 'Default',
      'quantity', 1, 'unit_price', vr.price, 'discount', 0, 'tax_rate', 0, 'tax_amount', 0,
      'line_subtotal', vr.price, 'line_total', vr.price, 'customization', '{}'::jsonb
    ))
  );
  order_id := coalesce((o->>'order_id')::uuid, (o->>'id')::uuid);
  if order_id is null then raise exception 'FAIL: shop_place_order returned no order id: %', o; end if;

  perform public.shop_mark_order_paid(order_id, 'order_test', 'pay_test', vr.price, 'upi', '{}'::jsonb);
  inv := public.shop_assign_invoice_number(order_id, 'PM')::text;
  if inv is null then raise exception 'FAIL: no invoice number'; end if;

  perform public.shop_adjust_stock(vr.id, 3, 'restock', 'grant test', null);
  perform public.shop_release_order_stock(order_id, 'cancellation', true);
  select stock into stock_after from public.shop_variants where id = vr.id;
  if stock_after <> stock_before + 3 then
    raise exception 'FAIL: stock % → % (expected %)', stock_before, stock_after, stock_before + 3;
  end if;

  dash := public.shop_dashboard(now() - interval '1 day', now() + interval '1 day');
  if dash is null then raise exception 'FAIL: shop_dashboard returned null'; end if;
  raise notice 'PASS service_role: catalog, place order, mark paid, invoice %, adjust + release stock, dashboard', inv;
end $$;

-- 5. Main-site triggers still fire for the server.
do $$
declare eid uuid; n int;
begin
  insert into public.enquiries (reference, full_name, email, phone, city, customer_type, project_title, technology, quantity)
  values ('PM-TEST-' || substr(md5(random()::text), 1, 5), 'T', 't@example.com', '9999999999', 'Delhi', 'individual', 'Grant test', 'fdm', 1)
  returning id into eid;
  update public.enquiries set status = 'under_review' where id = eid;
  select count(*) into n from public.enquiry_events where enquiry_id = eid;
  if n < 2 then raise exception 'FAIL: enquiry status trigger did not log events (%)', n; end if;
  delete from public.enquiries where id = eid;
  raise notice 'PASS main-site triggers fire for service_role';
end $$;
reset role;
