-- MoveKit catalogue import (migration 20261212090100): counts, attribution
-- fields, idempotent re-run, no overwrite of existing/user data, RLS.
-- Runs after 010 (reuses its tests.* helpers and users).
\set ON_ERROR_STOP 1
set client_min_messages = warning;

select tests.ok((select count(*) from public.exercises where source = 'movekit') = 679, 'MoveKit rows imported: 679');
select tests.ok((select count(*) from public.exercises where owner_id is null and source is null) = 18, 'seeded global exercises intact: 18');
select tests.ok((select count(*) from public.exercises where owner_id is null and (source is null or source = 'movekit')) = 697, 'seed + MoveKit catalogue: 18 seeded + 679 MoveKit (other sources: test 080)');
select tests.ok((select count(*) from public.exercises where source = 'movekit' and (name_en is null or source_url is null or external_id is null)) = 0, 'every MoveKit row keeps external id, English name and attribution link');
select tests.ok((select count(*) from public.exercises where source = 'movekit' and name ~ '[А-Яа-яЁё]') = 677, '677 Russian names');
select tests.ok((select name from public.exercises where source = 'movekit' and external_id = '589') = 'Приземление с двух ног на одну', 'sample translation');
select tests.ok((select count(*) from public.exercises where source = 'movekit' and description not like '%MoveKit (movekit.com), CC BY 4.0%') = 0, 'attribution in every description');
select tests.ok((select count(*) from public.exercises where source = 'movekit' and video_url is not null) = 0, 'no MoveKit media URLs imported');
select tests.ok((select count(*) from public.exercises where source = 'movekit' and (license, license_url, attribution) is distinct from ('CC-BY-4.0', 'https://creativecommons.org/licenses/by/4.0/', 'MoveKit (movekit.com)')) = 0, 'every MoveKit row carries CC BY 4.0 (migration 20261216090000)');
select tests.ok((select count(*) from public.foods where owner_id is null) = 14, 'foods untouched: 14');

-- Existing data is never overwritten: change a seeded row and add a user's own
-- exercise with a MoveKit name, then re-run the import.
update public.exercises set muscle_group = 'ноги (изменено)' where owner_id is null and name = 'Приседания со штангой';
insert into public.exercises (owner_id, name) values ('00000000-0000-0000-0000-000000000002', 'Приземление с двух ног на одну');
\ir ../migrations/20261212090100_movekit_exercises.sql
select tests.ok((select count(*) from public.exercises where source = 'movekit') = 679, 're-run is idempotent (still 679)');
select tests.ok((select count(*) from public.exercises where owner_id is null and (source is null or source = 'movekit')) = 697, 're-run adds no duplicates');
select tests.ok((select muscle_group from public.exercises where owner_id is null and name = 'Приседания со штангой') = 'ноги (изменено)', 're-run does not touch seeded rows');
select tests.ok((select count(*) from public.exercises where owner_id = '00000000-0000-0000-0000-000000000002' and name = 'Приземление с двух ног на одну' and source is null) = 1, 're-run does not touch user rows');
-- Unknown text clears the muscle-group codes (DBA-M05 trigger); restore them.
select tests.ok((select muscle_groups = '{}' from public.exercises where owner_id is null and name = 'Приседания со штангой'), 'unmappable text leaves the row without a muscle group');
update public.exercises set muscle_groups = '{quads,glutes}' where owner_id is null and name = 'Приседания со штангой';
select tests.ok((select muscle_group = 'Квадрицепс, Ягодицы' from public.exercises where owner_id is null and name = 'Приседания со штангой'), 'restored codes rewrite the display text');
select tests.ok((select count(*) from public.exercises where source = 'movekit' and cardinality(muscle_groups) = 0) = 0, 're-run keeps a muscle group on every MoveKit row');

-- Users cannot claim or block a catalogue key, and see the whole catalogue.
select tests.login('00000000-0000-0000-0000-000000000002');
select tests.fails($$insert into public.exercises (owner_id, name, source, external_id) values (auth.uid(), 'X', 'movekit', '999999')$$, 'user rows cannot carry a source key');
select tests.fails($$update public.exercises set name = 'hacked' where source = 'movekit' and external_id = '1' returning 1/0$$, 'MoveKit rows are read-only for users');
select tests.ok(tests.count_rows($$select 1 from public.exercises where owner_id is null and (source is null or source = 'movekit')$$) = 697, 'trainer reads all 697 seed + MoveKit exercises');
reset role;
select tests.ok((select name from public.exercises where source = 'movekit' and external_id = '1') <> 'hacked', 'MoveKit row unchanged after user attempt');
delete from public.exercises where owner_id = '00000000-0000-0000-0000-000000000002' and name = 'Приземление с двух ног на одну';

\echo 'All MoveKit catalogue assertions passed'
