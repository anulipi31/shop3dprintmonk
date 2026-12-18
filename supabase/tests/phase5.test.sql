-- TEST ONLY (run by scripts/test-sql.sh): Phase 5 loyalty and marketing — points ledger
-- (redeem under lock, expiry oldest-first, give back / take back on refunds), referrals
-- (first order only, no self-referral, one per friend) and gift fields on orders.
\set ON_ERROR_STOP on

do $$
declare t text; n integer; f text;
begin
  foreach t in array array['shop_loyalty_ledger', 'shop_referral_codes', 'shop_referrals', 'shop_campaigns', 'shop_looks'] loop
    if not (select relrowsecurity from pg_class where oid = ('public.' || t)::regclass) then raise exception 'FAIL: RLS is off on %', t; end if;
  end loop;
  select count(*) into n from pg_policies where schemaname = 'public' and tablename in ('shop_loyalty_ledger', 'shop_referral_codes', 'shop_referrals', 'shop_campaigns', 'shop_looks');
  if n > 0 then raise exception 'FAIL: Phase 5 tables must have no policies (found %)', n; end if;
  foreach f in array array['public.shop_loyalty_expire(uuid)', 'public.shop_loyalty_balance(uuid)', 'public.shop_loyalty_settle(uuid, numeric)',
                           'public.shop_loyalty_earn(uuid, integer, timestamp with time zone)', 'public.shop_loyalty_adjust(uuid, integer, text, uuid)'] loop
    foreach t in array array['anon', 'authenticated', 'public'] loop
      if has_function_privilege(t, f, 'execute') then raise exception 'FAIL: % can run %', t, f; end if;
    end loop;
    if not has_function_privilege('service_role', f, 'execute') then raise exception 'FAIL: service_role cannot run %', f; end if;
  end loop;
  raise notice 'PASS phase 5: RLS on new tables, no public policies, loyalty functions are server-only';
end $$;

set role service_role;

do $$
declare
  tag text := substr(gen_random_uuid()::text, 1, 8);
  p uuid; v uuid; c uuid; ref uuid; o1 uuid; o2 uuid; o3 uuid; r jsonb; ok boolean; bal integer;
  fphone text := '7' || lpad((floor(random() * 1e9))::bigint::text, 9, '0');
  ord jsonb; items jsonb;
begin
  insert into public.shop_products (slug, name, status) values ('p5-' || tag, 'P5 Lamp', 'active') returning id into p;
  insert into public.shop_variants (product_id, sku, price, stock) values (p, 'P5-' || tag, 500, 50) returning id into v;
  insert into public.shop_customers (email, password_hash, full_name, phone) values ('buyer-' || tag || '@example.com', 'x', 'Buyer', '9876500001') returning id into c;
  insert into public.shop_customers (email, password_hash, full_name, phone) values ('ref-' || tag || '@example.com', 'x', 'Referrer', '9876500002') returning id into ref;
  insert into public.shop_referral_codes (customer_id, code) values (ref, upper('REF' || substr(md5(tag), 1, 5)));
  items := jsonb_build_array(jsonb_build_object('product_id', p, 'variant_id', v, 'product_name', 'P5 Lamp', 'quantity', 1, 'unit_price', 500, 'line_subtotal', 500, 'discount', 0, 'tax_rate', 0, 'tax_amount', 0, 'line_total', 500));
  ord := jsonb_build_object('access_key', 'k', 'owner_key', 'c:' || c, 'customer_id', c, 'email', 'buyer-' || tag || '@example.com', 'phone', '9876500001', 'customer_name', 'Buyer',
    'status', 'processing', 'payment_status', 'cod_pending', 'payment_method', 'cod', 'shipping_address', '{}'::jsonb, 'billing_address', '{}'::jsonb,
    'shipping_method', 'standard', 'subtotal', 500, 'discount_total', 0, 'shipping_total', 0, 'cod_fee', 0, 'tax_total', 0, 'grand_total', 500);

  -- Points: none yet, so redeeming is refused.
  begin
    perform public.shop_place_order(ord || jsonb_build_object('order_number', 'SO-P5A-' || tag, 'loyalty_points_redeemed', 10, 'loyalty_discount', 10), items);
    ok := false;
  exception when others then ok := sqlerrm like 'SHOP_POINTS_CHANGED%'; end;
  if not ok then raise exception 'FAIL: redeemed points the customer does not have'; end if;
  begin
    perform public.shop_place_order(ord || jsonb_build_object('order_number', 'SO-P5B-' || tag, 'customer_id', null, 'loyalty_points_redeemed', 10), items);
    ok := false;
  exception when others then ok := sqlerrm like 'SHOP_POINTS_INVALID%'; end;
  if not ok then raise exception 'FAIL: a guest redeemed points'; end if;

  -- Earn on a delivered order: once only.
  r := public.shop_place_order(ord || jsonb_build_object('order_number', 'SO-P5C-' || tag, 'gift_message', 'Happy <b>Diwali</b>', 'gift_wrap', true, 'gift_wrap_fee', 49, 'hide_prices', true), items);
  o1 := (r->>'id')::uuid;
  if not exists (select 1 from public.shop_orders where id = o1 and gift_wrap and hide_prices and gift_wrap_fee = 49 and gift_message = 'Happy <b>Diwali</b>') then raise exception 'FAIL: gift options not stored'; end if;
  update public.shop_orders set status = 'delivered', delivered_at = now() where id = o1;
  if public.shop_loyalty_earn(o1, 100, now() + interval '1 year') <> 100 then raise exception 'FAIL: earn'; end if;
  if public.shop_loyalty_earn(o1, 100, now() + interval '1 year') <> 0 then raise exception 'FAIL: earned twice'; end if;
  if public.shop_loyalty_balance(c) <> 100 then raise exception 'FAIL: balance after earn'; end if;
  raise notice 'PASS gift options stored; points earned once per delivered order';

  -- Redeem 60 under lock; a second order for more than is left is refused.
  r := public.shop_place_order(ord || jsonb_build_object('order_number', 'SO-P5D-' || tag, 'loyalty_points_redeemed', 60, 'loyalty_discount', 60), items);
  o2 := (r->>'id')::uuid;
  if public.shop_loyalty_balance(c) <> 40 then raise exception 'FAIL: balance after redeem'; end if;
  begin
    perform public.shop_place_order(ord || jsonb_build_object('order_number', 'SO-P5E-' || tag, 'loyalty_points_redeemed', 41), items);
    ok := false;
  exception when others then ok := sqlerrm like 'SHOP_POINTS_CHANGED%'; end;
  if not ok then raise exception 'FAIL: overspent points'; end if;

  -- Cancelling the order gives the 60 back (once, even if released again).
  perform public.shop_release_order_stock(o2, 'cancellation', true);
  perform public.shop_release_order_stock(o2, 'cancellation', true);
  if public.shop_loyalty_balance(c) <> 100 then raise exception 'FAIL: points not given back on cancellation (%)', public.shop_loyalty_balance(c); end if;
  raise notice 'PASS points redeemed under a lock and given back once on cancellation';

  -- Half refunded: take back 50 of the 100 earned; the same share again changes nothing.
  perform public.shop_loyalty_settle(o1, 0.5);
  perform public.shop_loyalty_settle(o1, 0.5);
  perform public.shop_loyalty_settle(o1, 0.2);
  if public.shop_loyalty_balance(c) <> 50 then raise exception 'FAIL: partial reversal (%)', public.shop_loyalty_balance(c); end if;
  perform public.shop_loyalty_settle(o1, 1);
  if public.shop_loyalty_balance(c) <> 0 then raise exception 'FAIL: full reversal'; end if;
  raise notice 'PASS refunds take back earned points in proportion, never twice';

  -- Expiry, oldest first: 30 expired points of which 20 were already used → 10 expire.
  insert into public.shop_loyalty_ledger (customer_id, kind, points, expires_at, note) values (c, 'adjust', 30, now() - interval '1 day', 'old lot');
  insert into public.shop_loyalty_ledger (customer_id, kind, points, expires_at, note) values (c, 'adjust', 25, now() + interval '30 days', 'new lot');
  -- Existing negatives (−60 redeem, −100 reversed) already exceed the old lots, so nothing expires yet.
  if public.shop_loyalty_expire(c) <> 0 then raise exception 'FAIL: expired points that were already used'; end if;
  bal := public.shop_loyalty_balance(c);
  if bal <> 55 then raise exception 'FAIL: balance before expiry test (%)', bal; end if;
  -- A fresh customer: 30 expired + 25 valid, 20 used → 10 of the old lot expire, 25 remain.
  declare c2 uuid;
  begin
    insert into public.shop_customers (email, password_hash, full_name) values ('exp-' || tag || '@example.com', 'x', 'Exp') returning id into c2;
    insert into public.shop_loyalty_ledger (customer_id, kind, points, expires_at) values (c2, 'adjust', 30, now() - interval '1 day'), (c2, 'adjust', 25, now() + interval '30 days'), (c2, 'redeem', -20, null);
    if public.shop_loyalty_expire(c2) <> 10 then raise exception 'FAIL: expected 10 points to expire'; end if;
    if public.shop_loyalty_expire(c2) <> 0 then raise exception 'FAIL: expired twice'; end if;
    if public.shop_loyalty_balance(c2) <> 25 then raise exception 'FAIL: balance after expiry'; end if;
  end;
  raise notice 'PASS expiry counts used points against the oldest lots, once';

  -- Admin adjustments can't push the balance below zero.
  begin
    perform public.shop_loyalty_adjust(c, -56, 'too much', null);
    ok := false;
  exception when others then ok := sqlerrm like 'SHOP_POINTS_NEGATIVE%'; end;
  if not ok then raise exception 'FAIL: negative balance allowed'; end if;
  if public.shop_loyalty_adjust(c, -5, 'goodwill fix', null) <> 50 then raise exception 'FAIL: adjust'; end if;
  raise notice 'PASS admin adjustments keep the balance at zero or above';

  -- Referrals: the buyer already has orders → not a first order.
  begin
    perform public.shop_place_order(ord || jsonb_build_object('order_number', 'SO-P5F-' || tag, 'referral_code', (select code from public.shop_referral_codes where customer_id = ref), 'referral_discount', 100), items);
    ok := false;
  exception when others then ok := sqlerrm like 'SHOP_REFERRAL_FIRST_ORDER%'; end;
  if not ok then raise exception 'FAIL: referral on a repeat order'; end if;
  -- The referrer can't use their own code (same phone, different email).
  begin
    perform public.shop_place_order(ord || jsonb_build_object('order_number', 'SO-P5G-' || tag, 'customer_id', null, 'email', 'new-' || tag || '@example.com', 'phone', '+91 98765 00002',
      'referral_code', (select code from public.shop_referral_codes where customer_id = ref), 'referral_discount', 100), items);
    ok := false;
  exception when others then ok := sqlerrm like 'SHOP_REFERRAL_SELF%'; end;
  if not ok then raise exception 'FAIL: self-referral by phone'; end if;
  -- A new friend: accepted once; the same friend again (another email spelling, same key) is refused.
  r := public.shop_place_order(ord || jsonb_build_object('order_number', 'SO-P5H-' || tag, 'customer_id', null, 'email', 'friend-' || tag || '@example.com', 'phone', fphone,
      'referral_code', (select code from public.shop_referral_codes where customer_id = ref), 'referral_discount', 100, 'referral_friend_key', 'friend-' || tag || '@example.com'), items);
  o3 := (r->>'id')::uuid;
  if not exists (select 1 from public.shop_referrals where order_id = o3 and referrer_id = ref and status = 'pending' and friend_phone = fphone) then raise exception 'FAIL: referral not recorded'; end if;
  begin
    perform public.shop_place_order(ord || jsonb_build_object('order_number', 'SO-P5I-' || tag, 'customer_id', null, 'email', 'Friend.' || tag || '+x@example.com', 'phone', '7' || substr(fphone, 2, 8) || (case when right(fphone, 1) = '9' then '0' else '9' end),
      'referral_code', (select code from public.shop_referral_codes where customer_id = ref), 'referral_discount', 100, 'referral_friend_key', 'friend-' || tag || '@example.com'), items);
    ok := false;
  exception when others then ok := sqlerrm like 'SHOP_REFERRAL_USED%'; end;
  if not ok then raise exception 'FAIL: same friend referred twice'; end if;
  -- Cancelling the friend's order frees the referral.
  perform public.shop_release_order_stock(o3, 'cancellation', true);
  if not exists (select 1 from public.shop_referrals where order_id = o3 and status = 'void') then raise exception 'FAIL: referral not voided on cancellation'; end if;
  raise notice 'PASS referrals: first orders only, no self-referral, one per friend, freed on cancellation';
end $$;

reset role;
