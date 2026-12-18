-- TEST ONLY (run by scripts/test-sql.sh): partial cash on delivery ('cod_advance'),
-- executed as the server role.
\set ON_ERROR_STOP on
set role service_role;

do $$
declare oid uuid; r jsonb; o record; ok boolean;
begin
  insert into public.shop_orders (order_number, access_key, email, phone, customer_name, status, payment_status, payment_method,
                                  shipping_address, billing_address, shipping_method, subtotal, grand_total, advance_amount)
  values ('SO-TEST-PCOD-' || substr(gen_random_uuid()::text, 1, 8), 'k', 'pcod@example.com', '9999999999', 'Part COD',
          'pending_payment', 'pending', 'cod_advance', '{}', '{}', 'standard', 1099, 1099, 550)
  returning id into oid;

  -- Advance paid online: payment confirmed, balance still due in cash, not fully paid.
  r := public.shop_mark_order_paid(oid, 'order_pcod_' || oid, 'pay_pcod_1', 550, 'upi', '{}');
  if not (r->>'transitioned')::boolean or not coalesce((r->>'advance')::boolean, false) then raise exception 'FAIL advance result %', r; end if;
  select * into o from public.shop_orders where id = oid;
  if o.payment_status <> 'cod_pending' or o.status <> 'payment_confirmed' or o.paid_at is not null or o.needs_review then
    raise exception 'FAIL after advance: % % % %', o.payment_status, o.status, o.paid_at, o.needs_review;
  end if;

  -- A repeated webhook / verify call changes nothing.
  r := public.shop_mark_order_paid(oid, 'order_pcod_' || oid, 'pay_pcod_1', 550, 'upi', '{}');
  if (r->>'transitioned')::boolean then raise exception 'FAIL: advance applied twice'; end if;
  if (select count(*) from public.shop_order_events where order_id = oid) <> 1 then raise exception 'FAIL: duplicate history entry'; end if;
  raise notice 'PASS partial COD: advance marks cod_pending once, balance stays due';

  -- Wrong advance amount is flagged for review.
  update public.shop_orders set payment_status = 'pending', status = 'pending_payment' where id = oid;
  r := public.shop_mark_order_paid(oid, 'order_pcod_b_' || oid, 'pay_pcod_2', 500, 'upi', '{}');
  if not (select needs_review from public.shop_orders where id = oid) then raise exception 'FAIL: amount mismatch not flagged'; end if;
  raise notice 'PASS partial COD: advance amount mismatch is flagged for review';

  -- Constraints: advance only on cod_advance orders, never above the total.
  begin
    update public.shop_orders set advance_amount = 2000 where id = oid; ok := false;
  exception when check_violation then ok := true; end;
  if not ok then raise exception 'FAIL: advance above total accepted'; end if;
  begin
    update public.shop_orders set payment_method = 'razorpay' where id = oid; ok := false;
  exception when check_violation then ok := true; end;
  if not ok then raise exception 'FAIL: advance on a non-partial order accepted'; end if;
  begin
    update public.shop_orders set payment_method = 'cheque' where id = oid; ok := false;
  exception when check_violation then ok := true; end;
  if not ok then raise exception 'FAIL: unknown payment method accepted'; end if;
  raise notice 'PASS partial COD: payment method and advance constraints';

  delete from public.shop_order_events where order_id = oid;
  delete from public.shop_payments where order_id = oid;
  delete from public.shop_orders where id = oid;
end $$;
