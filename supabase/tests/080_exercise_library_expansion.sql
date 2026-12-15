-- DBA-M05 exercise library expansion (migrations 20261216090000 licence columns,
-- 20261216090100 free-exercise-db): counts equal scripts/exercise-import/report.json,
-- every row mapped and licensed, idempotent re-run, no overwrite of existing or
-- user data, RLS. Runs after 010..070 (users: 2 = trainer, 5 = other trainer).
-- The wger migration (20261216090200) is generated only from a wger snapshot;
-- its assertions are guarded so this file passes with or without it.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

-- Counts (report.json "sources", "total_global"). ----------------------------------------
select tests.ok((select count(*) from public.exercises where owner_id is null and source is null) = 18, 'seed rows unchanged: 18');
select tests.ok((select count(*) from public.exercises where source = 'movekit') = 679, 'MoveKit rows unchanged: 679');
select tests.ok((select count(*) from public.exercises where source = 'free-exercise-db') = 680, 'free-exercise-db rows imported: 680');
select tests.ok((select count(*) from public.exercises where owner_id is null and source not in ('movekit', 'free-exercise-db', 'wger')) = 0, 'no other sources');
select tests.ok((select count(*) from public.exercises where owner_id is null and source is distinct from 'wger') = 1377,
  'global catalogue without wger: 18 + 679 + 680 = 1377');

-- Muscle groups: every row mapped, coverage equals the report. ---------------------------
select tests.ok((select count(*) from public.exercises where owner_id is null and cardinality(muscle_groups) = 0) = 0,
  'every global exercise has a muscle group');
select tests.ok((select count(*) from public.exercises e where e.source = 'free-exercise-db'
  and exists (select 1 from unnest(e.muscle_groups) c where c not in (select code from public.muscle_groups))) = 0, 'only dictionary codes');
select tests.ok((select muscle_group is not null and muscle_group = (select string_agg(g.name_ru, ', ' order by a.pos)
    from unnest(e.muscle_groups) with ordinality a(c, pos) join public.muscle_groups g on g.code = a.c)
  from public.exercises e where source = 'free-exercise-db' and external_id = 'Barbell_Deadlift'), 'display text derived from the codes by the trigger');
select tests.ok((select muscle_groups = '{glutes}' from public.exercises where source = 'free-exercise-db' and external_id = 'Thigh_Abductor'),
  'abductors -> glutes (approved assumption)');
select tests.ok((select muscle_groups = '{back}' from public.exercises where source = 'free-exercise-db' and external_id = 'V-Bar_Pulldown'),
  'lats -> back');
with expected (code, main, any_group) as (values
  ('neck', 12, 12), ('traps', 29, 53), ('shoulders', 189, 209), ('chest', 123, 133), ('back', 135, 149),
  ('lower_back', 37, 40), ('biceps', 70, 71), ('triceps', 84, 93), ('forearms', 41, 44), ('abs', 151, 157),
  ('glutes', 114, 180), ('quads', 235, 278), ('hamstrings', 94, 116), ('adductors', 17, 24), ('calves', 46, 53)
), actual as (
  select g.code,
         count(e.id) filter (where e.muscle_groups[1] = g.code) as main,
         count(e.id) filter (where e.muscle_groups @> array[g.code]) as any_group
  from public.muscle_groups g
  left join public.exercises e on e.owner_id is null and e.source is distinct from 'wger'
  group by g.code
)
select tests.ok((select count(*) from expected x join actual a using (code) where a.main = x.main and a.any_group = x.any_group) = 15,
  'coverage per muscle group equals report.json');

-- Attribution and licence on every imported row. ---------------------------------------
select tests.ok((select count(*) from public.exercises where source is not null
  and (license is null or license_url is null or attribution is null or source_url is null or name_en is null or external_id is null)) = 0,
  'every imported row has licence, licence URL, attribution, source URL, English name and external id');
select tests.ok((select count(*) from public.exercises where source = 'free-exercise-db'
  and (license, license_url, attribution) is distinct from ('Unlicense', 'https://unlicense.org/', 'free-exercise-db (github.com/yuhonas/free-exercise-db)')) = 0,
  'free-exercise-db rows: Unlicense');
select tests.ok((select count(*) from public.exercises where source = 'free-exercise-db'
  and source_url not like 'https://github.com/yuhonas/free-exercise-db/blob/1970b4a8326c2e2f65d289aca7f9b7420fddf48e/exercises/%.json') = 0,
  'free-exercise-db source URL pinned to the imported commit');
select tests.ok((select count(*) from public.exercises where source = 'free-exercise-db' and description not like '%free-exercise-db (github.com/yuhonas/free-exercise-db), общественное достояние (Unlicense).') = 0,
  'attribution sentence in every free-exercise-db description');
select tests.ok((select count(*) from public.exercises where source = 'wger'
  and (license not in ('CC-BY-SA-3.0', 'CC-BY-SA-4.0', 'CC-BY-4.0', 'CC0-1.0') or attribution not like 'wger (wger.de)%')) = 0,
  'wger rows (if any): allowed licences, attributed');
select tests.ok((select count(*) from public.exercises where source in ('free-exercise-db', 'wger') and video_url is not null) = 0, 'no media imported');
select tests.ok((select count(*) from public.exercises where owner_id is null and source is null and license is not null) = 0, 'seed rows carry no licence');

-- Russian names: all Cyrillic, unique among global exercises. ---------------------------
select tests.ok((select count(*) from public.exercises where source = 'free-exercise-db' and name !~ '[А-Яа-яЁё]') = 0, 'every imported name is Russian');
select tests.ok((select count(*) from (select lower(name) from public.exercises where owner_id is null group by 1 having count(*) > 1) d) = 0,
  'no duplicate global names');
select tests.ok((select name from public.exercises where source = 'free-exercise-db' and external_id = 'Farmers_Walk') = 'Прогулка фермера', 'sample translation');

-- Licence constraint: a row without a source cannot claim a licence; the MoveKit
-- licence is filled in when the MoveKit import re-inserts a row.
select tests.fails($$insert into public.exercises (owner_id, name, license, license_url, attribution)
  values ('00000000-0000-0000-0000-000000000002', 'Моё с лицензией', 'CC0-1.0', 'https://creativecommons.org/publicdomain/zero/1.0/', 'я')$$,
  'own exercise cannot carry a licence');
select tests.fails($$insert into public.exercises (owner_id, source, external_id, name) values (null, 'free-exercise-db', 'X_no_license', 'Без лицензии')$$,
  'imported row without a licence refused');
select tests.fails($$update public.exercises set license = 'GPL-3.0' where source = 'free-exercise-db' and external_id = 'Farmers_Walk'$$,
  'licence outside the allow-list refused');
select tests.ok((select count(*) from public.exercises where source = 'movekit' and external_id = '1') = 1, 'MoveKit row 1 present');
delete from public.exercises where source = 'movekit' and external_id = '1'
  and not exists (select 1 from public.workout_template_exercises x where x.exercise_id = public.exercises.id)
  and not exists (select 1 from public.favorite_exercises f where f.exercise_id = public.exercises.id);
\ir ../migrations/20261212090100_movekit_exercises.sql
select tests.ok((select license = 'CC-BY-4.0' and attribution = 'MoveKit (movekit.com)' from public.exercises where source = 'movekit' and external_id = '1'),
  're-inserted MoveKit row gets its licence');
select tests.ok((select count(*) from public.exercises where source = 'movekit') = 679, 'MoveKit still 679 after its re-run');

-- Idempotent re-run that never overwrites existing or user data. -------------------------
update public.exercises set equipment = 'изменено' where owner_id is null and source is null and name = 'Жим лёжа';
update public.exercises set name = 'Испорчено', muscle_groups = array['neck'] where source = 'free-exercise-db' and external_id = 'Farmers_Walk';
insert into public.exercises (owner_id, name) values ('00000000-0000-0000-0000-000000000002', 'Ролик для пресса');
-- A global row (another source) already holding an imported name blocks that row.
delete from public.exercises where source = 'free-exercise-db' and external_id = 'Ab_Roller';
insert into public.exercises (owner_id, name, muscle_groups) values (null, 'Ролик для пресса', '{abs}');
\ir ../migrations/20261216090100_free_exercise_db_exercises.sql
select tests.ok((select count(*) from public.exercises where source = 'free-exercise-db') = 679, 're-run skips a row whose name another global exercise holds');
select tests.ok((select count(*) from public.exercises where owner_id is null and source is null and name = 'Ролик для пресса') = 1, 'that global row is untouched');
select tests.ok((select name from public.exercises where source = 'free-exercise-db' and external_id = 'Farmers_Walk') = 'Прогулка фермера',
  're-run restores a changed imported row');
select tests.ok((select muscle_groups <> '{neck}' from public.exercises where source = 'free-exercise-db' and external_id = 'Farmers_Walk'), 're-run restores the groups');
select tests.ok((select equipment = 'изменено' from public.exercises where owner_id is null and source is null and name = 'Жим лёжа'), 're-run does not touch seed rows');
select tests.ok((select count(*) from public.exercises where owner_id = '00000000-0000-0000-0000-000000000002' and name = 'Ролик для пресса' and source is null) = 1,
  're-run does not touch user rows');
delete from public.exercises where owner_id is null and source is null and name = 'Ролик для пресса';
\ir ../migrations/20261216090100_free_exercise_db_exercises.sql
select tests.ok((select count(*) from public.exercises where source = 'free-exercise-db') = 680, 'second re-run is complete again: 680');
\ir ../migrations/20261216090100_free_exercise_db_exercises.sql
select tests.ok((select count(*) from public.exercises where source = 'free-exercise-db') = 680, 'third re-run adds nothing');
update public.exercises set equipment = 'штанга' where owner_id is null and source is null and name = 'Жим лёжа';

-- RLS: imported rows are read-only for users and visible to every signed-in user. --------
select tests.login('00000000-0000-0000-0000-000000000002');
update public.exercises set name = 'hacked' where source = 'free-exercise-db' and external_id = 'Farmers_Walk';
select tests.fails($$insert into public.exercises (owner_id, name, source, external_id) values (auth.uid(), 'X', 'free-exercise-db', 'Zzz')$$,
  'user rows cannot carry a source key');
select tests.ok(tests.count_rows($$select 1 from public.exercises where source = 'free-exercise-db'$$) = 680, 'trainer reads all imported rows');
select tests.ok(tests.count_rows($$select 1 from public.exercises where muscle_groups @> array['adductors'] and owner_id is null$$) = 24,
  'group filter over the expanded catalogue');
delete from public.exercises where owner_id = auth.uid() and name = 'Ролик для пресса';
reset role;
select tests.ok((select name from public.exercises where source = 'free-exercise-db' and external_id = 'Farmers_Walk') = 'Прогулка фермера',
  'imported row unchanged after a user update attempt');
select tests.login('00000000-0000-0000-0000-000000000005');
select tests.ok(tests.count_rows($$select 1 from public.exercises where source = 'free-exercise-db'$$) = 680, 'another trainer reads them too');
reset role;

\echo 'All exercise-library expansion assertions passed'
