-- Draft workout + add_exercise_to_draft_workout (catalogue «+» button).
-- Runs after 010/020 (reuses tests.* helpers and users: 2 = trainer, 3 = client, 5 = other trainer).
\set ON_ERROR_STOP 1
set client_min_messages = warning;

create temp table t_ex as
  select (select id from public.exercises where source = 'movekit' and external_id = '327') as a,
         (select id from public.exercises where owner_id is null and name = 'Жим лёжа') as b;
grant select on t_ex to authenticated, anon;

select tests.login('00000000-0000-0000-0000-000000000002');
select tests.ok(tests.count_rows('select 1 from public.workout_templates where is_draft') = 0, 'no draft before first add');
select tests.ok((public.add_exercise_to_draft_workout((select a from t_ex))->>'added')::boolean, 'first add creates the draft and adds');
select tests.ok(not (public.add_exercise_to_draft_workout((select a from t_ex))->>'added')::boolean, 'same exercise again is not added twice');
select tests.ok((public.add_exercise_to_draft_workout((select b from t_ex))->>'added')::boolean, 'second exercise added');
select tests.ok(tests.count_rows('select 1 from public.workout_templates where is_draft') = 1, 'exactly one draft');
select tests.ok(tests.count_rows($$select 1 from public.workout_template_exercises x join public.workout_templates t on t.id = x.template_id where t.is_draft$$) = 2, 'draft has 2 exercises');
select tests.ok((select string_agg(position::text, ',' order by position) from public.workout_template_exercises x join public.workout_templates t on t.id = x.template_id where t.is_draft) = '1,2', 'positions 1,2');
select tests.fails($$select public.add_exercise_to_draft_workout(gen_random_uuid())$$, 'unknown exercise refused');
select tests.fails($$insert into public.workout_templates (owner_id, title, is_draft) values (auth.uid(), 'second draft', true)$$, 'only one draft per trainer');
-- removing an item and re-adding works
delete from public.workout_template_exercises x using public.workout_templates t
  where t.id = x.template_id and t.is_draft and x.exercise_id = (select a from t_ex);
select tests.ok((public.add_exercise_to_draft_workout((select a from t_ex))->>'added')::boolean, 'removed exercise can be added again');
reset role;

select tests.login('00000000-0000-0000-0000-000000000005');
select tests.ok(tests.count_rows('select 1 from public.workout_templates where is_draft') = 0, 'other trainer cannot see the draft');
select tests.ok((public.add_exercise_to_draft_workout((select a from t_ex))->>'added')::boolean, 'other trainer gets an own draft');
reset role;

select tests.login('00000000-0000-0000-0000-000000000003');
select tests.fails($$select public.add_exercise_to_draft_workout((select a from t_ex))$$, 'client cannot build workouts');
reset role;

set role anon;
select tests.fails($$select public.add_exercise_to_draft_workout((select a from t_ex))$$, 'anon cannot call');
reset role;

select tests.ok((select count(*) from public.workout_templates where is_draft) = 2, 'one draft per trainer overall');
delete from public.workout_templates where is_draft;

\echo 'All draft workout assertions passed'
