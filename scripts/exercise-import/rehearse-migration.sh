#!/usr/bin/env bash
# DBA-M05 exercise-library expansion: migration rehearsal on a COPY (throwaway
# local PostgreSQL, no network, no credentials, never the live project).
#
#   bash scripts/exercise-import/rehearse-migration.sh
#
# 1. Builds the "before" database: every migration older than 20261216 + seed.sql.
# 2. Adds user data that points at the existing catalogue: a trainer with an own
#    exercise, favourites and a saved workout using seed and MoveKit exercises.
# 3. Fingerprints every pre-existing exercises row (all columns that existed
#    before) plus favourites and workout items.
# 4. Applies the new migrations (20261216*), checks the fingerprints are
#    unchanged and the counts equal scripts/exercise-import/report.json, then
#    re-applies the generated import migrations and checks nothing changed.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
PGBIN="${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}"
if [[ -z "${PGBIN}" || ! -x "${PGBIN}/initdb" ]]; then PGBIN="$(dirname "$(command -v initdb)")"; fi
WORK="$(mktemp -d)"
PORT="${PGPORT_TEST:-55433}"
RUN_AS=()
if [[ "$(id -u)" == "0" ]]; then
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
Q() { "${PSQL[@]}" -At -c "$1"; }

"${PSQL[@]}" -f "${ROOT}/supabase/tests/supabase_shim.sql" >/dev/null
NEW=()
for f in "${ROOT}"/supabase/migrations/*.sql; do
  if [[ "$(basename "$f")" < "20261216" ]]; then "${PSQL[@]}" -1 -f "$f" 2>/dev/null; else NEW+=("$f"); fi
done
"${PSQL[@]}" -1 -f "${ROOT}/supabase/seed.sql"
echo "==> before: $(Q "select count(*) from public.exercises where owner_id is null") global exercises"

"${PSQL[@]}" -1 <<'SQL'
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000000a1', 'rehearsal-trainer@test.local', '{"account_role":"trainer","full_name":"Тренер"}');
insert into public.exercises (owner_id, name, muscle_groups, default_sets, default_reps)
  values ('00000000-0000-0000-0000-0000000000a1', 'Моё упражнение', '{chest}', 4, 8),
         ('00000000-0000-0000-0000-0000000000a1', 'Прогулка фермера', '{forearms}', 3, 1);   -- same name as a new free-exercise-db row
insert into public.favorite_exercises (owner_id, exercise_id)
  select '00000000-0000-0000-0000-0000000000a1', id from public.exercises
  where (owner_id is null and (name = 'Жим лёжа' or (source = 'movekit' and external_id in ('1', '220', '587')))) or name = 'Моё упражнение';
insert into public.workout_templates (id, owner_id, title)
  values ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-0000000000a1', 'Репетиция');
insert into public.workout_template_exercises (template_id, exercise_id, position)
  select '00000000-0000-0000-0000-0000000000b1', id, row_number() over (order by name)
  from public.exercises where (owner_id is null and (name in ('Жим лёжа', 'Приседания со штангой') or (source = 'movekit' and external_id in ('5', '220'))))
     or name = 'Моё упражнение';
SQL

FP="select md5(string_agg(concat_ws('|', id, owner_id, name, muscle_group, muscle_groups::text, equipment, description, video_url,
      is_archived, source, external_id, name_en, source_url, default_sets, default_reps, default_notes, created_at), E'\n' order by id))
    from public.exercises"
FP_REFS="select md5(coalesce((select string_agg(owner_id || ':' || exercise_id, ',' order by owner_id, exercise_id) from public.favorite_exercises), '')
    || (select string_agg(template_id || ':' || exercise_id || ':' || position, ',' order by template_id, position) from public.workout_template_exercises))"
BEFORE_EX="$(Q "${FP}")"; BEFORE_REFS="$(Q "${FP_REFS}")"; BEFORE_IDS="$(Q "select count(*) from public.exercises")"
Q "create table public.rehearsal_before as select id from public.exercises; alter table public.rehearsal_before enable row level security;" >/dev/null

for f in "${NEW[@]}"; do echo "==> apply $(basename "$f")"; "${PSQL[@]}" -1 -f "$f"; done

AFTER_EX="$(Q "${FP/from public.exercises/from public.exercises where id in (select id from public.rehearsal_before)}")"
AFTER_REFS="$(Q "${FP_REFS}")"
[[ "${BEFORE_EX}" == "${AFTER_EX}" ]] || { echo "FAIL: pre-existing exercise rows changed" >&2; exit 1; }
[[ "${BEFORE_REFS}" == "${AFTER_REFS}" ]] || { echo "FAIL: favourites / workout items changed" >&2; exit 1; }
echo "OK: all ${BEFORE_IDS} pre-existing exercise rows, favourites and workout items unchanged (fingerprint ${BEFORE_EX:0:12})"

EXPECTED_FEDB="$(node -e "console.log(require('${ROOT}/scripts/exercise-import/report.json').sources['free-exercise-db'].imported)")"
EXPECTED_TOTAL="$(node -e "const r=require('${ROOT}/scripts/exercise-import/report.json');console.log(r.total_global)")"
GOT_FEDB="$(Q "select count(*) from public.exercises where source = 'free-exercise-db'")"
GOT_TOTAL="$(Q "select count(*) from public.exercises where owner_id is null")"
[[ "${GOT_FEDB}" == "${EXPECTED_FEDB}" && "${GOT_TOTAL}" == "${EXPECTED_TOTAL}" ]] \
  || { echo "FAIL: counts ${GOT_FEDB}/${GOT_TOTAL} != report ${EXPECTED_FEDB}/${EXPECTED_TOTAL}" >&2; exit 1; }
echo "OK: free-exercise-db ${GOT_FEDB}, global total ${GOT_TOTAL} (= report.json)"
echo "    MoveKit rows licensed: $(Q "select count(*) from public.exercises where source = 'movekit' and license = 'CC-BY-4.0'")/679"
echo "    global rows without a muscle group: $(Q "select count(*) from public.exercises where owner_id is null and cardinality(muscle_groups) = 0")"
echo "    trainer's own «Прогулка фермера» kept: $(Q "select count(*) from public.exercises where owner_id is not null and name = 'Прогулка фермера'")"

FULL="$(Q "select md5(string_agg(t::text, E'\n' order by t.id)) from public.exercises t")"
for f in "${NEW[@]}"; do
  [[ "$(basename "$f")" == *_exercise_license.sql ]] && continue
  echo "==> re-apply $(basename "$f")"; "${PSQL[@]}" -1 -f "$f"
done
[[ "$(Q "select md5(string_agg(t::text, E'\n' order by t.id)) from public.exercises t")" == "${FULL}" ]] \
  || { echo "FAIL: re-applying the import changed rows" >&2; exit 1; }
echo "OK: re-applying the generated import migrations changes nothing"
echo "REHEARSAL PASSED"
