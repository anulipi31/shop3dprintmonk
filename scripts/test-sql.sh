#!/usr/bin/env bash
# Database security test: runs the real SQL scripts on a throwaway PostgreSQL
# that mimics a fresh Supabase project, then asserts no shop_* function is
# executable by PUBLIC/anon/authenticated while service_role can run the shop.
#
#   npm run test:sql                        # starts a temporary local PostgreSQL 15+ (needs initdb/pg_ctl/psql)
#   TEST_DATABASE_URL=postgres://… npm run test:sql   # or use an existing server (creates/drops its own test DBs)
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SQL="$ROOT/supabase"
RUN_AS=()
CLEANUP=""

if [[ -z "${TEST_DATABASE_URL:-}" ]]; then
  BIN="$(pg_config --bindir 2>/dev/null || true)"
  [[ -x "$BIN/initdb" ]] || BIN="$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)"
  [[ -x "${BIN:-}/initdb" ]] || { echo "PostgreSQL server binaries not found — install PostgreSQL or set TEST_DATABASE_URL"; exit 1; }
  TMP="$(mktemp -d)"; chmod 755 "$TMP"
  PORT=$((40000 + RANDOM % 20000))
  if [[ "$(id -u)" == "0" ]]; then chown -R postgres "$TMP"; RUN_AS=(su postgres -s /bin/bash -c); fi
  run() { if ((${#RUN_AS[@]})); then "${RUN_AS[@]}" "$*"; else bash -c "$*"; fi; }
  run "'$BIN/initdb' -D '$TMP/data' -U postgres --auth=trust >/dev/null"
  run "'$BIN/pg_ctl' -D '$TMP/data' -o \"-p $PORT -k $TMP -c listen_addresses=''\" -l '$TMP/log' -w start >/dev/null"
  CLEANUP="run \"'$BIN/pg_ctl' -D '$TMP/data' -m fast stop >/dev/null\"; rm -rf '$TMP'"
  trap 'eval "$CLEANUP"' EXIT
  BASE="postgresql://postgres@/postgres?host=$TMP&port=$PORT"
  dburl() { echo "postgresql://postgres@/$1?host=$TMP&port=$PORT"; }
else
  BASE="$TEST_DATABASE_URL"
  dburl() { python3 -c 'import sys,urllib.parse as u; p=u.urlparse(sys.argv[1]); print(p._replace(path="/"+sys.argv[2]).geturl())' "$BASE" "$1"; }
fi

psql_q() { psql "$@" -v ON_ERROR_STOP=1 -q -X; }
fresh_db() { psql_q "$BASE" -c "drop database if exists $1" -c "create database $1" >/dev/null 2>&1; }
apply() { local db="$1"; shift; for f in "$@"; do PGOPTIONS="-c client_min_messages=warning" psql_q "$(dburl "$db")" -f "$SQL/$f" >/dev/null || { echo "✗ $f failed on $db"; exit 1; }; done; }

echo "▸ Fresh project: schema.sql → seed.sql → shop-schema.sql → shop-seed.sql"
fresh_db grants_fresh
apply grants_fresh tests/supabase-bootstrap.sql schema.sql seed.sql shop-schema.sql shop-seed.sql
psql_q "$(dburl grants_fresh)" -f "$SQL/tests/grants.test.sql" 2>&1 | sed -n 's/.*NOTICE:  /  ✓ /p'
psql_q "$(dburl grants_fresh)" -f "$SQL/tests/limits.test.sql" 2>&1 | sed -n 's/.*NOTICE:  /  ✓ /p'
psql_q "$(dburl grants_fresh)" -f "$SQL/tests/partial-cod.test.sql" 2>&1 | sed -n 's/.*NOTICE:  /  ✓ /p'
psql_q "$(dburl grants_fresh)" -f "$SQL/tests/discovery.test.sql" 2>&1 | sed -n 's/.*NOTICE:  /  ✓ /p'
psql_q "$(dburl grants_fresh)" -f "$SQL/tests/custom-print.test.sql" 2>&1 | sed -n 's/.*NOTICE:  /  ✓ /p'
psql_q "$(dburl grants_fresh)" -f "$SQL/tests/phase3.test.sql" 2>&1 | sed -n 's/.*NOTICE:  /  ✓ /p'
psql_q "$(dburl grants_fresh)" -f "$SQL/tests/phase4.test.sql" 2>&1 | sed -n 's/.*NOTICE:  /  ✓ /p'
psql_q "$(dburl grants_fresh)" -f "$SQL/tests/phase5.test.sql" 2>&1 | sed -n 's/.*NOTICE:  /  ✓ /p'
psql_q "$(dburl grants_fresh)" -f "$SQL/tests/phase6.test.sql" 2>&1 | sed -n 's/.*NOTICE:  /  ✓ /p'
psql_q "$(dburl grants_fresh)" -f "$SQL/tests/phase7.test.sql" 2>&1 | sed -n 's/.*NOTICE:  /  ✓ /p'
psql_q "$(dburl grants_fresh)" -f "$SQL/tests/phase8.test.sql" 2>&1 | sed -n 's/.*NOTICE:  /  ✓ /p'
psql_q "$(dburl grants_fresh)" -f "$SQL/tests/social.test.sql" 2>&1 | sed -n 's/.*NOTICE:  /  ✓ /p'
psql_q "$(dburl grants_fresh)" -f "$SQL/tests/guest-orders.test.sql" 2>&1 | sed -n 's/.*NOTICE:  /  ✓ /p'
psql_q "$(dburl grants_fresh)" -f "$SQL/tests/remember-address.test.sql" 2>&1 | sed -n 's/.*NOTICE:  /  ✓ /p'

echo "▸ Existing project with the old, unsafe grants: re-running shop-schema.sql must repair it"
fresh_db grants_repair
apply grants_repair tests/supabase-bootstrap.sql schema.sql seed.sql shop-schema.sql shop-seed.sql
psql_q "$(dburl grants_repair)" -c "do \$\$ declare f regprocedure; begin
  for f in select oid::regprocedure from pg_proc where pronamespace='public'::regnamespace and proname like 'shop\_%' loop
    execute format('grant execute on function %s to public, anon, authenticated', f); end loop; end \$\$;" >/dev/null
apply grants_repair shop-schema.sql
psql_q "$(dburl grants_repair)" -f "$SQL/tests/grants.test.sql" 2>&1 | sed -n 's/.*NOTICE:  /  ✓ /p'
psql_q "$(dburl grants_repair)" -f "$SQL/tests/partial-cod.test.sql" 2>&1 | sed -n 's/.*NOTICE:  /  ✓ /p'
psql_q "$(dburl grants_repair)" -f "$SQL/tests/discovery.test.sql" 2>&1 | sed -n 's/.*NOTICE:  /  ✓ /p'
psql_q "$(dburl grants_repair)" -f "$SQL/tests/custom-print.test.sql" 2>&1 | sed -n 's/.*NOTICE:  /  ✓ /p'
psql_q "$(dburl grants_repair)" -f "$SQL/tests/phase3.test.sql" 2>&1 | sed -n 's/.*NOTICE:  /  ✓ /p'
psql_q "$(dburl grants_repair)" -f "$SQL/tests/phase4.test.sql" 2>&1 | sed -n 's/.*NOTICE:  /  ✓ /p'
psql_q "$(dburl grants_repair)" -f "$SQL/tests/phase5.test.sql" 2>&1 | sed -n 's/.*NOTICE:  /  ✓ /p'
psql_q "$(dburl grants_repair)" -f "$SQL/tests/phase6.test.sql" 2>&1 | sed -n 's/.*NOTICE:  /  ✓ /p'
psql_q "$(dburl grants_repair)" -f "$SQL/tests/phase7.test.sql" 2>&1 | sed -n 's/.*NOTICE:  /  ✓ /p'
psql_q "$(dburl grants_repair)" -f "$SQL/tests/phase8.test.sql" 2>&1 | sed -n 's/.*NOTICE:  /  ✓ /p'
psql_q "$(dburl grants_repair)" -f "$SQL/tests/social.test.sql" 2>&1 | sed -n 's/.*NOTICE:  /  ✓ /p'
psql_q "$(dburl grants_repair)" -f "$SQL/tests/guest-orders.test.sql" 2>&1 | sed -n 's/.*NOTICE:  /  ✓ /p'
psql_q "$(dburl grants_repair)" -f "$SQL/tests/remember-address.test.sql" 2>&1 | sed -n 's/.*NOTICE:  /  ✓ /p'

psql_q "$BASE" -c "drop database grants_fresh" -c "drop database grants_repair" >/dev/null 2>&1 || true
echo "✔ SQL grant tests passed"
