-- TEST ONLY (run by scripts/test-sql.sh): social sign-in identities — RLS on, no public policies,
-- one customer per provider account, known providers only, removed with the customer.
\set ON_ERROR_STOP on

do $$
declare n integer;
begin
  if not (select relrowsecurity from pg_class where oid = 'public.shop_customer_identities'::regclass) then raise exception 'FAIL: RLS is off on shop_customer_identities'; end if;
  select count(*) into n from pg_policies where schemaname = 'public' and tablename = 'shop_customer_identities';
  if n > 0 then raise exception 'FAIL: shop_customer_identities must have no policies (found %)', n; end if;
  raise notice 'PASS social: RLS on identities, no public policies';
end $$;

set role service_role;
do $$
declare
  tag text := substr(gen_random_uuid()::text, 1, 8);
  c uuid; c2 uuid; ok boolean;
begin
  insert into public.shop_customers (email, password_hash, full_name) values ('soc-' || tag || '@example.com', 'x', 'Soc') returning id into c;
  insert into public.shop_customers (email, password_hash, full_name) values ('soc2-' || tag || '@example.com', 'x', 'Soc2') returning id into c2;
  insert into public.shop_customer_identities (customer_id, provider, subject) values (c, 'google', 'g-' || tag);
  begin
    insert into public.shop_customer_identities (customer_id, provider, subject) values (c2, 'google', 'g-' || tag);
    ok := false;
  exception when unique_violation then ok := true; end;
  if not ok then raise exception 'FAIL: one Google account linked to two customers'; end if;
  begin
    insert into public.shop_customer_identities (customer_id, provider, subject) values (c, 'myspace', 'm-' || tag);
    ok := false;
  exception when check_violation then ok := true; end;
  if not ok then raise exception 'FAIL: unknown provider accepted'; end if;
  insert into public.shop_customer_identities (customer_id, provider, subject) values (c, 'facebook', 'f-' || tag);
  delete from public.shop_customers where id = c;
  if exists (select 1 from public.shop_customer_identities where subject in ('g-' || tag, 'f-' || tag)) then raise exception 'FAIL: identities not removed with the customer'; end if;
  raise notice 'PASS social identities: one customer per provider account, known providers only, removed with the customer';
end $$;
reset role;
