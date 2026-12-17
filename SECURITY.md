# Security

## Reporting a vulnerability

Please email the shop owner (see the contact page) rather than opening a public issue.

## Advisory 2026-12 — shop database functions callable with the public key

**Severity:** critical · **Fixed in:** `supabase/shop-schema.sql` (this release)

### What happened

The shop's privileged `SECURITY DEFINER` functions (`shop_place_order`, `shop_mark_order_paid`,
`shop_release_order_stock`, `shop_adjust_stock`, `shop_assign_invoice_number`, `shop_dashboard`,
`shop_catalog`, plus helpers) were revoked from `PUBLIC` only. Supabase's default privileges also
grant `EXECUTE` on every new function in `public` directly to the `anon` and `authenticated` roles,
so anyone holding the publishable/anon key — which is public by design — could call them through
`POST /rest/v1/rpc/<name>`: read dashboard figures, mark orders paid, change stock or create orders.

The website itself never called these functions with the public key (it only uses the service-role
key on the server), so normal use was not affected — the exposure was through the Supabase REST API
directly.

### The fix

`supabase/shop-schema.sql` now:

1. stops Supabase's default privileges granting `EXECUTE` to `anon` / `authenticated` / `PUBLIC` on
   new functions in `public` (top of the file), and
2. ends with a block that, for **every** `public.shop_*` function signature, revokes `EXECUTE` from
   `PUBLIC`, `anon` and `authenticated` and grants it to `service_role` only.

Both are idempotent. `supabase/schema.sql` (main site) received the same treatment for its trigger
functions. `npm run test:sql` checks this on a database that mimics a fresh Supabase project.

### ⚠️ Existing deployments must act

The fix only takes effect in your database once the SQL runs. In **Supabase → SQL Editor**, re-run
the whole of `supabase/shop-schema.sql` (safe on a live database — it does not touch data), or at
minimum its final "Lock down shop functions" block. Then check — this must return **zero rows**:

```sql
select p.proname, rp.grantee
from pg_proc p
join information_schema.routine_privileges rp
  on rp.routine_schema = 'public' and rp.routine_name = p.proname
where p.pronamespace = 'public'::regnamespace
  and p.proname like 'shop_%'
  and rp.privilege_type = 'EXECUTE'
  and rp.grantee in ('PUBLIC','anon','authenticated');
```

And from outside (publishable key, not the service-role key) — expect `401`/`403` with code `42501`:

```bash
curl -i -X POST "https://YOUR-PROJECT.supabase.co/rest/v1/rpc/shop_dashboard" -H "apikey: YOUR_PUBLISHABLE_KEY" -H "Content-Type: application/json" -d '{"p_from":"2020-01-01","p_to":"2030-01-01"}'
```

If you suspect the functions were abused before the fix, review `shop_orders` (unexpected `paid`
status without a matching Razorpay payment), `shop_stock_movements` and `shop_admin_audit`.
