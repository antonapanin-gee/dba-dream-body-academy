-- Раунд 4, этап 2, пункт 7 (owner-approved 2026-12-21), DBA-M11 part 1, v1.24.0: the trainer's week
-- calendar (migration 20261221210000). Own fixtures: 2731 = trainer (active link to 2732 and 2733, the
-- link to 2733 is ended later); 2732, 2733 = clients; 2734 = another trainer (active link to 2732).
\set ON_ERROR_STOP 1
set client_min_messages = warning;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000002731', 'cal-trainer@test.local',  '{"account_role":"trainer","full_name":"Тренер Календаря"}'),
  ('00000000-0000-0000-0000-000000002732', 'cal-client@test.local',   '{"account_role":"client","full_name":"Клиент Календаря"}'),
  ('00000000-0000-0000-0000-000000002733', 'cal-client2@test.local',  '{"account_role":"client","full_name":"Бывший Клиент"}'),
  ('00000000-0000-0000-0000-000000002734', 'cal-trainer2@test.local', '{"account_role":"trainer","full_name":"Другой Тренер"}');
update public.profiles set trainer_verified_at = now() where account_role = 'trainer' and trainer_verified_at is null;
select tests.login('00000000-0000-0000-0000-000000002731');
insert into public.trainer_clients (trainer_id, client_id, requested_by) values
  ('00000000-0000-0000-0000-000000002731', '00000000-0000-0000-0000-000000002732', '00000000-0000-0000-0000-000000002731'),
  ('00000000-0000-0000-0000-000000002731', '00000000-0000-0000-0000-000000002733', '00000000-0000-0000-0000-000000002731');
reset role;
select tests.login('00000000-0000-0000-0000-000000002734');
insert into public.trainer_clients (trainer_id, client_id, requested_by) values
  ('00000000-0000-0000-0000-000000002734', '00000000-0000-0000-0000-000000002732', '00000000-0000-0000-0000-000000002734');
reset role;
select tests.login('00000000-0000-0000-0000-000000002732');
select public.respond_trainer_client(id, true) from public.trainer_clients where client_id = auth.uid();
reset role;
select tests.login('00000000-0000-0000-0000-000000002733');
select public.respond_trainer_client(id, true) from public.trainer_clients where client_id = auth.uid();
reset role;

-- Workouts: the trainer assigns three to 2732 (one far away, one cancelled), one to 2733; the other
-- trainer assigns one to 2732; the client creates an own one.
select tests.login('00000000-0000-0000-0000-000000002731');
insert into public.workout_sessions (id, client_id, trainer_id, title, scheduled_on) values
  ('00000000-0000-0000-0000-0000000273a1', '00000000-0000-0000-0000-000000002732', '00000000-0000-0000-0000-000000002731', 'Ноги', current_date),
  ('00000000-0000-0000-0000-0000000273a2', '00000000-0000-0000-0000-000000002732', '00000000-0000-0000-0000-000000002731', 'Спина', current_date - 2),
  ('00000000-0000-0000-0000-0000000273a3', '00000000-0000-0000-0000-000000002732', '00000000-0000-0000-0000-000000002731', 'Далеко', current_date + 60),
  ('00000000-0000-0000-0000-0000000273a4', '00000000-0000-0000-0000-000000002732', '00000000-0000-0000-0000-000000002731', 'Отменена', current_date + 1),
  ('00000000-0000-0000-0000-0000000273b1', '00000000-0000-0000-0000-000000002733', '00000000-0000-0000-0000-000000002731', 'Бывшему', current_date + 1);
update public.workout_sessions set status = 'cancelled' where id = '00000000-0000-0000-0000-0000000273a4';
select public.set_session_time('00000000-0000-0000-0000-0000000273a1', (current_date + time '18:30') at time zone 'UTC');
reset role;
select tests.login('00000000-0000-0000-0000-000000002734');
insert into public.workout_sessions (id, client_id, trainer_id, title, scheduled_on) values
  ('00000000-0000-0000-0000-0000000273c1', '00000000-0000-0000-0000-000000002732', '00000000-0000-0000-0000-000000002734', 'От другого', current_date);
reset role;
select tests.login('00000000-0000-0000-0000-000000002732');
insert into public.workout_sessions (id, client_id, title, scheduled_on) values ('00000000-0000-0000-0000-0000000273d1', '00000000-0000-0000-0000-000000002732', 'Своя', current_date);
reset role;

-- ------------------------------------------------ the trainer's week
select tests.login('00000000-0000-0000-0000-000000002731');
select tests.ok((select count(*) from public.list_trainer_week(current_date - 7, current_date + 7)) = 3,
  'the week: own assigned workouts of active clients, cancelled ones left out');
select tests.ok((select array_agg(title order by scheduled_on, title) from public.list_trainer_week(current_date - 7, current_date + 7))
  = array['Спина', 'Ноги', 'Бывшему'], 'sorted by day');
select tests.ok((select client_name from public.list_trainer_week(current_date, current_date) where title = 'Ноги') = 'Клиент Календаря'
  and (select scheduled_at from public.list_trainer_week(current_date, current_date) where title = 'Ноги') is not null
  and (select status from public.list_trainer_week(current_date, current_date) where title = 'Ноги') = 'planned'
  and (select source from public.list_trainer_week(current_date, current_date) where title = 'Ноги') = 'trainer',
  'a row has the client''s name, the time, the status and the source');
select tests.ok(not exists (select 1 from public.list_trainer_week(current_date - 7, current_date + 7) where title in ('От другого', 'Своя')),
  'another trainer''s and the client''s own workouts are not in the calendar');
select tests.ok((select count(*) from public.list_trainer_week(current_date + 59, current_date + 61)) = 1, 'any period of up to 42 days');
select tests.fails_with($$select * from public.list_trainer_week(current_date, current_date + 42)$$, '22023', 'a period over 42 days is refused');
select tests.fails_with($$select * from public.list_trainer_week(current_date, current_date - 1)$$, '22023', 'an inverted period is refused');
select tests.fails_with($$select * from public.list_trainer_week(null, current_date)$$, '22023', 'a missing date is refused');
reset role;

-- ------------------------------------------------ an ended link leaves the calendar
select tests.login('00000000-0000-0000-0000-000000002733');
select public.end_trainer_client(id) from public.trainer_clients where client_id = auth.uid() and trainer_id = '00000000-0000-0000-0000-000000002731';
reset role;
select tests.login('00000000-0000-0000-0000-000000002731');
select tests.ok(not exists (select 1 from public.list_trainer_week(current_date - 7, current_date + 7) where title = 'Бывшему'),
  'a former client''s workouts leave the calendar');
reset role;

-- ------------------------------------------------ «Перенести»: only the date moves (the time moves with it)
select tests.login('00000000-0000-0000-0000-000000002731');
select scheduled_at as cal_before from public.workout_sessions where id = '00000000-0000-0000-0000-0000000273a1' \gset
select tests.ok(public.reschedule_assigned_session('00000000-0000-0000-0000-0000000273a1', current_date + 3) = current_date + 3,
  'the trainer moves a planned workout to another day');
select tests.ok((select scheduled_on from public.workout_sessions where id = '00000000-0000-0000-0000-0000000273a1') = current_date + 3
  and (select title from public.workout_sessions where id = '00000000-0000-0000-0000-0000000273a1') = 'Ноги',
  'the day changes, the title stays');
select tests.ok((select scheduled_at from public.workout_sessions where id = '00000000-0000-0000-0000-0000000273a1')
  = :'cal_before'::timestamptz + interval '3 days', 'the time of day moves with the date');
select tests.fails_with($$select public.reschedule_assigned_session('00000000-0000-0000-0000-0000000273a1', null)$$, '22023', 'a missing date is refused');
select tests.fails_with($$select public.reschedule_assigned_session('00000000-0000-0000-0000-0000000273d1', current_date + 1)$$, '42501',
  'the client''s own workout cannot be moved by the trainer');
select tests.fails_with($$select public.reschedule_assigned_session('00000000-0000-0000-0000-0000000273b1', current_date + 2)$$, '42501',
  'a former client''s workout cannot be moved');
select tests.fails_with($$select public.reschedule_assigned_session('00000000-0000-0000-0000-0000000273ff', current_date + 2)$$, '42501',
  'an unknown workout is refused');
reset role;
update public.workout_sessions set status = 'in_progress' where id = '00000000-0000-0000-0000-0000000273a2';
select tests.login('00000000-0000-0000-0000-000000002731');
select tests.fails_with($$select public.reschedule_assigned_session('00000000-0000-0000-0000-0000000273a2', current_date + 2)$$, '55000',
  'a started workout cannot be moved');
reset role;
select tests.login('00000000-0000-0000-0000-000000002734');
select tests.fails_with($$select public.reschedule_assigned_session('00000000-0000-0000-0000-0000000273a1', current_date + 5)$$, '42501',
  'another trainer cannot move it');
reset role;
select tests.login('00000000-0000-0000-0000-000000002732');
select tests.fails_with($$select public.reschedule_assigned_session('00000000-0000-0000-0000-0000000273a1', current_date + 5)$$, '42501',
  'the client cannot move an assigned workout');
reset role;
set role anon;
select tests.fails($$select public.reschedule_assigned_session('00000000-0000-0000-0000-0000000273a1', current_date + 5)$$, 'anon cannot move it');
reset role;

-- ------------------------------------------------ who may call it
select tests.login('00000000-0000-0000-0000-000000002734');
select tests.ok((select count(*) from public.list_trainer_week(current_date - 7, current_date + 7)) = 1, 'another trainer sees only their own');
reset role;
select tests.login('00000000-0000-0000-0000-000000002732');
select tests.fails_with($$select * from public.list_trainer_week(current_date, current_date + 6)$$, '42501', 'a client cannot call it');
reset role;
set role anon;
select tests.fails($$select * from public.list_trainer_week(current_date, current_date + 6)$$, 'anon cannot call it');
reset role;

\echo 'All trainer week calendar assertions passed'
