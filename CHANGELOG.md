# Changelog

## Unreleased — security hardening

### Security
- **Critical:** privileged `shop_*` database functions could be executed by `anon`/`authenticated`
  through Supabase's default function privileges. `shop-schema.sql` now revokes them per signature
  and grants only `service_role`, and stops future functions inheriting the default grant.
  **Existing deployments must re-run `supabase/shop-schema.sql`** (or its final lock-down block) in
  the Supabase SQL Editor and confirm the verification query returns zero rows — see `SECURITY.md`.
- Rate limits and login lockout are now stored in Supabase (`shop_rate_limits`, `shop_login_attempt`)
  so they hold across serverless instances; in-memory limiting remains as a fallback. Login attempts
  are reserved atomically before the password is checked (max 5, then locked).
- `/shop/admin/setup` is refused once any admin exists, even if `SHOP_ADMIN_SETUP_TOKEN` is still set;
  the first owner is created atomically and the token comparison is timing-safe.
- Visitor IP is read from proxy-set headers only (`TRUSTED_IP_HEADER` to pin one).
- CSRF origin check moved to `src/shop/server/origin.ts`; a test now fails if any mutating shop API
  route skips it. `ALLOWED_ORIGINS` adds extra trusted origins.

### Fixed
- With `SHOP_HOST` set, `/api/cron/cleanup-uploads`, `/api/health` and `/api/revalidate` were
  rewritten into `/shop` and returned 404 on the shop domain; they now reach the main-site routes.

### Tests
- `npm run test:sql` — database grant, rate-limit, lockout and one-time-setup tests on a throwaway
  PostgreSQL. New unit tests for proxy routing, CSRF coverage, Razorpay webhook signatures,
  limits and setup.
