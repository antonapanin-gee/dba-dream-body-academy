#!/usr/bin/env bash
# PostToolUse hook (.claude/settings.json): after Claude edits a migration, a SQL test,
# the seed or the test shim, run the whole SQL suite (scripts/validate-sql.sh: all
# migrations + seed + RLS tests on a throwaway local PostgreSQL, no network, no secrets).
#   * other files            -> nothing, exit 0;
#   * tests pass             -> a one-line note for Claude, exit 0;
#   * tests fail             -> the tail of the output on stderr, exit 2 (Claude sees it
#                               and must fix the migration before going on);
#   * no PostgreSQL binaries -> a note that the tests were NOT run, exit 0.
set -uo pipefail

ROOT="${CLAUDE_PROJECT_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)}"
input="$(cat)"
file="$(printf '%s' "$input" | node -e '
  let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => {
    try { const j = JSON.parse(s); process.stdout.write(String((j.tool_input || {}).file_path || "")); } catch { /* not JSON */ }
  });')"

case "$file" in
  */supabase/migrations/*.sql|supabase/migrations/*.sql) ;;
  */supabase/tests/*.sql|supabase/tests/*.sql) ;;
  */supabase/seed.sql|supabase/seed.sql) ;;
  *) exit 0 ;;
esac

note() {
  node -e 'process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: process.argv[1] } }))' "$1"
}

if ! command -v initdb >/dev/null 2>&1 && ! ls -d /usr/lib/postgresql/*/bin >/dev/null 2>&1; then
  note "SQL-тесты НЕ запущены: в этой среде нет PostgreSQL (initdb). Запустите npm run test:sql там, где он есть, или дождитесь CI."
  exit 0
fi

# One run at a time: validate-sql.sh uses a fixed local port.
exec 9>"${TMPDIR:-/tmp}/dba-sql-tests.lock"
command -v flock >/dev/null 2>&1 && flock 9

log="$(mktemp)"
trap 'rm -f "$log"' EXIT
if bash "$ROOT/scripts/validate-sql.sh" >"$log" 2>&1; then
  note "SQL-тесты прошли после правки $(basename "$file"): $(grep -c '^==> ' "$log") шагов, $(tail -1 "$log")"
  exit 0
fi
{
  echo "SQL-тесты упали после правки $(basename "$file") (scripts/validate-sql.sh). Последние строки:"
  tail -40 "$log"
} >&2
exit 2
