-- DBA-M05 правка 4: exercises.big_group (the catalogue filter by 8 big groups).
-- Runs after 010..180 against the seeded + imported catalogue (MoveKit,
-- free-exercise-db). Trainer 2 = 00000000-0000-0000-0000-000000000002.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

-- Main muscle decides; the other muscles stay in muscle_groups.
select tests.ok((select big_group = 'chest' and muscle_groups @> array['chest']
                   from public.exercises where owner_id is null and name = 'Жим лёжа'), 'Жим лёжа → Грудь');
select tests.ok((select big_group from public.exercises where source = 'movekit' and name = 'Длительный бег') = 'cardio',
  'MoveKit «Тип движения: кардио» → Кардио (not Ноги by its muscles)');
select tests.ok((select big_group from public.exercises where source = 'free-exercise-db' and name = 'Бег на дорожке') = 'cardio',
  'free-exercise-db «Тип: кардио» → Кардио');
select tests.ok(not exists (select 1 from public.exercises where name ~* 'в ходьбе' and big_group = 'cardio'),
  '«Выпады в ходьбе» are not cardio');
select tests.ok((select count(*) from public.exercises where big_group = 'cardio') >= 40, 'the catalogue has a cardio group');

-- Every big group except none is used, and only the 8 codes appear.
select tests.ok((select array_agg(distinct big_group order by big_group) from public.exercises where big_group is not null)
                = array['arms', 'back', 'cardio', 'chest', 'core', 'glutes', 'legs', 'shoulders'], 'only the 8 big groups');
select tests.ok(not exists (
  select 1 from public.exercises
   where big_group <> 'cardio' and big_group is distinct from (case
     when muscle_groups[1] in ('quads', 'hamstrings', 'adductors', 'calves') then 'legs'
     when muscle_groups[1] in ('back', 'lower_back', 'traps', 'neck') then 'back'
     when muscle_groups[1] in ('biceps', 'triceps', 'forearms') then 'arms'
     when muscle_groups[1] = 'abs' then 'core'
     else muscle_groups[1] end)), 'non-cardio rows follow their main muscle');
select tests.ok(not exists (select 1 from public.exercises where cardinality(muscle_groups) = 0 and big_group <> 'cardio'),
  'no main muscle → no group (unless cardio)');

-- An own exercise: the column follows its groups and its name.
select tests.login('00000000-0000-0000-0000-000000000002');
create temp table t_big as select (public.create_own_exercise('Моя тяга к поясу', null, null, null, array['back', 'biceps'])).id as id;
select tests.ok((select big_group from public.exercises where id = (select id from t_big)) = 'back', 'own exercise → Спина');
update public.exercises set muscle_groups = array['biceps'] where id = (select id from t_big);
select tests.ok((select big_group from public.exercises where id = (select id from t_big)) = 'arms', 'groups changed → Руки');
update public.exercises set muscle_groups = '{}' where id = (select id from t_big);
select tests.ok((select big_group from public.exercises where id = (select id from t_big)) is null, 'no groups → no big group');
select tests.ok((select (public.create_own_exercise('Бег трусцой', null, null, null, array['quads'])).big_group) = 'cardio',
  'own «Бег …» → Кардио by its name');
select tests.fails($$update public.exercises set big_group = 'legs' where id = (select id from t_big)$$, 'big_group cannot be written');

-- Favourites return the big group too.
select public.set_favorite_exercise((select id from t_big), true);
select tests.ok((select big_group is null from public.list_favorite_exercises() where id = (select id from t_big)),
  'list_favorite_exercises() returns big_group');
reset role;

\echo 'All big muscle group assertions passed'
