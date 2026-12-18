-- TEST ONLY (run by scripts/test-sql.sh): Phase 7 product FAQs — RLS, no public access, one scope per question.
\set ON_ERROR_STOP on

do $$
declare n integer;
begin
  if not (select relrowsecurity from pg_class where oid = 'public.shop_faqs'::regclass) then raise exception 'FAIL: RLS is off on shop_faqs'; end if;
  select count(*) into n from pg_policies where schemaname = 'public' and tablename = 'shop_faqs';
  if n > 0 then raise exception 'FAIL: shop_faqs must have no policies (found %)', n; end if;
  raise notice 'PASS phase 7: RLS on shop_faqs, no public policies';
end $$;

set role service_role;
do $$
declare
  tag text := substr(gen_random_uuid()::text, 1, 8);
  p uuid; c uuid; ok boolean;
begin
  insert into public.shop_products (slug, name, status) values ('p7-' || tag, 'P7 Vase', 'active') returning id into p;
  insert into public.shop_categories (slug, name) values ('p7c-' || tag, 'P7 Category') returning id into c;
  insert into public.shop_faqs (product_id, topic, question, answer) values (p, 'care', 'How do I clean it?', 'Wipe with a damp cloth.');
  insert into public.shop_faqs (category_id, topic, question, answer) values (c, 'outdoor', 'Can I use it outdoors?', 'PETG and ASA, yes; PLA, best indoors.');
  begin
    insert into public.shop_faqs (product_id, category_id, question, answer) values (p, c, 'Both?', 'x');
    ok := false;
  exception when check_violation then ok := true; end;
  if not ok then raise exception 'FAIL: a question attached to a product and a category'; end if;
  begin
    insert into public.shop_faqs (question, answer) values ('None?', 'x');
    ok := false;
  exception when check_violation then ok := true; end;
  if not ok then raise exception 'FAIL: a question attached to nothing'; end if;
  begin
    insert into public.shop_faqs (product_id, topic, question, answer) values (p, 'weather', 'Q?', 'x');
    ok := false;
  exception when check_violation then ok := true; end;
  if not ok then raise exception 'FAIL: unknown topic accepted'; end if;
  delete from public.shop_products where id = p;
  if exists (select 1 from public.shop_faqs where product_id = p) then raise exception 'FAIL: product questions not removed with the product'; end if;
  raise notice 'PASS FAQs: one scope per question, topics checked, removed with their product';
end $$;
reset role;
