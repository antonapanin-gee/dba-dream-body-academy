-- Own exercises (create_own_exercise) and «Собрать тренировку» (build_workout_from_draft).
-- Runs after 010..030 (users: 2 = trainer, 3 = client of 2, 5 = other trainer).
\set ON_ERROR_STOP 1
set client_min_messages = warning;

create temp table t_ids (k text primary key, id uuid);
grant select, insert on t_ids to authenticated, anon;

select tests.login('00000000-0000-0000-0000-000000000002');
insert into t_ids select 'own', (public.create_own_exercise('  Мой   жим  ', 4, 12, ' медленно ')).id;
select tests.ok((select name = 'Мой жим' and owner_id = auth.uid() and default_sets = 4 and default_reps = 12 and default_notes = 'медленно'
  from public.exercises where id = (select id from t_ids where k = 'own')), 'own exercise saved, trimmed, with defaults');
select tests.fails($$select public.create_own_exercise('мой ЖИМ')$$, 'duplicate name (case-insensitive) refused');
select tests.fails($$select public.create_own_exercise('x')$$, 'too short name refused');
select tests.fails($$select public.create_own_exercise('Ок имя', 0)$$, 'sets 0 refused');
select tests.fails($$select public.create_own_exercise('Ок имя', 3, 5000)$$, 'reps 5000 refused');
select tests.ok((public.create_own_exercise('Жим лёжа', null, null, null)).id is not null, 'own copy of a global name is allowed');
select tests.ok(tests.count_rows($$select 1 from public.exercises where name ilike '%мой жим%'$$) = 1, 'owner finds it by name');

select tests.fails($$select public.build_workout_from_draft('Пусто')$$, 'no draft: build refused');
select public.add_exercise_to_draft_workout((select id from t_ids where k = 'own'));
select public.add_exercise_to_draft_workout((select id from public.exercises where owner_id is null and name = 'Жим лёжа'));
select tests.ok((select target_sets = 4 and target_reps = 12 and notes = 'медленно' from public.workout_template_exercises
  where exercise_id = (select id from t_ids where k = 'own')), 'draft row takes the own exercise defaults');
select tests.ok((select target_sets = 3 and target_reps is null from public.workout_template_exercises x
  join public.exercises e on e.id = x.exercise_id where e.owner_id is null and e.name = 'Жим лёжа'), 'global exercise keeps 3 sets');
insert into t_ids select 'tpl', (public.build_workout_from_draft('  Ноги  ')->>'template_id')::uuid;
select tests.ok((select title = 'Ноги' and not is_draft from public.workout_templates where id = (select id from t_ids where k = 'tpl')), 'draft became a saved workout');
select tests.ok(tests.count_rows($$select 1 from public.workout_template_exercises where template_id = (select id from t_ids where k = 'tpl')$$) = 2, 'workout has both exercises');
select tests.ok(tests.count_rows('select 1 from public.workout_templates where is_draft') = 0, 'draft is cleared');
select public.add_exercise_to_draft_workout((select id from t_ids where k = 'own'));
select tests.ok((public.build_workout_from_draft(null)->>'title') like 'Тренировка %', 'default title');
reset role;

select tests.login('00000000-0000-0000-0000-000000000005');
select tests.ok(tests.count_rows($$select 1 from public.exercises where name = 'Мой жим'$$) = 0, 'other trainer cannot see the own exercise');
select tests.fails($$select public.add_exercise_to_draft_workout((select id from t_ids where k = 'own'))$$, 'other trainer cannot add it');
select tests.ok((public.create_own_exercise('Мой жим')).id is not null, 'other trainer may use the same name');
select public.add_exercise_to_draft_workout((select id from public.exercises where name = 'Мой жим'));
select public.build_workout_from_draft('Акк удаление');
reset role;

-- Deleting a trainer account must not be blocked by their own exercises being
-- used in their own workouts (exercise FK is ON DELETE RESTRICT). Rolled back.
do $$
begin
  delete from auth.users where id = '00000000-0000-0000-0000-000000000005';
  set constraints all immediate;   -- run the deferred FK checks now
  raise exception 'rollback-ok';
exception when others then
  if sqlerrm <> 'rollback-ok' then raise exception 'FAIL: deleting a trainer with own exercises in workouts: %', sqlerrm; end if;
end $$;
\echo 'ok - trainer account with own exercises in workouts can be deleted'
select tests.login('00000000-0000-0000-0000-000000000002');
select tests.fails($$delete from public.exercises where id = (select id from t_ids where k = 'own'); set constraints all immediate$$, 'own exercise used in a workout cannot be deleted alone');
reset role;

select tests.login('00000000-0000-0000-0000-000000000003');
select tests.fails($$select public.create_own_exercise('Клиентское')$$, 'client cannot create exercises via RPC');
select tests.fails($$select public.build_workout_from_draft('x')$$, 'client cannot build workouts');
reset role;

set role anon;
select tests.fails($$select public.create_own_exercise('Аноним')$$, 'anon cannot create');
select tests.fails($$select public.build_workout_from_draft('x')$$, 'anon cannot build');
reset role;

delete from public.workout_templates where owner_id in ('00000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000005') and title in ('Ноги', 'Акк удаление') or title like 'Тренировка %';
delete from public.exercises where owner_id in ('00000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000005') and name in ('Мой жим', 'Жим лёжа');

\echo 'All own exercise / build workout assertions passed'
