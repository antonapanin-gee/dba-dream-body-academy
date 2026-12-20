-- DBA-M06/M08/M12 правка 3 (owner-approved 2026-12-18): the client runs a workout —
-- fact per set, «В прошлый раз», finish with the questionnaire, trainer notified
-- (migration 20261218110000).
-- Own fixtures: 1781 = trainer (active link to 1782); 1782 = client; 1783 = another client;
-- 1784 = another trainer (no link).
\set ON_ERROR_STOP 1
set client_min_messages = warning;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000001781', 'run-trainer@test.local', '{"account_role":"trainer","full_name":"Тренер Выполнения"}'),
  ('00000000-0000-0000-0000-000000001782', 'run-client@test.local',  '{"account_role":"client","full_name":"Клиент Выполнения"}'),
  ('00000000-0000-0000-0000-000000001783', 'run-other@test.local',   '{"account_role":"client","full_name":"Другой Клиент"}'),
  ('00000000-0000-0000-0000-000000001784', 'run-stranger@test.local','{"account_role":"trainer","full_name":"Чужой Тренер"}');
-- Fixture trainers are verified (round 3 stage 1, migration 20261220090000; tested in 220).
update public.profiles set trainer_verified_at = now() where account_role = 'trainer' and trainer_verified_at is null;
select tests.login('00000000-0000-0000-0000-000000001781');
insert into public.trainer_clients (trainer_id, client_id, requested_by) values
  ('00000000-0000-0000-0000-000000001781', '00000000-0000-0000-0000-000000001782', '00000000-0000-0000-0000-000000001781');
reset role;
select tests.login('00000000-0000-0000-0000-000000001782');
select public.respond_trainer_client(id, true) from public.trainer_clients where client_id = auth.uid();
reset role;

select tests.login('00000000-0000-0000-0000-000000001781');
insert into public.exercises (id, name) values
  ('00000000-0000-0000-0000-00000001781a', 'Присед'),
  ('00000000-0000-0000-0000-00000001781b', 'Выпады');
insert into public.workout_templates (id, title) values ('00000000-0000-0000-0000-0000000178a1', 'Ноги');
insert into public.workout_template_exercises (template_id, exercise_id, position, target_sets, target_reps, target_weight_kg) values
  ('00000000-0000-0000-0000-0000000178a1', '00000000-0000-0000-0000-00000001781a', 1, 3, 10, 60),
  ('00000000-0000-0000-0000-0000000178a1', '00000000-0000-0000-0000-00000001781b', 2, 2, 12, 20);
select public.create_session_from_template('00000000-0000-0000-0000-0000000178a1', '00000000-0000-0000-0000-000000001782', current_date - 7) as sid1 \gset
select public.create_session_from_template('00000000-0000-0000-0000-0000000178a1', '00000000-0000-0000-0000-000000001782', current_date) as sid2 \gset
reset role;
select se.id as se1 from public.session_exercises se where se.session_id = :'sid1' and se.position = 1 \gset
select se.id as se2 from public.session_exercises se where se.session_id = :'sid2' and se.position = 1 \gset
select se.id as se2b from public.session_exercises se where se.session_id = :'sid2' and se.position = 2 \gset

-- ------------------------------------------------ first workout: the client logs sets and finishes
select tests.login('00000000-0000-0000-0000-000000001782');
select tests.ok(public.get_last_exercise_fact(:'se1') is null, '«В прошлый раз»: nothing before the first workout');
update public.workout_sessions set status = 'in_progress' where id = :'sid1';
select tests.ok((select started_at is not null from public.workout_sessions where id = :'sid1'), 'start sets started_at');
select tests.fails_with(format($$select public.complete_my_session(%L, 4, 3, 'same')$$, :'sid1'), '22023', 'cannot finish without a single set');
update public.session_sets set reps = 10, weight_kg = 60, is_completed = true where session_exercise_id = :'se1' and set_number = 1;
update public.session_sets set reps = 9, weight_kg = 62.5, is_completed = true where session_exercise_id = :'se1' and set_number = 2;
select tests.ok((select count(*) from public.session_sets where session_exercise_id = :'se1' and is_completed and completed_at is not null) = 2,
  'the client logs the fact per set (completed_at set)');
select tests.fails_with(format($$select public.complete_my_session(%L, 6, 3, 'same')$$, :'sid1'), '22023', 'energy over 5');
select tests.fails_with(format($$select public.complete_my_session(%L, 4, 0, 'same')$$, :'sid1'), '22023', 'fatigue 0');
select tests.fails_with(format($$select public.complete_my_session(%L, 4, 3, 'more')$$, :'sid1'), '22023', 'unknown next load');
reset role;

-- other callers cannot finish it
select tests.login('00000000-0000-0000-0000-000000001781');
select tests.fails_with(format($$select public.complete_my_session(%L, 4, 3, 'same')$$, :'sid1'), '42501', 'the trainer cannot finish for the client');
reset role;
select tests.login('00000000-0000-0000-0000-000000001783');
select tests.fails_with(format($$select public.complete_my_session(%L, 4, 3, 'same')$$, :'sid1'), '42501', 'another client cannot');
select tests.ok(public.get_last_exercise_fact(:'se1') is null, 'another client reads no «В прошлый раз»');
reset role;
set role anon;
select tests.fails($$select public.complete_my_session('00000000-0000-0000-0000-000000000000', 4, 3, 'same')$$, 'anon cannot call complete_my_session');
select tests.fails($$select public.get_last_exercise_fact('00000000-0000-0000-0000-000000000000')$$, 'anon cannot call get_last_exercise_fact');
reset role;

select tests.login('00000000-0000-0000-0000-000000001782');
select public.complete_my_session(:'sid1', 4, 3, 'harder', '  Колено не беспокоило  ') as res \gset
select tests.ok((:'res'::jsonb ->> 'completed_sets')::int = 2, 'finish reports 2 completed sets');
select tests.ok((select status = 'completed' and completed_at is not null and energy_level = 4 and fatigue_level = 3
                   and next_load = 'harder' and client_notes = 'Колено не беспокоило'
                   from public.workout_sessions where id = :'sid1'), 'completed with the questionnaire and the comment');
select tests.ok(not (select is_completed from public.session_exercises where id = :'se1'), 'an exercise with an unticked set is not marked done');
select tests.fails_with(format($$select public.complete_my_session(%L, 4, 3, 'same')$$, :'sid1'), '55000', 'a finished workout cannot be finished again');
reset role;

-- ------------------------------------------------ the trainer is notified once, sees fact and feedback
select tests.login('00000000-0000-0000-0000-000000001781');
select tests.ok((select count(*) from public.notifications where user_id = auth.uid() and kind = 'workout_completed' and workout_session_id = :'sid1') = 1,
  'the active trainer got one «workout completed» notification');
select tests.ok((select energy_level = 4 and next_load = 'harder' from public.workout_sessions where id = :'sid1'), 'the trainer reads the questionnaire');
reset role;
select tests.login('00000000-0000-0000-0000-000000001784');
select tests.ok(not exists (select 1 from public.notifications where kind = 'workout_completed'), 'a trainer without a link is not notified');
reset role;
-- a status flip back and forth does not notify twice
update public.workout_sessions set status = 'in_progress' where id = :'sid1';
update public.workout_sessions set status = 'completed' where id = :'sid1';
select tests.ok((select count(*) from public.notifications where kind = 'workout_completed' and workout_session_id = :'sid1') = 1, 'one notification per session');

-- ------------------------------------------------ the next workout shows «В прошлый раз»
select tests.login('00000000-0000-0000-0000-000000001782');
select public.get_last_exercise_fact(:'se2') as last \gset
select tests.ok((:'last'::jsonb ->> 'on')::date = current_date - 7, '«В прошлый раз» is the previous workout of this exercise');
select tests.ok(jsonb_array_length(:'last'::jsonb -> 'sets') = 2
  and (:'last'::jsonb -> 'sets' -> 1 ->> 'weight_kg')::numeric = 62.5 and (:'last'::jsonb -> 'sets' -> 1 ->> 'reps')::int = 9,
  'only completed sets, with reps and weight, in order');
select tests.ok(public.get_last_exercise_fact(:'se2b') is null, 'an exercise not done before has no «В прошлый раз»');
reset role;
select tests.login('00000000-0000-0000-0000-000000001781');
select tests.ok(public.get_last_exercise_fact(:'se2') is not null, 'the active trainer can read it too');
reset role;

-- ------------------------------------------------ progress counts the finished workout
select tests.login('00000000-0000-0000-0000-000000001782');
select public.get_trainee_progress('00000000-0000-0000-0000-000000001782') as prog \gset
select tests.ok((select sum((w ->> 'completed')::int) from jsonb_array_elements(:'prog'::jsonb -> 'weeks') w) >= 1, 'progress: +1 completed workout');
select tests.ok((select sum((w ->> 'tonnage_kg')::numeric) from jsonb_array_elements(:'prog'::jsonb -> 'weeks') w) = 10 * 60 + 9 * 62.5,
  'progress: tonnage from the logged sets');
reset role;

\echo 'All workout run / questionnaire / notification assertions passed'
