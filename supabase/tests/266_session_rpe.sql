-- Раунд 4, этап 1 (owner-approved 2026-12-21), DBA-M06: the client rates how hard a set
-- (session_sets.rpe) and the whole workout (workout_sessions.perceived_effort) were;
-- «Было …» per set needs the RPE of the last time (migration 20261221140000).
-- Own fixtures: 2661 = trainer (active link to 2662); 2662 = client; 2663 = another client;
-- 2664 = another trainer (no link).
\set ON_ERROR_STOP 1
set client_min_messages = warning;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000002661', 'rpe-trainer@test.local', '{"account_role":"trainer","full_name":"Тренер RPE"}'),
  ('00000000-0000-0000-0000-000000002662', 'rpe-client@test.local',  '{"account_role":"client","full_name":"Клиент RPE"}'),
  ('00000000-0000-0000-0000-000000002663', 'rpe-other@test.local',   '{"account_role":"client","full_name":"Другой Клиент RPE"}'),
  ('00000000-0000-0000-0000-000000002664', 'rpe-stranger@test.local','{"account_role":"trainer","full_name":"Чужой Тренер RPE"}');
update public.profiles set trainer_verified_at = now() where account_role = 'trainer' and trainer_verified_at is null;
select tests.login('00000000-0000-0000-0000-000000002661');
insert into public.trainer_clients (trainer_id, client_id, requested_by) values
  ('00000000-0000-0000-0000-000000002661', '00000000-0000-0000-0000-000000002662', '00000000-0000-0000-0000-000000002661');
reset role;
select tests.login('00000000-0000-0000-0000-000000002662');
select public.respond_trainer_client(id, true) from public.trainer_clients where client_id = auth.uid();
reset role;

select tests.login('00000000-0000-0000-0000-000000002661');
insert into public.exercises (id, name) values ('00000000-0000-0000-0000-00000002661a', 'Жим лёжа');
insert into public.workout_templates (id, title) values ('00000000-0000-0000-0000-0000000266a1', 'Грудь');
insert into public.workout_template_exercises (template_id, exercise_id, position, target_sets, target_reps, target_weight_kg) values
  ('00000000-0000-0000-0000-0000000266a1', '00000000-0000-0000-0000-00000002661a', 1, 3, 8, 35);
select public.create_session_from_template('00000000-0000-0000-0000-0000000266a1', '00000000-0000-0000-0000-000000002662', current_date - 7) as sid1 \gset
select public.create_session_from_template('00000000-0000-0000-0000-0000000266a1', '00000000-0000-0000-0000-000000002662', current_date) as sid2 \gset
select public.create_session_from_template('00000000-0000-0000-0000-0000000266a1', '00000000-0000-0000-0000-000000002662', current_date + 7) as sid3 \gset
reset role;
select se.id as se1 from public.session_exercises se where se.session_id = :'sid1' \gset
select se.id as se2 from public.session_exercises se where se.session_id = :'sid2' \gset
select se.id as se3 from public.session_exercises se where se.session_id = :'sid3' \gset

-- ------------------------------------------------ RPE of a set: the client saves it with the fact
select tests.login('00000000-0000-0000-0000-000000002662');
update public.session_sets set reps = 8, weight_kg = 37.5, rpe = 8, is_completed = true where session_exercise_id = :'se1' and set_number = 1;
update public.session_sets set reps = 7, weight_kg = 37.5, rpe = 9.5, is_completed = true where session_exercise_id = :'se1' and set_number = 2;
select tests.ok((select array_agg(rpe order by set_number) from public.session_sets where session_exercise_id = :'se1' and is_completed)
                = array[8.0, 9.5]::numeric[], 'the client saves the RPE of a set with its fact');
select tests.fails($$update public.session_sets set rpe = 10.5 where set_number = 3$$, 'set RPE over 10 is rejected');
select tests.fails($$update public.session_sets set rpe = 7.3 where set_number = 3$$, 'set RPE only in 0.5 steps');

-- ------------------------------------------------ RPE of the workout: complete_my_session(…, p_effort)
select tests.fails_with(format($$select public.complete_my_session(%L, 4, 3, 'same', null, 11)$$, :'sid1'), '22023', 'workout RPE over 10');
select tests.fails_with(format($$select public.complete_my_session(%L, 4, 3, 'same', null, 0)$$, :'sid1'), '22023', 'workout RPE 0');
select tests.ok((select status from public.workout_sessions where id = :'sid1') <> 'completed', 'a rejected RPE leaves the workout unfinished');
select public.complete_my_session(p_session_id => :'sid1', p_energy => 4, p_fatigue => 3, p_next_load => 'same',
                                  p_notes => 'Тяжело', p_effort => 8) as res \gset
select tests.ok((select status = 'completed' and perceived_effort = 8 and energy_level = 4 and client_notes = 'Тяжело'
                   from public.workout_sessions where id = :'sid1'), 'the workout RPE is saved with the questionnaire');

-- the old five-argument call keeps working and leaves the RPE empty
update public.session_sets set reps = 8, weight_kg = 40, is_completed = true where session_exercise_id = :'se2' and set_number = 1;
select public.complete_my_session(:'sid2', 3, 4, 'easier', null) as res2 \gset
select tests.ok((select status = 'completed' and perceived_effort is null from public.workout_sessions where id = :'sid2'),
  'the five-argument call (older page) still finishes the workout, RPE stays empty');

-- ------------------------------------------------ «Было …»: the last fact carries the RPE per set
-- sid2 is the latest finished workout now: its one set (no RPE) is the last fact for sid3
select tests.ok(public.get_last_exercise_fact(:'se3') -> 'sets' -> 0 ->> 'rpe' is null
                and (public.get_last_exercise_fact(:'se3') -> 'sets' -> 0 ->> 'weight_kg')::numeric = 40,
  'last fact = the latest other workout, RPE null when not given');
-- from sid2 the last fact is sid1 with its RPE per set
select tests.ok(jsonb_array_length(public.get_last_exercise_fact(:'se2') -> 'sets') = 2
                and (public.get_last_exercise_fact(:'se2') -> 'sets' -> 0 ->> 'rpe')::numeric = 8
                and (public.get_last_exercise_fact(:'se2') -> 'sets' -> 1 ->> 'rpe')::numeric = 9.5
                and (public.get_last_exercise_fact(:'se2') -> 'sets' -> 1 ->> 'reps')::int = 7,
  'the last fact lists every set with reps, weight and RPE');
reset role;

-- the active trainer reads both RPEs; nobody else does
select tests.login('00000000-0000-0000-0000-000000002661');
select tests.ok((select perceived_effort from public.workout_sessions where id = :'sid1') = 8, 'the trainer reads the workout RPE');
select tests.ok((public.get_last_exercise_fact(:'se2') -> 'sets' -> 0 ->> 'rpe')::numeric = 8, 'the trainer reads «Было» with RPE');
select tests.fails_with(format($$select public.complete_my_session(%L, 4, 3, 'same', null, 7)$$, :'sid3'), '42501', 'the trainer cannot finish for the client');
reset role;
select tests.login('00000000-0000-0000-0000-000000002663');
select tests.ok(public.get_last_exercise_fact(:'se2') is null, 'another client reads no last fact');
select tests.ok(not exists (select 1 from public.workout_sessions where id = :'sid1'), 'another client does not see the workout');
select tests.fails_with(format($$select public.complete_my_session(%L, 4, 3, 'same', null, 7)$$, :'sid3'), '42501', 'another client cannot finish it');
reset role;
select tests.login('00000000-0000-0000-0000-000000002664');
select tests.ok(public.get_last_exercise_fact(:'se2') is null, 'a trainer without a link reads no last fact');
select tests.ok((select count(*) from public.session_sets where session_exercise_id = :'se1') = 0, 'a trainer without a link sees no sets');
reset role;
set role anon;
select tests.fails($$select public.complete_my_session('00000000-0000-0000-0000-000000000000', 4, 3, 'same', null, 7)$$, 'anon cannot call complete_my_session');
select tests.fails($$select public.get_last_exercise_fact('00000000-0000-0000-0000-000000000000')$$, 'anon cannot call get_last_exercise_fact');
reset role;

-- exactly one complete_my_session (no ambiguous overload)
select tests.ok((select count(*) from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
                 where n.nspname = 'public' and p.proname = 'complete_my_session') = 1, 'one complete_my_session signature');

\echo All session RPE / last-fact RPE assertions passed
