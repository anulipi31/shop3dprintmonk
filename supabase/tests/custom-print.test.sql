-- TEST ONLY (run by scripts/test-sql.sh): Phase 2 custom prints, pay links and bulk tiers,
-- executed as the server role against shop_place_order / shop_mark_order_paid.
\set ON_ERROR_STOP on

do $$
declare t text; n integer;
begin
  foreach t in array array['shop_custom_prints', 'shop_pay_links'] loop
    if not (select relrowsecurity from pg_class where oid = ('public.' || t)::regclass) then raise exception 'FAIL: RLS is off on %', t; end if;
  end loop;
  select count(*) into n from pg_policies where schemaname = 'public' and tablename in ('shop_custom_prints', 'shop_pay_links');
  if n > 0 then raise exception 'FAIL: Phase 2 tables must have no policies (found %)', n; end if;
  if has_function_privilege('anon', 'public.shop_expire_custom_prints(integer)', 'execute') then raise exception 'FAIL: anon can run shop_expire_custom_prints'; end if;
  raise notice 'PASS custom print: RLS on, no public policies, cleanup function locked down';
end $$;

set role service_role;

do $$
declare
  tag text := substr(gen_random_uuid()::text, 1, 8);
  owner text := 'g:test-' || tag;
  cp uuid; cp2 uuid; r jsonb; r2 jsonb; ok boolean; link uuid; o uuid; st text;
  base jsonb;
begin
  -- Bulk tier columns accept arrays only.
  begin
    insert into public.shop_products (slug, name, bulk_tiers) values ('bt-' || tag, 'Bad tiers', '{"x":1}'); ok := false;
  exception when check_violation then ok := true; end;
  if not ok then raise exception 'FAIL: non-array bulk tiers accepted'; end if;
  raise notice 'PASS bulk tiers: stored as a JSON array';

  insert into public.shop_custom_prints (owner_key, storage_path, file_name, file_ext, file_size, analysis, technology, material_slug, material_name, colour, quality, quantity, unit_price, status)
  values (owner, 'shop-custom/x/a.stl', 'a.stl', 'stl', 1234, '{}', 'fdm', 'pla', 'PLA', 'Black', 'standard', 2, 450, 'in_cart') returning id into cp;

  base := jsonb_build_object('access_key', 'k', 'owner_key', owner, 'email', 't@example.com', 'phone', '9999999999', 'customer_name', 'T',
    'status', 'pending_payment', 'payment_status', 'pending', 'payment_method', 'razorpay', 'shipping_address', '{}'::jsonb, 'billing_address', '{}'::jsonb,
    'shipping_method', 'standard', 'subtotal', 900, 'discount_total', 0, 'shipping_total', 0, 'cod_fee', 0, 'tax_total', 0, 'grand_total', 900);

  -- A line with no variant that is not a custom print is refused.
  begin
    perform public.shop_place_order(base || jsonb_build_object('order_number', 'SO-X0-' || tag), jsonb_build_array(jsonb_build_object('product_name', 'Ghost', 'quantity', 1, 'unit_price', 1, 'line_subtotal', 1, 'discount', 0, 'tax_rate', 0, 'tax_amount', 0, 'line_total', 1)));
    ok := false;
  exception when others then ok := sqlerrm like 'SHOP_UNAVAILABLE%'; end;
  if not ok then raise exception 'FAIL: variant-less line without custom print accepted'; end if;

  -- Wrong price from the caller → refused.
  begin
    perform public.shop_place_order(base || jsonb_build_object('order_number', 'SO-X1-' || tag), jsonb_build_array(jsonb_build_object('custom_print_id', cp, 'product_name', 'Custom print', 'quantity', 2, 'unit_price', 1, 'line_subtotal', 2, 'discount', 0, 'tax_rate', 18, 'tax_amount', 0, 'line_total', 2)));
    ok := false;
  exception when others then ok := sqlerrm = 'SHOP_CUSTOM_CHANGED'; end;
  if not ok then raise exception 'FAIL: custom print with a changed price accepted'; end if;

  -- Someone else's cart → refused.
  begin
    perform public.shop_place_order(base || jsonb_build_object('order_number', 'SO-X2-' || tag, 'owner_key', 'g:other'), jsonb_build_array(jsonb_build_object('custom_print_id', cp, 'product_name', 'Custom print', 'quantity', 2, 'unit_price', 450, 'line_subtotal', 900, 'discount', 0, 'tax_rate', 18, 'tax_amount', 0, 'line_total', 900)));
    ok := false;
  exception when others then ok := sqlerrm = 'SHOP_CUSTOM_CHANGED'; end;
  if not ok then raise exception 'FAIL: custom print placed from another cart'; end if;

  r := public.shop_place_order(base || jsonb_build_object('order_number', 'SO-X3-' || tag), jsonb_build_array(jsonb_build_object('custom_print_id', cp, 'product_name', 'Custom print', 'quantity', 2, 'unit_price', 450, 'line_subtotal', 900, 'discount', 0, 'tax_rate', 18, 'tax_amount', 137.29, 'line_total', 900)));
  select status into st from public.shop_custom_prints where id = cp;
  if st <> 'reserved' then raise exception 'FAIL: custom print not reserved (%)', st; end if;
  if (select custom_print_id from public.shop_order_items where order_id = (r->>'id')::uuid) <> cp then raise exception 'FAIL: order item not linked'; end if;

  -- An unpaid retry may re-use the reserved print; once paid it can't be ordered again.
  r2 := public.shop_place_order(base || jsonb_build_object('order_number', 'SO-X4-' || tag), jsonb_build_array(jsonb_build_object('custom_print_id', cp, 'product_name', 'Custom print', 'quantity', 2, 'unit_price', 450, 'line_subtotal', 900, 'discount', 0, 'tax_rate', 18, 'tax_amount', 137.29, 'line_total', 900)));
  perform public.shop_mark_order_paid((r2->>'id')::uuid, 'order_' || tag, 'pay_' || tag, 900, 'upi', '{}');
  select status into st from public.shop_custom_prints where id = cp;
  if st <> 'ordered' then raise exception 'FAIL: paid custom print not marked ordered (%)', st; end if;
  begin
    perform public.shop_place_order(base || jsonb_build_object('order_number', 'SO-X5-' || tag), jsonb_build_array(jsonb_build_object('custom_print_id', cp, 'product_name', 'Custom print', 'quantity', 2, 'unit_price', 450, 'line_subtotal', 900, 'discount', 0, 'tax_rate', 18, 'tax_amount', 0, 'line_total', 900)));
    ok := false;
  exception when others then ok := sqlerrm = 'SHOP_CUSTOM_CHANGED'; end;
  if not ok then raise exception 'FAIL: ordered custom print placed twice'; end if;
  raise notice 'PASS custom print: server price, owner and status checked under lock; ordered once';

  -- Pay links: expired → refused; active → one live order, used after payment, then refused.
  insert into public.shop_pay_links (token_hash, reference, customer_name, email, phone, items, total, valid_until)
  values ('h1-' || tag, 'PL-1-' || tag, 'T', 't@example.com', '9999999999', '[]', 500, now() - interval '1 minute') returning id into link;
  begin
    perform public.shop_place_order(base || jsonb_build_object('order_number', 'SO-L0-' || tag, 'pay_link_id', link), jsonb_build_array(jsonb_build_object('product_name', 'Quote item', 'quantity', 1, 'unit_price', 500, 'line_subtotal', 500, 'discount', 0, 'tax_rate', 18, 'tax_amount', 0, 'line_total', 500)));
    ok := false;
  exception when others then ok := sqlerrm = 'SHOP_PAY_LINK_INVALID'; end;
  if not ok then raise exception 'FAIL: expired pay link accepted'; end if;

  update public.shop_pay_links set valid_until = now() + interval '1 day' where id = link;
  r := public.shop_place_order(base || jsonb_build_object('order_number', 'SO-L1-' || tag, 'pay_link_id', link), jsonb_build_array(jsonb_build_object('product_name', 'Quote item', 'quantity', 1, 'unit_price', 500, 'line_subtotal', 500, 'discount', 0, 'tax_rate', 18, 'tax_amount', 0, 'line_total', 500)));
  r2 := public.shop_place_order(base || jsonb_build_object('order_number', 'SO-L2-' || tag, 'pay_link_id', link), jsonb_build_array(jsonb_build_object('product_name', 'Quote item', 'quantity', 1, 'unit_price', 500, 'line_subtotal', 500, 'discount', 0, 'tax_rate', 18, 'tax_amount', 0, 'line_total', 500)));
  if not (r2->>'duplicate')::boolean or r2->>'id' <> r->>'id' then raise exception 'FAIL: second open of a pay link made a new order'; end if;
  if (select pay_link_id from public.shop_orders where id = (r->>'id')::uuid) <> link then raise exception 'FAIL: order not linked to pay link'; end if;
  perform public.shop_mark_order_paid((r->>'id')::uuid, 'lorder_' || tag, 'lpay_' || tag, 500, 'upi', '{}');
  if (select status from public.shop_pay_links where id = link) <> 'used' then raise exception 'FAIL: pay link not used after payment'; end if;
  begin
    perform public.shop_place_order(base || jsonb_build_object('order_number', 'SO-L3-' || tag, 'pay_link_id', link), jsonb_build_array(jsonb_build_object('product_name', 'Quote item', 'quantity', 1, 'unit_price', 500, 'line_subtotal', 500, 'discount', 0, 'tax_rate', 18, 'tax_amount', 0, 'line_total', 500)));
    ok := false;
  exception when others then ok := sqlerrm = 'SHOP_PAY_LINK_INVALID'; end;
  if not ok then raise exception 'FAIL: used pay link accepted again'; end if;
  raise notice 'PASS pay links: expiry checked, one live order per link, single use after payment';

  -- Cleanup: expired, never-ordered prints are deleted and their files returned; ordered ones are kept.
  insert into public.shop_custom_prints (owner_key, storage_path, file_name, file_ext, file_size, analysis, technology, material_slug, material_name, colour, quality, quantity, unit_price, expires_at)
  values (owner, 'shop-custom/y/b.stl', 'b.stl', 'stl', 1, '{}', 'fdm', 'pla', 'PLA', 'Black', 'draft', 1, 300, now() - interval '1 day') returning id into cp2;
  -- A print in the cart must carry its price and options.
  begin
    insert into public.shop_custom_prints (owner_key, storage_path, file_name, file_ext, file_size, analysis, status) values (owner, 'p', 'c.stl', 'stl', 1, '{}', 'in_cart'); ok := false;
  exception when check_violation then ok := true; end;
  if not ok then raise exception 'FAIL: unpriced custom print put in the cart'; end if;
  update public.shop_custom_prints set expires_at = now() - interval '1 day' where id = cp;
  if not exists (select 1 from public.shop_expire_custom_prints(100) x where x.id = cp2) then raise exception 'FAIL: expired print not cleaned'; end if;
  if not exists (select 1 from public.shop_custom_prints where id = cp) then raise exception 'FAIL: ordered print deleted'; end if;
  raise notice 'PASS custom print cleanup: expired unordered prints removed, ordered prints kept';
end $$;

reset role;
