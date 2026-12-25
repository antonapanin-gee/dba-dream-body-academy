#!/usr/bin/env bash
# Local PostgreSQL 16 + Supabase Auth + PostgREST only. Run from repository root.
set -euo pipefail
umask 077
BIN=$(realpath "${PILOT_BIN:?Set PILOT_BIN to the directory containing auth, migrations and postgrest}")
unset HTTP_PROXY HTTPS_PROXY ALL_PROXY http_proxy https_proxy all_proxy
export NO_PROXY=127.0.0.1,localhost
work=$(mktemp -d /tmp/dba-pilot.XXXXXXXX)
cleanup(){
  for pid in ${rest_pid:-} ${auth_pid:-}; do kill "$pid" 2>/dev/null || :; wait "$pid" || :; done
  pg_ctl -D "$work/db" -m immediate -w stop >/dev/null 2>&1 || :
  rm -rf -- "$work"
}
trap cleanup EXIT
unset PGHOSTADDR PGSERVICE PGDATABASE PGOPTIONS PGPASSWORD PGPORT
export PGHOST="$work" PGUSER=postgres PGDATABASE=postgres
initdb -D "$work/db" -U postgres -A trust -E UTF8 --locale=C.UTF-8 >/dev/null
pg_ctl -D "$work/db" -o "-k $work -c listen_addresses='' -c wal_level=logical" -l "$work/pg.log" -w start >/dev/null
sql(){ psql -XqAt -v ON_ERROR_STOP=1 -h "$work" -U postgres -d postgres "$@"; }
sql -c 'create schema auth;'
read -r authport restport siteport < <(python3 - <<'PY'
import socket
ss=[socket.socket() for _ in range(3)]
for s in ss:s.bind(('127.0.0.1',0))
print(*[s.getsockname()[1] for s in ss])
PY
)
export PILOT_ORIGIN=http://127.0.0.1:$siteport PILOT_AUTH=http://127.0.0.1:$authport PILOT_REST=http://127.0.0.1:$restport
key=$(openssl rand -hex 32)
auth_cmd=(env -i PATH="$PATH" HOME="$work" GOTRUE_API_HOST=127.0.0.1 GOTRUE_API_PORT="$authport" API_EXTERNAL_URL="$PILOT_AUTH" GOTRUE_SITE_URL="$PILOT_ORIGIN" GOTRUE_DB_DRIVER=postgres GOTRUE_DB_DATABASE_URL="postgres://postgres@localhost/postgres?host=$work&sslmode=disable&search_path=auth" GOTRUE_DB_NAMESPACE=auth GOTRUE_DB_MIGRATIONS_PATH="$BIN/migrations" GOTRUE_JWT_SECRET="$key" GOTRUE_JWT_AUD=authenticated GOTRUE_JWT_DEFAULT_GROUP_NAME=authenticated GOTRUE_EXTERNAL_EMAIL_ENABLED=true GOTRUE_MAILER_AUTOCONFIRM=true GOTRUE_RATE_LIMIT_EMAIL_SENT=100 GOTRUE_RATE_LIMIT_SIGN_IN_SIGN_UP=200 "$BIN/auth")
"${auth_cmd[@]}" migrate >"$work/auth-migrate.log" 2>&1 || { echo "Auth migration failed" >&2; exit 1; }
"${auth_cmd[@]}" serve >"$work/auth.log" 2>&1 &
auth_pid=$!
ready(){ for i in {1..80};do kill -0 "$1" 2>/dev/null || return 1; if curl --noproxy '*' -fs "$2" >/dev/null; then return; fi; sleep .15; done; return 1; }
ready "$auth_pid" "$PILOT_AUTH/health" || { echo "Auth startup failed" >&2; exit 1; }
echo 'Auth ready'
export PGOPTIONS='-c client_min_messages=warning'
sed -e '/^create schema auth;/,/^-- Same semantics/c\grant usage on schema auth to anon, authenticated, service_role;' -e 's/^create function auth\./create or replace function auth./' supabase/tests/supabase_shim.sql | sql
for f in supabase/migrations/*.sql;do sql -1 -f "$f" >/dev/null;done
sql -1 -f supabase/seed.sql >/dev/null
test "$(sql -c "select count(*) from pg_class where relnamespace='public'::regnamespace and relkind='r' and not relrowsecurity")" = 0
echo "RLS OK, $(ls supabase/migrations/*.sql|wc -l) migrations"
env -i PATH="$PATH" PGRST_DB_URI="postgresql://authenticator@/postgres?host=$work" PGRST_SERVER_HOST=127.0.0.1 PGRST_SERVER_PORT="$restport" PGRST_DB_ANON_ROLE=anon PGRST_JWT_SECRET="$key" "$BIN/postgrest" >"$work/rest.log" 2>&1 &
rest_pid=$!
ready "$rest_pid" "$PILOT_REST/" || { echo "PostgREST startup failed" >&2; exit 1; }
echo 'PostgREST ready'
unset key auth_cmd
node scripts/e2e-m11-pilot.mjs
