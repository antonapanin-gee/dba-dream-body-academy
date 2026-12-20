-- DBA-M06/M05/M04/M08 правка 2 (owner-approved 2026-12-18): the client's own workouts,
-- source «сам / от тренера», the trainer reads them but cannot change them
-- (migration 20261218120000).
-- Own fixtures: 1791 = trainer (active link to 1792); 1792 = client; 1793 = another client.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000001791', 'own-trainer@test.local', '{"account_role":"trainer","full_name":"Тренер Своих"}'),
  ('00000000-0000-0000-0000-000000001792', 'own-client@test.local',  '{"account_role":"client","full_name":"Клиент Сам"}'),
  ('00000000-0000-0000-0000-000000001793', 'own-other@test.local',   '{"account_role":"client","full_name":"Другой Сам"}');
-- Fixture trainers are verified (round 3 stage 1, migration 20261220090000; tested in 220).
update public.profiles set trainer_verified_at = now() where account_role = 'trainer' and trainer_verified_at is null;
select tests.login('00000000-0000-0000-0000-000000001791');
insert into public.trainer_clients (trainer_id, client_id, requested_by) values
  ('00000000-0000-0000-0000-000000001791', '00000000-0000-0000-0000-000000001792', '00000000-0000-0000-0000-000000001791');
reset role;
select tests.login('00000000-0000-0000-0000-000000001792');
select public.respond_trainer_client(id, true) from public.trainer_clients where client_id = auth.uid();
reset role;

select tests.login('00000000-0000-0000-0000-000000001791');
insert into public.exercises (id, name) values
  ('00000000-0000-0000-0000-00000001791a', 'Жим лёжа свой'),
  ('00000000-0000-0000-0000-00000001791b', 'Тяга своя');
insert into public.workout_templates (id, title) values ('00000000-0000-0000-0000-0000000179a1', 'От тренера');
insert into public.workout_template_exercises (template_id, exercise_id, position, target_sets, target_reps, target_weight_kg) values
  ('00000000-0000-0000-0000-0000000179a1', '00000000-0000-0000-0000-00000001791a', 1, 3, 10, 50);
select public.create_session_from_template('00000000-0000-0000-0000-0000000179a1', '00000000-0000-0000-0000-000000001792', current_date) as tsid \gset
select tests.ok((select source = 'trainer' from public.workout_sessions where id = :'tsid'), 'a workout assigned by the trainer has source trainer');
-- a trainer cannot create the client's «own» workout
select tests.fails_with($$select public.create_my_session('Не моя', current_date, '[{"exercise_id":"00000000-0000-0000-0000-00000001791a"}]')$$, '42501', 'create_my_session is for clients only');
reset role;

-- ------------------------------------------------ the client creates, edits and runs their own workout
select tests.login('00000000-0000-0000-0000-000000001792');
select (public.create_my_session('  Моя   спина ', current_date + 1,
  '[{"exercise_id":"00000000-0000-0000-0000-00000001791b","sets":3,"reps":12,"weight_kg":40,"notes":"медленно"}]') ->> 'session_id') as osid \gset
select tests.ok((select source = 'client' and trainer_id is null and title = 'Моя спина' and status = 'planned' and scheduled_on = current_date + 1
                   from public.workout_sessions where id = :'osid'), 'own workout: source client, no trainer, title tidied');
select tests.ok((select count(*) from public.session_sets st join public.session_exercises se on se.id = st.session_exercise_id
                  where se.session_id = :'osid' and st.target_reps = 12 and st.target_weight_kg = 40) = 3, '3 sets of 12 × 40 kg');
select tests.fails_with($$select public.create_my_session(' ', current_date, '[{"exercise_id":"00000000-0000-0000-0000-00000001791b"}]')$$, '22023', 'empty title');
select tests.fails_with($$select public.create_my_session('X', current_date, '[]')$$, '22023', 'no exercises');
select tests.fails_with($$select public.create_my_session('X', current_date, '[{"name":"Свободное"}]')$$, 'P0002', 'catalogue exercises only');
select tests.fails_with($$select public.create_my_session('X', current_date, '[{"exercise_id":"00000000-0000-0000-0000-00000001791b","sets":0}]')$$, '22023', 'sets 0');
-- source cannot be faked or changed
insert into public.workout_sessions (client_id, title, source) values (auth.uid(), 'Подделка', 'trainer') returning id as fsid \gset
select tests.ok((select source = 'client' from public.workout_sessions where id = :'fsid'), 'a client insert is source client whatever is sent');
select tests.fails_with(format($$update public.workout_sessions set source = 'trainer' where id = %L$$, :'osid'), '42501', 'source is immutable (client)');
-- edit own while planned
select public.update_assigned_session(:'osid', 'Моя спина 2', current_date,
  '[{"exercise_id":"00000000-0000-0000-0000-00000001791b","sets":4,"reps":10},{"exercise_id":"00000000-0000-0000-0000-00000001791a","sets":2,"reps":8,"recommendation":"сам себе"}]');
select tests.ok((select title = 'Моя спина 2' and scheduled_on = current_date from public.workout_sessions where id = :'osid')
  and (select count(*) from public.session_exercises where session_id = :'osid') = 2, 'the client edits their own workout');
-- the client cannot edit the trainer's assigned workout through the RPC
select tests.fails_with(format($$select public.update_assigned_session(%L, 'X', null, '[{"exercise_id":"00000000-0000-0000-0000-00000001791a"}]')$$, :'tsid'), '42501', 'the client cannot edit an assigned workout');
-- run it: tick a set and finish (same flow as for trainer workouts)
update public.session_sets set reps = 10, weight_kg = 40, is_completed = true
 where session_exercise_id = (select id from public.session_exercises where session_id = :'osid' and position = 1) and set_number = 1;
select public.complete_my_session(:'osid', 5, 2, 'harder', null);
select tests.ok((select status = 'completed' from public.workout_sessions where id = :'osid'), 'the client finishes their own workout');
select tests.fails_with(format($$select public.update_assigned_session(%L, 'X', null, '[{"exercise_id":"00000000-0000-0000-0000-00000001791a"}]')$$, :'osid'), '55000', 'a finished own workout cannot be edited');
-- a second own workout stays planned (for the trainer's write checks below)
select (public.create_my_session('Ноги сам', current_date + 3, '[{"exercise_id":"00000000-0000-0000-0000-00000001791a","sets":2}]') ->> 'session_id') as psid \gset
reset role;

-- ------------------------------------------------ the trainer reads but cannot change the client's own workouts
select tests.login('00000000-0000-0000-0000-000000001791');
select tests.ok((select count(*) from public.workout_sessions where id in (:'osid', :'psid')) = 2, 'the trainer sees the client''s own workouts');
select tests.ok((select count(*) from public.session_sets st join public.session_exercises se on se.id = st.session_exercise_id where se.session_id = :'osid') > 0,
  'the trainer reads their exercises and sets');
select tests.fails_with(format($$select public.update_assigned_session(%L, 'Тренер правит', null, '[{"exercise_id":"00000000-0000-0000-0000-00000001791a"}]')$$, :'psid'), '42501',
  'the trainer cannot edit an own workout through the RPC');
-- …and is told why (fix 20261218130100: the row is read without FOR UPDATE, which RLS hid)
do $$
begin
  perform public.update_assigned_session((select id from public.workout_sessions where title = 'Ноги сам' and client_id = '00000000-0000-0000-0000-000000001792'), 'X', null,
    '[{"exercise_id":"00000000-0000-0000-0000-00000001791a"}]');
  raise exception 'EXPECTED FAILURE DID NOT HAPPEN: trainer edit of an own workout';
exception when insufficient_privilege then
  if sqlerrm not like 'the client created this workout%' then
    raise exception 'WRONG MESSAGE for the trainer''s edit of an own workout: %', sqlerrm;
  end if;
end $$;
update public.workout_sessions set title = 'взлом' where id = :'psid';
update public.session_exercises set notes = 'взлом' where session_id = :'psid';
update public.session_sets set target_reps = 99 where session_exercise_id in (select id from public.session_exercises where session_id = :'psid');
delete from public.session_exercises where session_id = :'psid';
delete from public.workout_sessions where id = :'psid';
select tests.fails(format($$insert into public.session_exercises (session_id, name, position) values (%L, 'взлом', 9)$$, :'psid'),
  'the trainer cannot add an exercise to an own workout');
reset role;
select tests.ok((select title = 'Ноги сам' from public.workout_sessions where id = :'psid'), 'direct update by the trainer changed nothing');
select tests.ok((select count(*) from public.session_exercises where session_id = :'psid' and notes is null) = 1, 'exercise untouched and not deleted');
select tests.ok(not exists (select 1 from public.session_sets st join public.session_exercises se on se.id = st.session_exercise_id
                             where se.session_id = :'psid' and st.target_reps = 99), 'sets untouched');
select tests.login('00000000-0000-0000-0000-000000001791');
-- the trainer still edits what they assigned
select public.update_assigned_session(:'tsid', 'От тренера (правка)', current_date, '[{"exercise_id":"00000000-0000-0000-0000-00000001791a","sets":2}]');
select tests.ok((select title = 'От тренера (правка)' from public.workout_sessions where id = :'tsid'), 'the trainer still edits assigned workouts');
select tests.fails_with(format($$update public.workout_sessions set source = 'client' where id = %L$$, :'tsid'), '42501', 'source is immutable (trainer)');
-- progress: source in the lists, own completed per week
select public.get_trainee_progress('00000000-0000-0000-0000-000000001792') as prog \gset
select tests.ok(exists (select 1 from jsonb_array_elements(:'prog'::jsonb -> 'recent') r where r ->> 'id' = :'osid' and r ->> 'source' = 'client'),
  'progress: recent lists the own workout with source client');
select tests.ok(exists (select 1 from jsonb_array_elements(:'prog'::jsonb -> 'upcoming') r where r ->> 'id' = :'tsid' and r ->> 'source' = 'trainer'),
  'progress: upcoming lists the assigned workout with source trainer');
select tests.ok((select sum((w ->> 'completed_self')::int) from jsonb_array_elements(:'prog'::jsonb -> 'weeks') w) = 1
  and (select sum((w ->> 'completed')::int) from jsonb_array_elements(:'prog'::jsonb -> 'weeks') w) >= 1, 'progress: one own completed workout, counted in the shared total');
reset role;

-- ------------------------------------------------ another client sees and changes nothing
select tests.login('00000000-0000-0000-0000-000000001793');
select tests.ok(not exists (select 1 from public.workout_sessions where id in (:'osid', :'psid')), 'another client does not see own workouts of others');
select tests.fails_with(format($$select public.update_assigned_session(%L, 'X', null, '[{"exercise_id":"00000000-0000-0000-0000-00000001791a"}]')$$, :'psid'), '42501', 'another client cannot edit');
reset role;
set role anon;
select tests.fails($$select public.create_my_session('X', null, '[]')$$, 'anon cannot call create_my_session');
reset role;

\echo 'All client own-workout assertions passed'
