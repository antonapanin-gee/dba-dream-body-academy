#!/usr/bin/env bash
# Applies supabase/migrations + seed + RLS tests to a throwaway local
# PostgreSQL cluster (no Docker, no network, no credentials needed).
# Requires PostgreSQL >= 15 server binaries (initdb, pg_ctl) and psql.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PGBIN="${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}"
if [[ -z "${PGBIN}" || ! -x "${PGBIN}/initdb" ]]; then
  PGBIN="$(dirname "$(command -v initdb)")"
fi

WORK="$(mktemp -d)"
PORT="${PGPORT_TEST:-55432}"
RUN_AS=()
if [[ "$(id -u)" == "0" ]]; then
  # initdb refuses to run as root; use the postgres OS user when available.
  id postgres >/dev/null 2>&1 || useradd -r -m postgres
  chown -R postgres "${WORK}"
  RUN_AS=(runuser -u postgres --)
fi

cleanup() {
  "${RUN_AS[@]}" "${PGBIN}/pg_ctl" -D "${WORK}/data" -m immediate stop >/dev/null 2>&1 || true
  rm -rf "${WORK}"
}
trap cleanup EXIT

"${RUN_AS[@]}" "${PGBIN}/initdb" -D "${WORK}/data" -U postgres -A trust -E UTF8 --locale=C.UTF-8 >/dev/null
"${RUN_AS[@]}" "${PGBIN}/pg_ctl" -D "${WORK}/data" -o "-p ${PORT} -k ${WORK} -c listen_addresses='' -c wal_level=logical" -w start >/dev/null

PSQL=(psql -X -q -v ON_ERROR_STOP=1 -h "${WORK}" -p "${PORT}" -U postgres -d postgres)

echo "==> Supabase compatibility shim"
"${PSQL[@]}" -f "${ROOT}/supabase/tests/supabase_shim.sql"

for f in "${ROOT}"/supabase/migrations/*.sql; do
  echo "==> migration $(basename "$f")"
  "${PSQL[@]}" -1 -f "$f"
done

echo "==> seed.sql"
"${PSQL[@]}" -1 -f "${ROOT}/supabase/seed.sql"

for f in "${ROOT}"/supabase/tests/[0-9]*_*.sql; do
  echo "==> test $(basename "$f")"
  "${PSQL[@]}" -o /dev/null -f "$f"
done

echo "==> test (generated) send-invite payload -> issue_client_invitation"
node "${ROOT}/scripts/sql-invite-payload-test.mjs" | "${PSQL[@]}" -o /dev/null -f -

echo "==> RLS coverage: every public table must have RLS enabled"
missing="$("${PSQL[@]}" -At -c "select string_agg(c.relname, ', ') from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity")"
if [[ -n "${missing}" ]]; then
  echo "Tables without RLS: ${missing}" >&2
  exit 1
fi

echo "OK: migrations, seed and SQL tests passed"
