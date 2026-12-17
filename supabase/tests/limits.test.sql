-- TEST ONLY (run by scripts/test-sql.sh): durable rate limits, login lockout and
-- one-time admin setup, executed as the server role.
\set ON_ERROR_STOP on
set role service_role;

do $$
declare r jsonb; k text := 'test:' || gen_random_uuid();
begin
  r := public.shop_rate_limit_hit(k, 2, 60); if not (r->>'allowed')::boolean then raise exception 'FAIL hit 1'; end if;
  r := public.shop_rate_limit_hit(k, 2, 60); if not (r->>'allowed')::boolean then raise exception 'FAIL hit 2'; end if;
  r := public.shop_rate_limit_hit(k, 2, 60);
  if (r->>'allowed')::boolean then raise exception 'FAIL: 3rd hit allowed with limit 2'; end if;
  if (r->>'retry_after')::int not between 1 and 60 then raise exception 'FAIL retry_after %', r; end if;
  update public.shop_rate_limits set expires_at = now() - interval '1 second' where key = k;
  r := public.shop_rate_limit_hit(k, 2, 60);
  if not (r->>'allowed')::boolean then raise exception 'FAIL: window did not reset after expiry'; end if;
  raise notice 'PASS durable rate limit: blocks over the limit, resets after the window';
end $$;

do $$
declare cid uuid; i int; ok boolean;
begin
  insert into public.shop_customers (email, password_hash, full_name)
  values ('lockout-' || gen_random_uuid() || '@example.com', 'x', 'Lockout test') returning id into cid;
  for i in 1..5 loop
    if not public.shop_login_attempt('customer', cid, 5, 15) then raise exception 'FAIL: attempt % refused', i; end if;
  end loop;
  if public.shop_login_attempt('customer', cid, 5, 15) then raise exception 'FAIL: 6th attempt allowed while locked'; end if;
  if not exists (select 1 from public.shop_customers where id = cid and locked_until > now() + interval '14 minutes') then
    raise exception 'FAIL: locked_until not set for 15 minutes';
  end if;
  update public.shop_customers set locked_until = now() - interval '1 second' where id = cid;
  if not public.shop_login_attempt('customer', cid, 5, 15) then raise exception 'FAIL: attempt refused after lock expired'; end if;
  delete from public.shop_customers where id = cid;
  raise notice 'PASS login lockout: 5 attempts, then locked; reopens after expiry';
end $$;

do $$
declare first uuid; second uuid;
begin
  delete from public.shop_admin_audit;
  delete from public.shop_admin_sessions;
  delete from public.shop_admins;
  first := public.shop_create_first_admin('Owner@Example.com', 'Owner', 'scrypt$x');
  if first is null then raise exception 'FAIL: first admin not created'; end if;
  second := public.shop_create_first_admin('attacker@example.com', 'Attacker', 'scrypt$y');
  if second is not null then raise exception 'FAIL: setup created a second admin'; end if;
  if (select count(*) from public.shop_admins) <> 1 then raise exception 'FAIL: admin count'; end if;
  if (select role from public.shop_admins where id = first) <> 'owner' then raise exception 'FAIL: first admin is not owner'; end if;
  raise notice 'PASS one-time admin setup: first succeeds, later attempts return null';
end $$;
reset role;
