-- TEST ONLY (run by scripts/test-sql.sh): Phase 4 after purchase — the Printing status,
-- return requests (quantities checked under a lock), return/replacement stock, reviews per order.
\set ON_ERROR_STOP on

do $$
declare t text; n integer; f text;
begin
  foreach t in array array['shop_returns', 'shop_return_items', 'shop_return_photos', 'shop_reminder_subscribers', 'shop_reminder_campaigns', 'shop_reminder_sends'] loop
    if not (select relrowsecurity from pg_class where oid = ('public.' || t)::regclass) then raise exception 'FAIL: RLS is off on %', t; end if;
  end loop;
  select count(*) into n from pg_policies where schemaname = 'public' and tablename like any (array['shop_return%', 'shop_reminder%']);
  if n > 0 then raise exception 'FAIL: Phase 4 tables must have no policies (found %)', n; end if;
  foreach f in array array['public.shop_request_return(uuid, jsonb, jsonb)', 'public.shop_return_stock(uuid, text, uuid)'] loop
    foreach t in array array['anon', 'authenticated', 'public'] loop
      if has_function_privilege(t, f, 'execute') then raise exception 'FAIL: % can run %', t, f; end if;
    end loop;
    if not has_function_privilege('service_role', f, 'execute') then raise exception 'FAIL: service_role cannot run %', f; end if;
  end loop;
  raise notice 'PASS phase 4: RLS on new tables, no public policies, return functions are server-only';

  if array_position(enum_range(null::public.shop_order_status)::text[], 'printing') <> array_position(enum_range(null::public.shop_order_status)::text[], 'ready_for_shipment') - 1
     or array_position(enum_range(null::public.shop_order_status)::text[], 'printing') <> array_position(enum_range(null::public.shop_order_status)::text[], 'processing') + 1 then
    raise exception 'FAIL: printing must sit between processing and ready_for_shipment';
  end if;
  raise notice 'PASS order status: printing between processing and ready for shipment';
end $$;

set role service_role;

do $$
declare
  tag text := substr(gen_random_uuid()::text, 1, 8);
  p uuid; v uuid; o uuid; ia uuid; r jsonb; r2 jsonb; ok boolean; s integer; rid uuid;
begin
  insert into public.shop_products (slug, name, status) values ('p4-' || tag, 'P4 Lamp', 'active') returning id into p;
  insert into public.shop_variants (product_id, sku, price, stock) values (p, 'P4-' || tag, 500, 10) returning id into v;
  r := public.shop_place_order(
    jsonb_build_object('order_number', 'SO-P4-' || tag, 'access_key', 'k', 'owner_key', 'g:p4-' || tag, 'email', 'p4@example.com', 'phone', '9999999999', 'customer_name', 'P Four',
      'status', 'processing', 'payment_status', 'cod_pending', 'payment_method', 'cod', 'shipping_address', '{}'::jsonb, 'billing_address', '{}'::jsonb,
      'shipping_method', 'standard', 'subtotal', 1000, 'discount_total', 0, 'shipping_total', 0, 'cod_fee', 0, 'tax_total', 0, 'grand_total', 1000),
    jsonb_build_array(jsonb_build_object('product_id', p, 'variant_id', v, 'product_name', 'P4 Lamp', 'quantity', 2, 'unit_price', 500, 'line_subtotal', 1000, 'discount', 0, 'tax_rate', 0, 'tax_amount', 0, 'line_total', 1000)));
  o := (r->>'id')::uuid;
  select id into ia from public.shop_order_items where order_id = o;
  if (select stock from public.shop_variants where id = v) <> 8 then raise exception 'FAIL: setup stock'; end if;

  -- Not delivered yet → refused.
  begin
    perform public.shop_request_return(o, jsonb_build_object('return_number', 'RT-A-' || tag, 'type', 'return', 'reason', 'damaged'), jsonb_build_array(jsonb_build_object('order_item_id', ia, 'quantity', 1)));
    ok := false;
  exception when others then ok := sqlerrm like 'SHOP_RETURN_NOT_DELIVERED%'; end;
  if not ok then raise exception 'FAIL: return before delivery accepted'; end if;

  update public.shop_orders set status = 'delivered', delivered_at = now() where id = o;
  r := public.shop_request_return(o, jsonb_build_object('return_number', 'RT-A-' || tag, 'type', 'replacement', 'reason', 'damaged', 'details', 'Cracked'), jsonb_build_array(jsonb_build_object('order_item_id', ia, 'quantity', 1)));
  if r->>'return_number' <> 'RT-A-' || tag then raise exception 'FAIL: return number'; end if;
  -- 1 of 2 taken: asking for 2 more is refused, 1 more is fine.
  begin
    perform public.shop_request_return(o, jsonb_build_object('return_number', 'RT-B-' || tag, 'type', 'return', 'reason', 'damaged'), jsonb_build_array(jsonb_build_object('order_item_id', ia, 'quantity', 2)));
    ok := false;
  exception when others then ok := sqlerrm like 'SHOP_RETURN_QUANTITY%'; end;
  if not ok then raise exception 'FAIL: over-quantity return accepted'; end if;
  r2 := public.shop_request_return(o, jsonb_build_object('return_number', 'RT-B-' || tag, 'type', 'return', 'reason', 'changed_mind'), jsonb_build_array(jsonb_build_object('order_item_id', ia, 'quantity', 1)));
  -- A rejected request frees its units again.
  update public.shop_returns set status = 'rejected' where id = (r2->>'id')::uuid;
  perform public.shop_request_return(o, jsonb_build_object('return_number', 'RT-C-' || tag, 'type', 'return', 'reason', 'defective'), jsonb_build_array(jsonb_build_object('order_item_id', ia, 'quantity', 1)));
  -- Items from another order are refused.
  begin
    perform public.shop_request_return(o, jsonb_build_object('return_number', 'RT-D-' || tag, 'type', 'return', 'reason', 'damaged'), jsonb_build_array(jsonb_build_object('order_item_id', gen_random_uuid(), 'quantity', 1)));
    ok := false;
  exception when others then ok := sqlerrm like 'SHOP_RETURN_ITEMS%'; end;
  if not ok then raise exception 'FAIL: foreign item accepted'; end if;
  begin
    perform public.shop_request_return(o, jsonb_build_object('return_number', 'RT-E-' || tag, 'type', 'swap', 'reason', 'damaged'), jsonb_build_array(jsonb_build_object('order_item_id', ia, 'quantity', 1)));
    ok := false;
  exception when others then ok := sqlerrm like 'SHOP_RETURN_%'; end;
  if not ok then raise exception 'FAIL: bad return type accepted'; end if;
  raise notice 'PASS returns: delivered orders only, quantities checked, rejected requests free their units';

  -- Stock: replacement takes one out (once), restock puts one back (once), both logged.
  rid := (r->>'id')::uuid;
  if not public.shop_return_stock(rid, 'replace', null) then raise exception 'FAIL: replace stock'; end if;
  if public.shop_return_stock(rid, 'replace', null) then raise exception 'FAIL: replacement stock taken twice'; end if;
  select stock into s from public.shop_variants where id = v;
  if s <> 7 then raise exception 'FAIL: replacement stock % (want 7)', s; end if;
  if not public.shop_return_stock(rid, 'restock', null) then raise exception 'FAIL: restock'; end if;
  if public.shop_return_stock(rid, 'restock', null) then raise exception 'FAIL: restocked twice'; end if;
  select stock into s from public.shop_variants where id = v;
  if s <> 8 then raise exception 'FAIL: restock % (want 8)', s; end if;
  if (select count(*) from public.shop_inventory_movements where order_id = o and reason in ('return', 'replacement')) <> 2 then raise exception 'FAIL: movements not logged'; end if;
  begin
    perform public.shop_return_stock(rid, 'refund', null);
    ok := false;
  exception when others then ok := sqlerrm like 'SHOP_RETURN_ACTION%'; end;
  if not ok then raise exception 'FAIL: bad stock action accepted'; end if;
  raise notice 'PASS return stock: replacement and restock each happen once and are logged';

  -- Reviews: one per product per order.
  insert into public.shop_reviews (product_id, order_id, author_name, rating, body, verified_purchase) values (p, o, 'P F.', 5, 'Lovely lamp, great print', true);
  begin
    insert into public.shop_reviews (product_id, order_id, author_name, rating, body, verified_purchase) values (p, o, 'P F.', 4, 'Second review', true);
    ok := false;
  exception when unique_violation then ok := true; end;
  if not ok then raise exception 'FAIL: two reviews for the same order and product'; end if;
  raise notice 'PASS reviews: one per product per order';

  -- Reminder campaigns: link must be a path on the shop; one send per subscriber per campaign.
  begin
    insert into public.shop_reminder_campaigns (name, subject, message, occasion_date, link_path) values ('x', 'x', 'x', current_date, 'https://evil.example');
    ok := false;
  exception when check_violation then ok := true; end;
  if not ok then raise exception 'FAIL: external campaign link accepted'; end if;
  raise notice 'PASS reminders: campaign links stay on the shop';
end $$;

reset role;
