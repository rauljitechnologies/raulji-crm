#!/usr/bin/env bash
# Runs the finance tests on a throwaway PostgreSQL that is removed afterwards.
# Never touches the database in .env. Usage: npm run test:finance
# Optional: BASE_SQL=dump.sql uses that schema instead of the one in schema.prisma.
set -euo pipefail
cd "$(dirname "$0")/../.."
BIN=${PG_BIN:-/usr/lib/postgresql/16/bin}
PORT=${PG_TEST_PORT:-55439}
DIR=$(mktemp -d)
AS=(); if [ "$(id -u)" = 0 ]; then chown nobody "$DIR"; AS=(runuser -u nobody --); fi
cleanup() { (cd / && "${AS[@]}" "$BIN/pg_ctl" -D "$DIR/data" -m immediate stop >/dev/null 2>&1) || true; rm -rf "$DIR"; }
trap cleanup EXIT
(cd / && "${AS[@]}" "$BIN/initdb" -D "$DIR/data" -U test -A trust --no-sync >/dev/null
 "${AS[@]}" "$BIN/pg_ctl" -D "$DIR/data" -w -l "$DIR/log" -o "-p $PORT -k $DIR -c listen_addresses=127.0.0.1 -c fsync=off" start >/dev/null)
export DATABASE_URL="postgresql://test@127.0.0.1:$PORT/postgres" FINANCE_TEST_DB=1
SQL() { psql "$DATABASE_URL" -q -1 -v ON_ERROR_STOP=1 "$@"; }
if [ -n "${BASE_SQL:-}" ]; then SQL -f "$BASE_SQL" >/dev/null
else
  npx prisma migrate diff --from-empty --to-schema-datamodel prisma/schema.prisma --script > "$DIR/base.sql"
  SQL -f "$DIR/base.sql"
  # Drop the finance tables again so the real migration file is what gets tested
  SQL -c "SET client_min_messages=error; DO \$\$ DECLARE t text; BEGIN FOR t IN SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename LIKE 'fin\_%' LOOP EXECUTE format('DROP TABLE %I CASCADE', t); END LOOP; END \$\$"
fi
# A dump of the live structure already has the earlier migrations
[ -n "${BASE_SQL:-}" ] && grep -q 'fin_settings' "$BASE_SQL" || SQL -f prisma/migrations/add_finance_hub.sql
[ -n "${BASE_SQL:-}" ] && grep -q 'in_hub' "$BASE_SQL" || SQL -f prisma/migrations/add_finance_hub_companies.sql
SQL -f prisma/migrations/add_finance_hub_company_account.sql
[ -n "${BASE_SQL:-}" ] && grep -q 'fin_expenses' "$BASE_SQL" || SQL -f prisma/migrations/separate_finance_hub.sql
[ -n "${BASE_SQL:-}" ] && grep -q 'fin_share_rules_company_id_effective_from_idx' "$BASE_SQL" || SQL -f prisma/migrations/add_finance_member_contact.sql
[ -n "${BASE_SQL:-}" ] && sed -n '/CREATE TABLE public.fin_entries/,/);/p' "$BASE_SQL" | grep -q gst_amount || SQL -f prisma/migrations/add_finance_entry_gst.sql
[ -n "${BASE_SQL:-}" ] && grep -A40 'CREATE TABLE public.fin_entries' "$BASE_SQL" | grep -q tds_amount || SQL -f prisma/migrations/add_finance_entry_tds.sql
[ -n "${BASE_SQL:-}" ] && ! grep -q 'in_finance' "$BASE_SQL" && SQL -f prisma/migrations/add_invoice_in_finance.sql || true
# Each test file gets its own copy of the database, so they can run side by side
FILES=(tests/finance/*.test.js); PIDS=(); STATUS=0
for i in "${!FILES[@]}"; do psql "${DATABASE_URL%/*}/template1" -q -c "CREATE DATABASE t$i TEMPLATE postgres"; done
for i in "${!FILES[@]}"; do DATABASE_URL="${DATABASE_URL%/*}/t$i" node --test "${FILES[$i]}" > "$DIR/$i.log" 2>&1 & PIDS+=($!); done
for i in "${!FILES[@]}"; do wait "${PIDS[$i]}" || STATUS=1; cat "$DIR/$i.log"; done
exit $STATUS
