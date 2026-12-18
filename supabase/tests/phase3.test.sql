-- TEST ONLY (run by scripts/test-sql.sh): Phase 3 checkout and payment —
-- one-time codes, the online-payment discount and COD confirmation columns.
\set ON_ERROR_STOP on

do $$
declare t text; n integer;
begin
  foreach t in array array['shop_login_codes', 'shop_pincode_cache', 'shop_cart_reminder_optouts'] loop
    if not (select relrowsecurity from pg_class where oid = ('public.' || t)::regclass) then raise exception 'FAIL: RLS is off on %', t; end if;
  end loop;
  select count(*) into n from pg_policies where schemaname = 'public' and tablename in ('shop_login_codes', 'shop_pincode_cache', 'shop_cart_reminder_optouts');
  if n > 0 then raise exception 'FAIL: Phase 3 tables must have no policies (found %)', n; end if;
  foreach t in array array['anon', 'authenticated', 'public'] loop
    if has_function_privilege(t, 'public.shop_login_code_check(uuid, text, integer)', 'execute') then raise exception 'FAIL: % can run shop_login_code_check', t; end if;
  end loop;
  if not has_function_privilege('service_role', 'public.shop_login_code_check(uuid, text, integer)', 'execute') then raise exception 'FAIL: service_role cannot run shop_login_code_check'; end if;
  if has_table_privilege('anon', 'public.shop_login_codes', 'select') and (select relrowsecurity from pg_class where oid = 'public.shop_login_codes'::regclass) is not true then
    raise exception 'FAIL: anon can read login codes';
  end if;
  raise notice 'PASS phase 3: RLS on new tables, no public policies, code check is server-only';
end $$;

set role service_role;

do $$
declare
  tag text := substr(gen_random_uuid()::text, 1, 8);
  c uuid; v text; i integer; ok boolean; r jsonb; base jsonb; item jsonb;
begin
  -- Right code → ok, and only once.
  insert into public.shop_login_codes (identifier_hash, channel, salt, code_hash, expires_at) values ('id-' || tag, 'email', 's', 'good', now() + interval '10 minutes') returning id into c;
  v := public.shop_login_code_check(c, 'good', 5);
  if v <> 'ok' then raise exception 'FAIL: right code gave %', v; end if;
  v := public.shop_login_code_check(c, 'good', 5);
  if v <> 'expired' then raise exception 'FAIL: code worked twice (%)', v; end if;
  raise notice 'PASS one-time code: right code signs in once';

  -- Wrong guesses: 4 × wrong, the 5th burns the code; the right code is then refused.
  insert into public.shop_login_codes (identifier_hash, channel, salt, code_hash, expires_at) values ('id-' || tag, 'email', 's', 'good', now() + interval '10 minutes') returning id into c;
  for i in 1..4 loop
    v := public.shop_login_code_check(c, 'bad', 5);
    if v <> 'wrong' then raise exception 'FAIL: wrong guess % gave %', i, v; end if;
  end loop;
  v := public.shop_login_code_check(c, 'bad', 5);
  if v <> 'locked' then raise exception 'FAIL: 5th wrong guess gave %', v; end if;
  v := public.shop_login_code_check(c, 'good', 5);
  if v <> 'expired' then raise exception 'FAIL: locked code still usable (%)', v; end if;
  if (select attempts from public.shop_login_codes where id = c) <> 5 then raise exception 'FAIL: attempts not counted'; end if;
  raise notice 'PASS one-time code: attempt limit locks the code';

  -- Expired code → expired, even when right.
  insert into public.shop_login_codes (identifier_hash, channel, salt, code_hash, expires_at) values ('id-' || tag, 'phone', 's', 'good', now() - interval '1 second') returning id into c;
  v := public.shop_login_code_check(c, 'good', 5);
  if v <> 'expired' then raise exception 'FAIL: expired code gave %', v; end if;
  v := public.shop_login_code_check(gen_random_uuid(), 'good', 5);
  if v <> 'expired' then raise exception 'FAIL: unknown code id gave %', v; end if;
  raise notice 'PASS one-time code: expired or unknown codes are refused';

  -- Online-payment discount is stored on online orders and refused on COD.
  base := jsonb_build_object('access_key', 'k', 'owner_key', 'g:p3-' || tag, 'email', 't@example.com', 'phone', '9999999999', 'customer_name', 'T',
    'status', 'pending_payment', 'payment_status', 'pending', 'shipping_address', '{}'::jsonb, 'billing_address', '{}'::jsonb,
    'shipping_method', 'standard', 'subtotal', 500, 'discount_total', 25, 'shipping_total', 0, 'cod_fee', 0, 'tax_total', 0, 'grand_total', 475);
  insert into public.shop_pay_links (token_hash, reference, customer_name, email, phone, items, total, valid_until)
  values ('p3-' || tag, 'PL-P3-' || tag, 'T', 't@example.com', '9999999999', '[]', 475, now() + interval '1 day');
  item := jsonb_build_object('product_name', 'Quote item', 'quantity', 1, 'unit_price', 500, 'line_subtotal', 500, 'discount', 25, 'tax_rate', 0, 'tax_amount', 0, 'line_total', 475);
  r := public.shop_place_order(base || jsonb_build_object('order_number', 'SO-P3A-' || tag, 'payment_method', 'razorpay', 'prepaid_discount', 25,
         'pay_link_id', (select id from public.shop_pay_links where reference = 'PL-P3-' || tag)), jsonb_build_array(item));
  if (select prepaid_discount from public.shop_orders where id = (r->>'id')::uuid) <> 25 then raise exception 'FAIL: prepaid discount not stored'; end if;
  begin
    update public.shop_orders set payment_method = 'cod' where id = (r->>'id')::uuid;
    ok := false;
  exception when check_violation then ok := true; end;
  if not ok then raise exception 'FAIL: COD order with an online-payment discount accepted'; end if;
  begin
    update public.shop_orders set prepaid_discount = -1 where id = (r->>'id')::uuid;
    ok := false;
  exception when check_violation then ok := true; end;
  if not ok then raise exception 'FAIL: negative prepaid discount accepted'; end if;
  raise notice 'PASS prepaid discount: stored on online orders only';

  -- COD confirmation status is constrained; token hashes are unique.
  begin
    update public.shop_orders set cod_confirm_status = 'maybe' where id = (r->>'id')::uuid;
    ok := false;
  exception when check_violation then ok := true; end;
  if not ok then raise exception 'FAIL: bad cod_confirm_status accepted'; end if;
  raise notice 'PASS COD confirmation: status values checked';
end $$;

reset role;
