-- Раунд 4, этап 1 (owner-approved 2026-12-21), DBA-M04/M08: «Мои подопечные» sorted by the last
-- activity, inactive clients marked — list_my_clients_activity() (migration 20261221150000).
-- Own fixtures: 2671 = trainer; 2672 = client A (finished a workout 2 days ago); 2673 = client B
-- (last activity 10 days ago); 2674 = client C (active link, no activity); 2675 = client D (link
-- ended); 2676 = another trainer (linked to A); 2677 = client E (link pending); 2678 = client F
-- (a set ticked today in a workout not finished yet).
\set ON_ERROR_STOP 1
set client_min_messages = warning;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000002671', 'act-trainer@test.local', '{"account_role":"trainer","full_name":"Тренер Активности"}'),
  ('00000000-0000-0000-0000-000000002672', 'act-a@test.local', '{"account_role":"client","full_name":"Клиент А"}'),
  ('00000000-0000-0000-0000-000000002673', 'act-b@test.local', '{"account_role":"client","full_name":"Клиент Б"}'),
  ('00000000-0000-0000-0000-000000002674', 'act-c@test.local', '{"account_role":"client","full_name":"Клиент В"}'),
  ('00000000-0000-0000-0000-000000002675', 'act-d@test.local', '{"account_role":"client","full_name":"Клиент Г"}'),
  ('00000000-0000-0000-0000-000000002676', 'act-other@test.local', '{"account_role":"trainer","full_name":"Другой Тренер"}'),
  ('00000000-0000-0000-0000-000000002677', 'act-e@test.local', '{"account_role":"client","full_name":"Клиент Д"}'),
  ('00000000-0000-0000-0000-000000002678', 'act-f@test.local', '{"account_role":"client","full_name":"Клиент Е"}');
update public.profiles set trainer_verified_at = now() where account_role = 'trainer' and trainer_verified_at is null;

-- links: the trainer invites A, B, C, D, E, F; all but E accept; D's link is ended later.
select tests.login('00000000-0000-0000-0000-000000002671');
insert into public.trainer_clients (trainer_id, client_id, requested_by)
select '00000000-0000-0000-0000-000000002671', c, '00000000-0000-0000-0000-000000002671'
  from unnest(array['00000000-0000-0000-0000-000000002672', '00000000-0000-0000-0000-000000002673', '00000000-0000-0000-0000-000000002674',
                    '00000000-0000-0000-0000-000000002675', '00000000-0000-0000-0000-000000002677', '00000000-0000-0000-0000-000000002678']::uuid[]) c;
reset role;
select tests.login('00000000-0000-0000-0000-000000002676');
insert into public.trainer_clients (trainer_id, client_id, requested_by) values
  ('00000000-0000-0000-0000-000000002676', '00000000-0000-0000-0000-000000002672', '00000000-0000-0000-0000-000000002676');
reset role;
do $$
declare c uuid;
begin
  foreach c in array array['00000000-0000-0000-0000-000000002672', '00000000-0000-0000-0000-000000002673', '00000000-0000-0000-0000-000000002674',
                           '00000000-0000-0000-0000-000000002675', '00000000-0000-0000-0000-000000002678']::uuid[] loop
    perform tests.login(c);
    perform public.respond_trainer_client(id, true) from public.trainer_clients
      where client_id = c and trainer_id = '00000000-0000-0000-0000-000000002671';
    reset role;
  end loop;
end $$;

-- workouts (the trainer assigns; dates moved back as the superuser)
select tests.login('00000000-0000-0000-0000-000000002671');
insert into public.exercises (id, name) values ('00000000-0000-0000-0000-00000002671a', 'Тяга');
insert into public.workout_templates (id, title) values ('00000000-0000-0000-0000-0000000267a1', 'Спина');
insert into public.workout_template_exercises (template_id, exercise_id, position, target_sets, target_reps) values
  ('00000000-0000-0000-0000-0000000267a1', '00000000-0000-0000-0000-00000002671a', 1, 2, 10);
select public.create_session_from_template('00000000-0000-0000-0000-0000000267a1', '00000000-0000-0000-0000-000000002672', current_date - 2) as sa \gset
select public.create_session_from_template('00000000-0000-0000-0000-0000000267a1', '00000000-0000-0000-0000-000000002673', current_date - 10) as sb \gset
select public.create_session_from_template('00000000-0000-0000-0000-0000000267a1', '00000000-0000-0000-0000-000000002674', current_date + 1) as sc \gset
select public.create_session_from_template('00000000-0000-0000-0000-0000000267a1', '00000000-0000-0000-0000-000000002675', current_date - 1) as sd \gset
select public.create_session_from_template('00000000-0000-0000-0000-0000000267a1', '00000000-0000-0000-0000-000000002678', current_date) as sf \gset
reset role;
update public.workout_sessions set status = 'completed' where id in (:'sa', :'sb', :'sd');
update public.workout_sessions set started_at = now() - interval '2 days 1 hour', completed_at = now() - interval '2 days' where id = :'sa';
update public.workout_sessions set started_at = now() - interval '10 days 1 hour', completed_at = now() - interval '10 days' where id = :'sb';
-- F: started 3 days ago, a set ticked just now, not finished
update public.workout_sessions set status = 'in_progress' where id = :'sf';
update public.workout_sessions set started_at = now() - interval '3 days' where id = :'sf';
update public.session_sets st set reps = 10, is_completed = true
  from public.session_exercises se where se.id = st.session_exercise_id and se.session_id = :'sf' and st.set_number = 1;

-- D's link ends (the trainer ends it)
select tests.login('00000000-0000-0000-0000-000000002671');
select public.end_trainer_client(id) from public.trainer_clients where client_id = '00000000-0000-0000-0000-000000002675' and trainer_id = auth.uid();
reset role;

-- ------------------------------------------------ the trainer: only own ACTIVE clients, the right dates
select tests.login('00000000-0000-0000-0000-000000002671');
select tests.ok((select count(*) from public.list_my_clients_activity()) = 4, 'four active clients (A, B, C, F); ended D and pending E are not listed');
select tests.ok(not exists (select 1 from public.list_my_clients_activity()
                            where client_id in ('00000000-0000-0000-0000-000000002675', '00000000-0000-0000-0000-000000002677')),
  'the ended and the pending client are not listed');
select tests.ok((select abs(extract(epoch from (last_activity_at - (now() - interval '2 days')))) < 5
                   from public.list_my_clients_activity() where client_id = '00000000-0000-0000-0000-000000002672'),
  'A: the finished workout 2 days ago');
select tests.ok((select abs(extract(epoch from (last_activity_at - (now() - interval '10 days')))) < 5
                   from public.list_my_clients_activity() where client_id = '00000000-0000-0000-0000-000000002673'),
  'B: 10 days ago');
select tests.ok((select last_activity_at is null from public.list_my_clients_activity() where client_id = '00000000-0000-0000-0000-000000002674'),
  'C: a planned workout only = no activity');
select tests.ok((select last_activity_at > now() - interval '1 minute' from public.list_my_clients_activity()
                  where client_id = '00000000-0000-0000-0000-000000002678'),
  'F: a set ticked today counts, although the workout was started 3 days ago');
reset role;

-- another trainer sees only own clients (A), the same date for A
select tests.login('00000000-0000-0000-0000-000000002676');
select tests.ok((select count(*) from public.list_my_clients_activity()) = 0, 'a pending link of another trainer gives nothing');
reset role;
select tests.login('00000000-0000-0000-0000-000000002672');
select public.respond_trainer_client(id, true) from public.trainer_clients
 where client_id = auth.uid() and trainer_id = '00000000-0000-0000-0000-000000002676';
reset role;
select tests.login('00000000-0000-0000-0000-000000002676');
select tests.ok((select array_agg(client_id) from public.list_my_clients_activity()) = array['00000000-0000-0000-0000-000000002672']::uuid[],
  'another trainer lists only their own active client');
reset role;

-- a client and anon get nothing
select tests.login('00000000-0000-0000-0000-000000002672');
select tests.ok((select count(*) from public.list_my_clients_activity()) = 0, 'a client lists nobody');
reset role;
set role anon;
select tests.fails($$select * from public.list_my_clients_activity()$$, 'anon cannot call list_my_clients_activity');
reset role;

\echo All clients activity assertions passed
