-- «Избранные упражнения»: favorite_exercises, set_favorite_exercise,
-- list_favorite_exercises (sorted by use), build_workout_from_exercises.
-- Runs after 010..040 (users: 2 = trainer, 3 = client of 2, 5 = other trainer).
\set ON_ERROR_STOP 1
set client_min_messages = warning;

create temp table t_fav (k text primary key, id uuid);
grant select, insert on t_fav to authenticated, anon;
insert into t_fav values
  ('bench', (select id from public.exercises where owner_id is null and name = 'Жим лёжа')),
  ('mk',    (select id from public.exercises where source = 'movekit' and external_id = '327'));
select tests.ok((select count(id) from t_fav) = 2, 'fixture exercises exist');

-- Former draft items become favourites (same statement as the migration).
select tests.login('00000000-0000-0000-0000-000000000005');
select public.add_exercise_to_draft_workout((select id from t_fav where k = 'bench'));
reset role;
insert into public.favorite_exercises (owner_id, exercise_id, created_at)
select t.owner_id, x.exercise_id, min(t.created_at)
from public.workout_templates t
join public.workout_template_exercises x on x.template_id = t.id
join public.profiles p on p.id = t.owner_id and p.account_role = 'trainer'
where t.is_draft
group by t.owner_id, x.exercise_id
on conflict do nothing;
select tests.ok(exists (select 1 from public.favorite_exercises where owner_id = '00000000-0000-0000-0000-000000000005'
  and exercise_id = (select id from t_fav where k = 'bench')), 'draft item carried over into favourites');
delete from public.workout_templates where is_draft;

select tests.login('00000000-0000-0000-0000-000000000002');
insert into t_fav select 'own', (public.create_own_exercise('Мой фаворит', 4, 12, 'медленно')).id;
-- Real use: «Мой фаворит» placed in 2 saved workouts, «Жим лёжа» in 1, the MoveKit one in none.
select public.build_workout_from_exercises('Fav A', array[(select id from t_fav where k = 'own'), (select id from t_fav where k = 'bench')]);
select public.build_workout_from_exercises('Fav B', array[(select id from t_fav where k = 'own')]);
select tests.ok(tests.count_rows('select 1 from public.favorite_exercises') = 0, 'trainer 2 starts with no favourites and cannot see trainer 5''s');
select tests.ok((public.set_favorite_exercise((select id from t_fav where k = 'mk'), true)->>'favorite')::boolean, '★ adds a favourite');
select tests.ok((public.set_favorite_exercise((select id from t_fav where k = 'mk'))->>'favorite')::boolean, '★ again is idempotent');
select public.set_favorite_exercise((select id from t_fav where k = 'bench'), true);
select public.set_favorite_exercise((select id from t_fav where k = 'own'), true);
select tests.ok(tests.count_rows('select 1 from public.favorite_exercises') = 3, 'three favourites, no duplicates');
select tests.fails($$select public.set_favorite_exercise(gen_random_uuid(), true)$$, 'unknown exercise refused');
select tests.fails($$insert into public.favorite_exercises (owner_id, exercise_id) values ('00000000-0000-0000-0000-000000000005', (select id from t_fav where k = 'mk'))$$,
  'cannot add a favourite for another user');

-- use_count = placements in the trainer's saved workouts; most used first.
select tests.ok((select string_agg(f.name || '=' || f.use_count, ', ') from public.list_favorite_exercises() f)
  = 'Мой фаворит=2, Жим лёжа=1, ' || (select name from public.exercises where id = (select id from t_fav where k = 'mk')) || '=0',
  'sorted by real use: 2, 1, 0');
-- a draft placement does not count
select public.add_exercise_to_draft_workout((select id from t_fav where k = 'mk'));
select tests.ok((select use_count from public.list_favorite_exercises() where id = (select id from t_fav where k = 'mk')) = 0, 'draft placement is not counted');
delete from public.workout_templates where is_draft;

-- Build a workout from picked favourites: order kept, duplicates dropped, own defaults copied.
insert into t_fav select 'tpl', (public.build_workout_from_exercises('  Из избранного ',
  array[(select id from t_fav where k = 'mk'), (select id from t_fav where k = 'own'), (select id from t_fav where k = 'mk')])->>'template_id')::uuid;
select tests.ok((select title = 'Из избранного' and not is_draft from public.workout_templates where id = (select id from t_fav where k = 'tpl')), 'saved workout created');
select tests.ok((select string_agg(x.exercise_id::text, ',' order by x.position) from public.workout_template_exercises x where x.template_id = (select id from t_fav where k = 'tpl'))
  = (select id from t_fav where k = 'mk')::text || ',' || (select id from t_fav where k = 'own')::text, 'order kept, duplicate dropped');
select tests.ok((select target_sets = 4 and target_reps = 12 and notes = 'медленно' from public.workout_template_exercises
  where template_id = (select id from t_fav where k = 'tpl') and exercise_id = (select id from t_fav where k = 'own')), 'own exercise defaults copied');
select tests.ok((select string_agg(f.name || '=' || f.use_count, ', ') from public.list_favorite_exercises() f) like 'Мой фаворит=3, %=1, %=1', 'use_count grows after building and the list re-sorts');
select tests.ok(tests.count_rows('select 1 from public.favorite_exercises') = 3, 'favourites unchanged by building');
select tests.ok((public.build_workout_from_exercises(null, array[(select id from t_fav where k = 'bench')])->>'title') like 'Тренировка %', 'default title');
select tests.fails($$select public.build_workout_from_exercises('Пусто', array[]::uuid[])$$, 'empty list refused');
select tests.fails($$select public.build_workout_from_exercises('Чужое', array[gen_random_uuid()])$$, 'unknown exercise refused');

select tests.ok(not (public.set_favorite_exercise((select id from t_fav where k = 'mk'), false)->>'favorite')::boolean, '★ off removes it');
select tests.ok(tests.count_rows('select 1 from public.favorite_exercises') = 2, 'two favourites left');
reset role;

select tests.login('00000000-0000-0000-0000-000000000005');
select tests.ok(tests.count_rows('select 1 from public.list_favorite_exercises()') = 1, 'other trainer sees only own favourites');
select tests.fails($$select public.set_favorite_exercise((select id from t_fav where k = 'own'), true)$$, 'other trainer cannot favourite a private exercise');
select tests.fails($$select public.build_workout_from_exercises('x', array[(select id from t_fav where k = 'own')])$$, 'other trainer cannot build with a private exercise');
reset role;

select tests.login('00000000-0000-0000-0000-000000000003');
select tests.fails($$select public.set_favorite_exercise((select id from t_fav where k = 'mk'), true)$$, 'client has no favourites');
select tests.fails($$insert into public.favorite_exercises (owner_id, exercise_id) values (auth.uid(), (select id from t_fav where k = 'mk'))$$, 'client cannot insert directly');
select tests.fails($$select public.build_workout_from_exercises('x', array[(select id from t_fav where k = 'mk')])$$, 'client cannot build workouts');
reset role;

set role anon;
select tests.fails($$select public.list_favorite_exercises()$$, 'anon cannot list');
select tests.fails($$select 1 from public.favorite_exercises$$, 'anon cannot read the table');
reset role;

delete from public.workout_templates where owner_id = '00000000-0000-0000-0000-000000000002' and (title in ('Fav A', 'Fav B', 'Из избранного') or title like 'Тренировка %');
delete from public.exercises where id = (select id from t_fav where k = 'own');
delete from public.favorite_exercises;

\echo 'All favourite exercise assertions passed'
