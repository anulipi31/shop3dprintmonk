-- ─────────────────────────────────────────────────────────────────────────────
-- TEST ONLY — makes a plain PostgreSQL behave like a fresh Supabase project for
-- the grant tests (scripts/test-sql.sh). Never run this on Supabase itself.
--   * the API roles anon / authenticated / service_role
--   * Supabase's default privileges: every new public table, sequence and
--     FUNCTION is granted to anon and authenticated (the root cause of the
--     shop_* function exposure)
--   * a minimal storage.buckets table used by the schema scripts
-- ─────────────────────────────────────────────────────────────────────────────
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end $$;

grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;

create schema if not exists storage;
create table if not exists storage.buckets (
  id text primary key, name text not null, public boolean default false,
  file_size_limit bigint, allowed_mime_types text[]
);
