-- TEST ONLY (run by scripts/test-sql.sh): order delivery addresses go to the customer's address book —
-- when guest orders are linked, newest first as the default; no duplicates; 20 at most; bad data skipped.
\set ON_ERROR_STOP on

set role service_role;
do $$
declare
  tag text := substr(gen_random_uuid()::text, 1, 8);
  em text := 'addr-' || tag || '@example.com';
  p uuid; v uuid; c uuid; n integer; items jsonb; a1 jsonb; a2 jsonb; i integer;
begin
  insert into public.shop_products (slug, name, status) values ('ad-' || tag, 'Addr Clip', 'active') returning id into p;
  insert into public.shop_variants (product_id, sku, price, stock) values (p, 'AD-' || tag, 100, 50) returning id into v;
  items := jsonb_build_array(jsonb_build_object('product_id', p, 'variant_id', v, 'product_name', 'Addr Clip', 'quantity', 1, 'unit_price', 100, 'line_subtotal', 100, 'discount', 0, 'tax_rate', 0, 'tax_amount', 0, 'line_total', 100));
  a1 := '{"fullName":"Asha Rao","phone":"+919876500011","line1":"12 MG Road","line2":"Flat 3","landmark":"Near park","city":"Pune","state":"Maharashtra","pincode":"411001","country":"IN"}';
  a2 := '{"fullName":"Asha Rao","phone":"+919876500011","line1":"7 Lake View","city":"New Delhi","state":"Delhi","pincode":"110030","country":"IN"}';
  -- Two guest orders: an older one to a1, a newer one to a2, and a third newer one to a1 again (duplicate).
  perform public.shop_place_order(jsonb_build_object('order_number', 'SO-ADA-' || tag, 'access_key', 'k', 'owner_key', 'g:a' || tag, 'email', em, 'phone', '9876500011', 'customer_name', 'Asha',
    'status', 'processing', 'payment_status', 'cod_pending', 'payment_method', 'cod', 'shipping_address', a1, 'billing_address', a1,
    'shipping_method', 'standard', 'subtotal', 100, 'discount_total', 0, 'shipping_total', 0, 'cod_fee', 0, 'tax_total', 0, 'grand_total', 100), items);
  perform public.shop_place_order(jsonb_build_object('order_number', 'SO-ADB-' || tag, 'access_key', 'k', 'owner_key', 'g:b' || tag, 'email', em, 'phone', '9876500011', 'customer_name', 'Asha',
    'status', 'processing', 'payment_status', 'cod_pending', 'payment_method', 'cod', 'shipping_address', a2, 'billing_address', a2,
    'shipping_method', 'standard', 'subtotal', 100, 'discount_total', 0, 'shipping_total', 0, 'cod_fee', 0, 'tax_total', 0, 'grand_total', 100), items);
  update public.shop_orders set created_at = now() - interval '3 days' where order_number = 'SO-ADA-' || tag;

  -- Linking a verified account's guest orders saves both addresses; the newest (a2) is the default.
  insert into public.shop_customers (email, password_hash, full_name, email_verified_at) values (em, 'x', 'Asha', now()) returning id into c;
  n := public.shop_link_guest_orders(c);
  if n <> 2 then raise exception 'FAIL: expected 2 linked orders, got %', n; end if;
  select count(*) into n from public.shop_addresses where customer_id = c;
  if n <> 2 then raise exception 'FAIL: expected 2 saved addresses, got %', n; end if;
  if not exists (select 1 from public.shop_addresses where customer_id = c and pincode = '110030' and is_default_shipping and is_default_billing) then
    raise exception 'FAIL: newest order address is not the default';
  end if;
  if not exists (select 1 from public.shop_addresses where customer_id = c and pincode = '411001' and line2 = 'Flat 3' and landmark = 'Near park' and not is_default_shipping) then
    raise exception 'FAIL: older address not saved with its details';
  end if;

  -- The same address again (different letter case) is not added twice.
  if public.shop_remember_address(c, jsonb_set(a1, '{line1}', '"12 mg road"')) then raise exception 'FAIL: duplicate address added'; end if;
  -- Bad data is skipped, not an error.
  if public.shop_remember_address(c, '{"fullName":"X","phone":"1","line1":"Y","city":"Z","state":"Delhi","pincode":"012345"}') then raise exception 'FAIL: bad PIN accepted'; end if;
  if public.shop_remember_address(c, null) then raise exception 'FAIL: null address accepted'; end if;
  -- 20 at most.
  for i in 1..30 loop
    perform public.shop_remember_address(c, jsonb_set(a2, '{line1}', to_jsonb('House ' || i)));
  end loop;
  select count(*) into n from public.shop_addresses where customer_id = c;
  if n <> 20 then raise exception 'FAIL: address book should stop at 20, has %', n; end if;
  -- Suspended accounts get nothing.
  update public.shop_customers set status = 'suspended' where id = c;
  delete from public.shop_addresses where customer_id = c;
  if public.shop_remember_address(c, a1) then raise exception 'FAIL: address saved for a suspended account'; end if;
  raise notice 'PASS addresses: saved from linked orders (newest = default), no duplicates, 20 max, bad data skipped';
end $$;
reset role;
