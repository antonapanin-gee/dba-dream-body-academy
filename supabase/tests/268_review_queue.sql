-- Раунд 4, этап 2, пункт 2 (owner-approved 2026-12-21), DBA-M20: the trainer's queue «Ждут разбора» —
-- list_review_queue() and mark_reviewed() (migration 20261221160000).
-- Own fixtures: 2681 = trainer T; 2682 = client A (active); 2683 = client B (active); 2684 = client C
-- (link ended after the workout); 2685 = another trainer O (no link); 2686 = trainer P (link to A
-- pending); 2687 = a stranger client S.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000002681', 'rq-trainer@test.local', '{"account_role":"trainer","full_name":"Тренер Очереди"}'),
  ('00000000-0000-0000-0000-000000002682', 'rq-a@test.local', '{"account_role":"client","full_name":"Клиент А"}'),
  ('00000000-0000-0000-0000-000000002683', 'rq-b@test.local', '{"account_role":"client","full_name":"Клиент Б"}'),
  ('00000000-0000-0000-0000-000000002684', 'rq-c@test.local', '{"account_role":"client","full_name":"Клиент В"}'),
  ('00000000-0000-0000-0000-000000002685', 'rq-other@test.local', '{"account_role":"trainer","full_name":"Другой Тренер"}'),
  ('00000000-0000-0000-0000-000000002686', 'rq-pending@test.local', '{"account_role":"trainer","full_name":"Ждущий Тренер"}'),
  ('00000000-0000-0000-0000-000000002687', 'rq-s@test.local', '{"account_role":"client","full_name":"Посторонний"}');
update public.profiles set trainer_verified_at = now() where account_role = 'trainer' and trainer_verified_at is null;

-- The queue counts workouts finished after the queue was switched on (the release); the test moves
-- that moment a week back so the fixtures fall inside, and one workout before it.
update private.review_queue_settings set starts_at = now() - interval '7 days';

select tests.login('00000000-0000-0000-0000-000000002681');
insert into public.trainer_clients (trainer_id, client_id, requested_by)
select '00000000-0000-0000-0000-000000002681', c, '00000000-0000-0000-0000-000000002681'
  from unnest(array['00000000-0000-0000-0000-000000002682', '00000000-0000-0000-0000-000000002683',
                    '00000000-0000-0000-0000-000000002684']::uuid[]) c;
reset role;
select tests.login('00000000-0000-0000-0000-000000002686');
insert into public.trainer_clients (trainer_id, client_id, requested_by) values
  ('00000000-0000-0000-0000-000000002686', '00000000-0000-0000-0000-000000002682', '00000000-0000-0000-0000-000000002686');
reset role;
do $$
declare c uuid;
begin
  foreach c in array array['00000000-0000-0000-0000-000000002682', '00000000-0000-0000-0000-000000002683',
                           '00000000-0000-0000-0000-000000002684']::uuid[] loop
    perform tests.login(c);
    perform public.respond_trainer_client(id, true) from public.trainer_clients
      where client_id = c and trainer_id = '00000000-0000-0000-0000-000000002681';
    reset role;
  end loop;
end $$;

-- workouts: T assigns; A also builds one of their own
select tests.login('00000000-0000-0000-0000-000000002681');
insert into public.exercises (id, name) values ('00000000-0000-0000-0000-00000002681a', 'Присед');
insert into public.workout_templates (id, title) values ('00000000-0000-0000-0000-0000000268a1', 'Ноги');
insert into public.workout_template_exercises (template_id, exercise_id, position, target_sets, target_reps, target_weight_kg) values
  ('00000000-0000-0000-0000-0000000268a1', '00000000-0000-0000-0000-00000002681a', 1, 3, 10, 60);
select public.create_session_from_template('00000000-0000-0000-0000-0000000268a1', '00000000-0000-0000-0000-000000002682', current_date - 3) as s_prev \gset
select public.create_session_from_template('00000000-0000-0000-0000-0000000268a1', '00000000-0000-0000-0000-000000002682', current_date) as s1 \gset
select public.create_session_from_template('00000000-0000-0000-0000-0000000268a1', '00000000-0000-0000-0000-000000002682', current_date - 20) as s_old \gset
select public.create_session_from_template('00000000-0000-0000-0000-0000000268a1', '00000000-0000-0000-0000-000000002682', current_date + 2) as s_planned \gset
select public.create_session_from_template('00000000-0000-0000-0000-0000000268a1', '00000000-0000-0000-0000-000000002683', current_date - 1) as s5 \gset
select public.create_session_from_template('00000000-0000-0000-0000-0000000268a1', '00000000-0000-0000-0000-000000002684', current_date - 1) as s6 \gset
reset role;
select tests.login('00000000-0000-0000-0000-000000002682');
select (public.create_my_session('Своя', current_date,
  '[{"exercise_id":"00000000-0000-0000-0000-00000002681a","sets":1,"reps":10}]') ->> 'session_id') as s_own \gset
reset role;

-- facts and finishing (as the superuser; the finishing trigger notifies the active trainers)
update public.session_sets st set reps = 10, weight_kg = 60, is_completed = true
  from public.session_exercises se where se.id = st.session_exercise_id and se.session_id = :'s_prev';
update public.session_sets st set reps = 8, weight_kg = case st.set_number when 1 then 65 else 62.5 end, is_completed = (st.set_number <= 2), rpe = 8
  from public.session_exercises se where se.id = st.session_exercise_id and se.session_id = :'s1';
update public.session_sets st set reps = 10, is_completed = true
  from public.session_exercises se where se.id = st.session_exercise_id and se.session_id in (:'s_old', :'s5', :'s6', :'s_own');
update public.workout_sessions set status = 'completed' where id in (:'s_prev', :'s1', :'s_old', :'s5', :'s6', :'s_own');
update public.workout_sessions set completed_at = now() - interval '3 days', started_at = now() - interval '3 days 1 hour' where id = :'s_prev';
update public.workout_sessions set completed_at = now() - interval '1 hour', started_at = now() - interval '2 hours',
       perceived_effort = 8, energy_level = 4, fatigue_level = 3, next_load = 'harder', client_notes = 'Колено ок' where id = :'s1';
update public.workout_sessions set completed_at = now() - interval '20 days', started_at = now() - interval '20 days 1 hour' where id = :'s_old';
update public.workout_sessions set completed_at = now() - interval '1 day', started_at = now() - interval '1 day 1 hour' where id in (:'s5', :'s6');
-- the previous workout of A was already reviewed (before this release there was no queue)
update public.workout_sessions set reviewed_at = now() - interval '2 days',
       reviewed_by = '00000000-0000-0000-0000-000000002681' where id = :'s_prev';

-- C's link ends
select tests.login('00000000-0000-0000-0000-000000002681');
select public.end_trainer_client(id) from public.trainer_clients where client_id = '00000000-0000-0000-0000-000000002684' and trainer_id = auth.uid();
reset role;

-- ------------------------------------------------ the trainer: only own active clients' assigned, finished, unreviewed workouts
select tests.login('00000000-0000-0000-0000-000000002681');
select tests.ok((select array_agg(id order by submitted_at) from public.list_review_queue()) = array[:'s5', :'s1']::uuid[],
  'the queue: B''s workout (waits longer) first, then A''s; not the reviewed, the old, the planned, the own or the ended client''s');
select tests.ok((select bool_and(kind = 'workout' and total_count = 2) from public.list_review_queue()), 'kind workout, total 2');
select tests.ok((select client_name = 'Клиент А' and title = 'Ноги' from public.list_review_queue() where id = :'s1'),
  'the client''s name and the title');
select tests.ok((select (summary->>'sets_done')::int = 2 and (summary->>'sets_planned')::int = 3 and (summary->>'effort')::int = 8
                    and (summary->>'energy')::int = 4 and (summary->>'fatigue')::int = 3 and summary->>'comment' = 'Колено ок'
                    and summary->>'next_load' = 'harder'
                   from public.list_review_queue() where id = :'s1'),
  'the summary: sets done of planned, RPE, energy, fatigue, next load, comment');
select tests.ok((select summary->'progress' = '[{"name": "Присед", "was": 60, "now": 65}]'::jsonb
                   from public.list_review_queue() where id = :'s1'),
  '«Было → стало»: the best weight against the previous workout with the exercise');
select tests.ok((select count(*) from public.list_review_queue('workout')) = 2, 'p_kind workout: the same two');
select tests.ok((select count(*) from public.list_review_queue('checkin')) = 0, 'p_kind checkin: nothing yet');
select tests.fails_with($$select * from public.list_review_queue('foo')$$, '22023', 'an unknown kind is rejected');
select tests.ok((select count(*) from public.list_review_queue(null, 1)) = 1
                and (select total_count from public.list_review_queue(null, 1)) = 2, 'p_limit cuts the rows, total_count stays 2');
reset role;

-- ------------------------------------------------ others see nothing
select tests.login('00000000-0000-0000-0000-000000002685');
select tests.ok((select count(*) from public.list_review_queue()) = 0, 'a trainer without a link sees nothing');
reset role;
select tests.login('00000000-0000-0000-0000-000000002686');
select tests.ok((select count(*) from public.list_review_queue()) = 0, 'a trainer with a pending link sees nothing');
reset role;
select tests.login('00000000-0000-0000-0000-000000002682');
select tests.ok((select count(*) from public.list_review_queue()) = 0, 'a client sees nothing');
reset role;
set role anon;
select tests.fails($$select * from public.list_review_queue()$$, 'anon cannot read the queue');
select tests.fails(format($$select public.mark_reviewed('workout', %L)$$, :'s1'), 'anon cannot mark');
reset role;

-- ------------------------------------------------ nobody writes reviewed_at / reviewed_by directly
select tests.login('00000000-0000-0000-0000-000000002682');
select tests.fails_with(format($$update public.workout_sessions set reviewed_at = now() where id = %L$$, :'s1'), '42501',
  'the client cannot mark their workout reviewed');
reset role;
select tests.login('00000000-0000-0000-0000-000000002681');
select tests.fails_with(format($$update public.workout_sessions set reviewed_at = now(), reviewed_by = auth.uid() where id = %L$$, :'s1'), '42501',
  'the trainer cannot write reviewed_at directly either');
reset role;

-- ------------------------------------------------ mark_reviewed: only the active trainer
select tests.login('00000000-0000-0000-0000-000000002682');
select tests.fails_with(format($$select public.mark_reviewed('workout', %L)$$, :'s1'), '42501', 'the client cannot mark_reviewed');
reset role;
select tests.login('00000000-0000-0000-0000-000000002685');
select tests.fails_with(format($$select public.mark_reviewed('workout', %L)$$, :'s1'), '42501', 'another trainer cannot');
reset role;
select tests.login('00000000-0000-0000-0000-000000002686');
select tests.fails_with(format($$select public.mark_reviewed('workout', %L)$$, :'s1'), '42501', 'a pending trainer cannot');
reset role;
select tests.login('00000000-0000-0000-0000-000000002681');
select tests.fails_with(format($$select public.mark_reviewed('workout', %L)$$, :'s6'), '42501', 'the ended trainer cannot (C)');
select tests.fails_with(format($$select public.mark_reviewed('workout', %L)$$, :'s_planned'), '22023', 'a planned workout cannot be reviewed');
select tests.fails_with(format($$select public.mark_reviewed('video', %L)$$, :'s1'), '22023', 'an unknown kind is rejected');
select tests.fails_with($$select public.mark_reviewed('workout', '00000000-0000-0000-0000-0000000268ff')$$, '42501',
  'a missing workout reads as no access');

select public.mark_reviewed('workout', :'s1') as r1 \gset
select tests.ok((select reviewed_at = :'r1'::timestamptz and reviewed_by = auth.uid() from public.workout_sessions where id = :'s1'),
  'mark_reviewed stores when and who');
select tests.ok((select array_agg(id) from public.list_review_queue()) = array[:'s5']::uuid[], 'the reviewed workout leaves the queue');
select tests.ok(public.mark_reviewed('workout', :'s1') = :'r1'::timestamptz, 'a repeated mark is no error and keeps the first time');
select tests.ok((select read_at is not null from public.notifications
                  where user_id = auth.uid() and kind = 'workout_completed' and workout_session_id = :'s1'),
  'the «workout finished» notification of the reviewed workout is read');
reset role;

-- the client sees the mark on their own workout (reading follows the row policy)
select tests.login('00000000-0000-0000-0000-000000002682');
select tests.ok((select reviewed_at is not null from public.workout_sessions where id = :'s1'), 'the client can read reviewed_at of their workout');
reset role;
select tests.login('00000000-0000-0000-0000-000000002687');
select tests.ok((select count(*) from public.workout_sessions where id = :'s1') = 0, 'a stranger does not see the workout');
reset role;

\echo All review queue assertions passed
