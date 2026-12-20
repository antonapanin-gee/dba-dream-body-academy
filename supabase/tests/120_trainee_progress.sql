-- DBA-M08 trainee progress RPC (migration 20261217091000, step C).
-- Runs after 010..105. Own fixtures:
--   1721 = trainer; 1722 = his active client (full progress history);
--   1724 = his active client with no data at all; 1723 = stranger trainer;
--   1725 = former trainer of 1722 (link accepted, then ended).
-- Session dates are relative to current_date so the ISO-week assertions
-- (streak = 3 consecutive weeks) hold on any weekday: completions sit
-- exactly 7 days apart, i.e. always in consecutive ISO weeks.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000001721', 'progress-trainer@test.local', '{"account_role":"trainer","full_name":"Тренер Прогресс"}'),
  ('00000000-0000-0000-0000-000000001722', 'progress-client@test.local',  '{"account_role":"client","full_name":"Клиент Прогресс"}'),
  ('00000000-0000-0000-0000-000000001723', 'progress-stranger@test.local','{"account_role":"trainer","full_name":"Чужой Тренер"}'),
  ('00000000-0000-0000-0000-000000001724', 'progress-empty@test.local',    '{"account_role":"client","full_name":"Клиент Пустой"}'),
  ('00000000-0000-0000-0000-000000001725', 'progress-former@test.local',   '{"account_role":"trainer","full_name":"Бывший Тренер"}');
-- Fixture trainers are verified (round 3 stage 1, migration 20261220090000; tested in 220).
update public.profiles set trainer_verified_at = now() where account_role = 'trainer' and trainer_verified_at is null;

-- Links: 1721 -> 1722 and 1721 -> 1724 (accepted); 1725 -> 1722 (accepted, ended below).
select tests.login('00000000-0000-0000-0000-000000001721');
insert into public.trainer_clients (trainer_id, client_id, requested_by) values
  ('00000000-0000-0000-0000-000000001721', '00000000-0000-0000-0000-000000001722', '00000000-0000-0000-0000-000000001721'),
  ('00000000-0000-0000-0000-000000001721', '00000000-0000-0000-0000-000000001724', '00000000-0000-0000-0000-000000001721');
reset role;
select tests.login('00000000-0000-0000-0000-000000001725');
insert into public.trainer_clients (trainer_id, client_id, requested_by) values
  ('00000000-0000-0000-0000-000000001725', '00000000-0000-0000-0000-000000001722', '00000000-0000-0000-0000-000000001725');
reset role;
select tests.login('00000000-0000-0000-0000-000000001722');
select public.respond_trainer_client(
  (select id from public.trainer_clients where trainer_id = '00000000-0000-0000-0000-000000001721' and client_id = auth.uid()), true);
select public.respond_trainer_client(
  (select id from public.trainer_clients where trainer_id = '00000000-0000-0000-0000-000000001725' and client_id = auth.uid()), true);
reset role;
select tests.login('00000000-0000-0000-0000-000000001724');
select public.respond_trainer_client(
  (select id from public.trainer_clients where client_id = auth.uid()), true);
reset role;
select tests.login('00000000-0000-0000-0000-000000001725');
select public.end_trainer_client(
  (select id from public.trainer_clients where trainer_id = auth.uid() and status = 'active'));
reset role;

-- ------------------------------------------------------------- the history
select id as ex1 from public.exercises where owner_id is null order by name limit 1 \gset

insert into public.body_measurements (client_id, measured_at, weight_kg, source) values
  ('00000000-0000-0000-0000-000000001722', (current_date - 30)::timestamptz + time '09:00', 90.0, 'manual'),
  ('00000000-0000-0000-0000-000000001722', (current_date - 15)::timestamptz + time '09:00', 88.5, 'manual'),
  ('00000000-0000-0000-0000-000000001722', (current_date - 1)::timestamptz + time '09:00', 87.0, 'manual');

insert into public.workout_sessions (id, client_id, trainer_id, title, scheduled_on, status, completed_at, perceived_effort) values
  ('e0000000-0000-0000-0000-000000000201', '00000000-0000-0000-0000-000000001722', '00000000-0000-0000-0000-000000001721',
   'Силовая А', current_date - 17, 'completed', (current_date - 17)::timestamptz + time '18:00', 6),
  ('e0000000-0000-0000-0000-000000000202', '00000000-0000-0000-0000-000000001722', '00000000-0000-0000-0000-000000001721',
   'Силовая Б', current_date - 10, 'completed', (current_date - 10)::timestamptz + time '18:00', 7),
  ('e0000000-0000-0000-0000-000000000203', '00000000-0000-0000-0000-000000001722', '00000000-0000-0000-0000-000000001721',
   'Силовая В', current_date - 3, 'completed', (current_date - 3)::timestamptz + time '19:00', 8),
  ('e0000000-0000-0000-0000-000000000204', '00000000-0000-0000-0000-000000001722', '00000000-0000-0000-0000-000000001721',
   'Силовая Г', current_date + 2, 'planned', null, null),
  ('e0000000-0000-0000-0000-000000000205', '00000000-0000-0000-0000-000000001722', '00000000-0000-0000-0000-000000001721',
   'Силовая Д', current_date - 20, 'skipped', null, null);

insert into public.session_exercises (id, session_id, exercise_id, name, position)
select ('f0000000-0000-0000-0000-00000000020' || suffix)::uuid, s.id, e.id, e.name, 1
  from (values ('e0000000-0000-0000-0000-000000000201', '1'),
               ('e0000000-0000-0000-0000-000000000202', '2'),
               ('e0000000-0000-0000-0000-000000000203', '3')) as v(session_id, suffix)
  join public.workout_sessions s on s.id = v.session_id::uuid
  join public.exercises e on e.id = :'ex1';

-- Sets: S(-17): 12x40 done -> tonnage 480, max 40.
--       S(-10): 10x60 + 8x70 done, 6x50 NOT done -> tonnage 1160, max 70.
--       S(-3):  5x100 + 5x90 done -> tonnage 950, max 100.
insert into public.session_sets (session_exercise_id, set_number, reps, weight_kg, is_completed) values
  ('f0000000-0000-0000-0000-000000000201', 1, 12, 40, true),
  ('f0000000-0000-0000-0000-000000000202', 1, 10, 60, true),
  ('f0000000-0000-0000-0000-000000000202', 2, 8, 70, true),
  ('f0000000-0000-0000-0000-000000000202', 3, 6, 50, false),
  ('f0000000-0000-0000-0000-000000000203', 1, 5, 100, true),
  ('f0000000-0000-0000-0000-000000000203', 2, 5, 90, true);

-- The trainer's plan for the newest session (раунд 2, правка 1): 2 sets × 95 kg × 5.
update public.session_sets set target_weight_kg = 95, target_reps = 5
 where session_exercise_id = 'f0000000-0000-0000-0000-000000000203';

-- ------------------------------------------------------------- the RPC
select tests.login('00000000-0000-0000-0000-000000001721');
select public.get_trainee_progress('00000000-0000-0000-0000-000000001722') as prog \gset

select tests.ok(:'prog'::jsonb ->> 'client_id' = '00000000-0000-0000-0000-000000001722', 'progress is for the asked client');
select tests.ok(jsonb_array_length(:'prog'::jsonb -> 'weight') = 3, 'weight: 3 points');
select tests.ok((:'prog'::jsonb -> 'weight' -> 0 ->> 'weight_kg')::numeric = 90.0, 'weight starts at 90');
select tests.ok((:'prog'::jsonb -> 'weight' -> 2 ->> 'weight_kg')::numeric = 87.0, 'weight ends at 87');

select tests.ok(jsonb_array_length(:'prog'::jsonb -> 'upcoming') = 1, 'one upcoming session');
select tests.ok(:'prog'::jsonb -> 'upcoming' -> 0 ->> 'id' = 'e0000000-0000-0000-0000-000000000204', 'upcoming is the planned one');
select tests.ok(jsonb_array_length(:'prog'::jsonb -> 'recent') = 4, 'recent: 3 completed + 1 skipped');
select tests.ok(:'prog'::jsonb -> 'recent' -> 0 ->> 'id' = 'e0000000-0000-0000-0000-000000000203', 'recent starts with the newest completion');
select tests.ok((:'prog'::jsonb -> 'recent' -> 0 ->> 'perceived_effort')::int = 8, 'recent carries the session RPE');
select tests.ok(exists (select 1 from jsonb_array_elements(:'prog'::jsonb -> 'recent') r
                         where r ->> 'status' = 'skipped'), 'the skipped session is marked in recent');

select tests.ok(jsonb_array_length(:'prog'::jsonb -> 'weeks') = 11, 'the strip has 11 weeks (раунд 2, правка 2)');
select tests.ok((:'prog'::jsonb -> 'weeks' -> 5 ->> 'is_current')::boolean
  and (:'prog'::jsonb -> 'weeks' -> 5 ->> 'week_start')::date = date_trunc('week', current_date)::date,
  'the current week is in the middle (index 5 of 11)');
select tests.ok((select count(*) from jsonb_array_elements(:'prog'::jsonb -> 'weeks') w where (w ->> 'is_future')::boolean) = 5
  and (:'prog'::jsonb -> 'weeks' -> 0 ->> 'week_start')::date = date_trunc('week', current_date)::date - 35,
  '5 weeks back, 5 weeks ahead');
select tests.ok((select sum((w ->> 'scheduled')::int) from jsonb_array_elements(:'prog'::jsonb -> 'weeks') w) = 5
  and (select sum((w ->> 'scheduled')::int) from jsonb_array_elements(:'prog'::jsonb -> 'weeks') w
        where (w ->> 'week_start')::date >= date_trunc('week', current_date)::date) >= 1,
  'the planned workout (+2 days) is counted in its week, past ones in theirs');
select tests.ok((select sum((w ->> 'tonnage_kg')::numeric) from jsonb_array_elements(:'prog'::jsonb -> 'weeks') w) = 2590,
  'weekly tonnage sums to 480 + 1160 + 950 (the unfinished set is excluded)');
select tests.ok((select sum((w ->> 'completed')::int) from jsonb_array_elements(:'prog'::jsonb -> 'weeks') w) = 3,
  'the strip counts 3 completed workouts');
select tests.ok((select count(*) from jsonb_array_elements(:'prog'::jsonb -> 'weeks') w where (w ->> 'is_current')::boolean) = 1,
  'exactly one current week');

select tests.ok((:'prog'::jsonb ->> 'streak_weeks')::int = 3, 'soft streak: 3 consecutive weeks with >= 1 completed');
select tests.ok(:'prog'::jsonb ->> 'last_activity_at' is not null, 'last activity is set');

select tests.ok(jsonb_array_length(:'prog'::jsonb -> 'working_weights' -> 'exercises') = 1, 'one exercise in working weights');
select tests.ok(:'prog'::jsonb -> 'working_weights' ->> 'default_exercise_id' = :'ex1', 'the default exercise is the used one');
select tests.ok(jsonb_array_length(:'prog'::jsonb -> 'working_weights' -> 'exercises' -> 0 -> 'points') = 3, 'three working-weight points');
select tests.ok((:'prog'::jsonb -> 'working_weights' -> 'exercises' -> 0 -> 'points' -> 0 ->> 'max_weight_kg')::numeric = 40,
  'points ascend: first is the oldest session max (40)');
select tests.ok((:'prog'::jsonb -> 'working_weights' -> 'exercises' -> 0 -> 'points' -> 2 ->> 'max_weight_kg')::numeric = 100,
  'points ascend: last is the newest session max (100)');
-- правка 1 (раунд 2): the list block of the exercise
select (:'prog'::jsonb -> 'working_weights' -> 'exercises' -> 0) as ww \gset
select tests.ok((:'ww'::jsonb ->> 'last_on')::date = current_date - 3, 'working weights: last execution date');
select tests.ok((:'ww'::jsonb -> 'last' ->> 'sets')::int = 2 and (:'ww'::jsonb -> 'last' ->> 'weight_kg')::numeric = 100
  and (:'ww'::jsonb -> 'last' ->> 'reps')::int = 5, 'working weights: last = 2 sets × 100 kg (reps of the top set)');
select tests.ok((:'ww'::jsonb -> 'plan' ->> 'sets')::int = 2 and (:'ww'::jsonb -> 'plan' ->> 'weight_kg')::numeric = 95,
  'working weights: the trainer plan of that workout = 2 × 95 kg');
select tests.ok(jsonb_array_length(:'ww'::jsonb -> 'history') = 3
  and (:'ww'::jsonb -> 'history' -> 0 ->> 'weight_kg')::numeric = 100
  and (:'ww'::jsonb -> 'history' -> 2 ->> 'weight_kg')::numeric = 40
  and (:'ww'::jsonb -> 'history' -> 1 ->> 'sets')::int = 2, 'working weights: the last 3 executions, newest first (the unfinished set not counted)');
select tests.ok((:'ww'::jsonb ->> 'sessions')::int = 3 and :'ww'::jsonb ->> 'name' is not null, 'working weights: name and execution count');
reset role;

-- ------------------------------------------------------------- access rules
select tests.login('00000000-0000-0000-0000-000000001723');
select tests.fails($$select public.get_trainee_progress('00000000-0000-0000-0000-000000001722')$$,
  'a stranger trainer sees no progress');
reset role;
select tests.login('00000000-0000-0000-0000-000000001725');
select tests.fails($$select public.get_trainee_progress('00000000-0000-0000-0000-000000001722')$$,
  'a former trainer sees no progress after the link ended');
reset role;
select tests.login('00000000-0000-0000-0000-000000001722');
-- Changed by 20261217120000 (owner-approved bug fix 2026-12-17): the client
-- reads their OWN progress for the client card; another client's is refused.
-- Full matrix: 130_client_card.sql.
select tests.ok(public.get_trainee_progress('00000000-0000-0000-0000-000000001722') ->> 'client_id' = '00000000-0000-0000-0000-000000001722',
  'the client reads their own progress');
select tests.fails($$select public.get_trainee_progress('00000000-0000-0000-0000-000000001724')$$,
  'the client cannot read another client''s progress');
reset role;

-- ------------------------------------------------------------- empty client
select tests.login('00000000-0000-0000-0000-000000001721');
select public.get_trainee_progress('00000000-0000-0000-0000-000000001724') as empty_prog \gset
select tests.ok(jsonb_array_length(:'empty_prog'::jsonb -> 'weight') = 0, 'empty client: no weight points');
select tests.ok(jsonb_array_length(:'empty_prog'::jsonb -> 'upcoming') = 0, 'empty client: nothing upcoming');
select tests.ok(jsonb_array_length(:'empty_prog'::jsonb -> 'recent') = 0, 'empty client: nothing recent');
select tests.ok(jsonb_array_length(:'empty_prog'::jsonb -> 'weeks') = 11, 'empty client: the strip still has 11 weeks');
select tests.ok((select sum((w ->> 'tonnage_kg')::numeric) from jsonb_array_elements(:'empty_prog'::jsonb -> 'weeks') w) = 0,
  'empty client: zero tonnage');
select tests.ok((:'empty_prog'::jsonb ->> 'streak_weeks')::int = 0, 'empty client: streak 0');
select tests.ok(:'empty_prog'::jsonb -> 'working_weights' ->> 'default_exercise_id' is null, 'empty client: no default exercise');
select tests.ok(:'empty_prog'::jsonb ->> 'last_activity_at' is null, 'empty client: no activity');
reset role;

-- ------------------------------------------------------------- правка 5: overdue workouts
-- A planned workout whose day has passed stays in `upcoming` for 30 days (the list marks it
-- «просрочена»), nearest first; an older one and finished ones are not upcoming.
insert into public.workout_sessions (id, client_id, trainer_id, title, scheduled_on, status) values
  ('e0000000-0000-0000-0000-000000000206', '00000000-0000-0000-0000-000000001722', '00000000-0000-0000-0000-000000001721',
   'Просроченная', current_date - 5, 'planned'),
  ('e0000000-0000-0000-0000-000000000207', '00000000-0000-0000-0000-000000001722', '00000000-0000-0000-0000-000000001721',
   'Брошенная', current_date - 31, 'planned'),
  ('e0000000-0000-0000-0000-000000000208', '00000000-0000-0000-0000-000000001722', '00000000-0000-0000-0000-000000001721',
   'Без даты', null, 'planned'),
  ('e0000000-0000-0000-0000-000000000209', '00000000-0000-0000-0000-000000001722', '00000000-0000-0000-0000-000000001721',
   'Начатая вчера', current_date - 1, 'in_progress');
select tests.login('00000000-0000-0000-0000-000000001722');
select public.get_trainee_progress('00000000-0000-0000-0000-000000001722') as due_prog \gset
select tests.ok((select string_agg(u ->> 'title', ' | ' order by ord)
                   from jsonb_array_elements(:'due_prog'::jsonb -> 'upcoming') with ordinality as x(u, ord))
  = 'Просроченная | Начатая вчера | Силовая Г | Без даты',
  'upcoming: the overdue one (−5 days) first, then by date, undated last; −31 days is not listed');
select tests.ok(:'due_prog'::jsonb -> 'upcoming' -> 0 ->> 'scheduled_on' = (current_date - 5)::text
  and :'due_prog'::jsonb -> 'upcoming' -> 0 ->> 'status' = 'planned', 'the overdue one keeps its day and status');
select tests.ok(jsonb_array_length(:'due_prog'::jsonb -> 'recent') = 4, 'recent unchanged: overdue planned ones are not finished');
reset role;

select 'All trainee progress assertions passed' as result;
