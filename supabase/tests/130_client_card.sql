-- DBA-M04 client card bug fix (migration 20261217120000, owner-approved 2026-12-17).
-- A newly invited client opens #/client after the questionnaire and must see
-- THEIR OWN card: empty until the trainer assigns something, never another
-- client's data. Own fixtures:
--   1731 = trainer (active link to 1732 and 1734); 1732 = new client, nothing assigned;
--   1733 = stranger client; 1734 = client with one planned session;
--   1735 = former trainer of 1732 (link accepted, then ended).
\set ON_ERROR_STOP 1
set client_min_messages = warning;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000001731', 'card-trainer@test.local', '{"account_role":"trainer","full_name":"Тренер Карточки"}'),
  ('00000000-0000-0000-0000-000000001732', 'card-new@test.local',     '{"account_role":"client","full_name":"Новый Клиент"}'),
  ('00000000-0000-0000-0000-000000001733', 'card-other@test.local',   '{"account_role":"client","full_name":"Другой Клиент"}'),
  ('00000000-0000-0000-0000-000000001734', 'card-busy@test.local',    '{"account_role":"client","full_name":"Клиент С Тренировкой"}'),
  ('00000000-0000-0000-0000-000000001735', 'card-former@test.local',  '{"account_role":"trainer","full_name":"Бывший Тренер Карточки"}');
-- Fixture trainers are verified (round 3 stage 1, migration 20261220090000; tested in 220).
update public.profiles set trainer_verified_at = now() where account_role = 'trainer' and trainer_verified_at is null;

select tests.login('00000000-0000-0000-0000-000000001731');
insert into public.trainer_clients (trainer_id, client_id, requested_by) values
  ('00000000-0000-0000-0000-000000001731', '00000000-0000-0000-0000-000000001732', '00000000-0000-0000-0000-000000001731'),
  ('00000000-0000-0000-0000-000000001731', '00000000-0000-0000-0000-000000001734', '00000000-0000-0000-0000-000000001731');
update public.profiles
   set bio = 'Силовая подготовка', phone = '+7 900 000-00-00',
       trainer_details = '{"info":"Персональный тренер","social":"@card.coach","work":"Клуб Север","credentials":"КМС"}'
 where id = auth.uid();
reset role;
select tests.login('00000000-0000-0000-0000-000000001735');
insert into public.trainer_clients (trainer_id, client_id, requested_by) values
  ('00000000-0000-0000-0000-000000001735', '00000000-0000-0000-0000-000000001732', '00000000-0000-0000-0000-000000001735');
reset role;
select tests.login('00000000-0000-0000-0000-000000001732');
select public.respond_trainer_client(
  (select id from public.trainer_clients where trainer_id = '00000000-0000-0000-0000-000000001731' and client_id = auth.uid()), true);
select public.respond_trainer_client(
  (select id from public.trainer_clients where trainer_id = '00000000-0000-0000-0000-000000001735' and client_id = auth.uid()), true);
reset role;
select tests.login('00000000-0000-0000-0000-000000001734');
select public.respond_trainer_client((select id from public.trainer_clients where client_id = auth.uid()), true);
reset role;
select tests.login('00000000-0000-0000-0000-000000001735');
select public.end_trainer_client(
  (select id from public.trainer_clients where trainer_id = auth.uid() and status = 'active'));
reset role;

insert into public.workout_sessions (client_id, trainer_id, title, scheduled_on, status) values
  ('00000000-0000-0000-0000-000000001734', '00000000-0000-0000-0000-000000001731', 'Назначенная', current_date + 1, 'planned');

-- ------------------------------------------------ the new client's own card
select tests.login('00000000-0000-0000-0000-000000001732');
select public.get_trainee_progress(auth.uid()) as mine \gset
select tests.ok(:'mine'::jsonb ->> 'client_id' = '00000000-0000-0000-0000-000000001732', 'new client: the card is about the signed-in client');
select tests.ok(jsonb_array_length(:'mine'::jsonb -> 'upcoming') = 0, 'new client: no assigned workouts');
select tests.ok(jsonb_array_length(:'mine'::jsonb -> 'recent') = 0, 'new client: no finished workouts');
select tests.ok(jsonb_array_length(:'mine'::jsonb -> 'weight') = 0, 'new client: no weight yet');
select tests.ok((select sum((w ->> 'completed')::int) from jsonb_array_elements(:'mine'::jsonb -> 'weeks') w) = 0,
  'new client: zero completed workouts in every week');
select tests.ok((:'mine'::jsonb ->> 'streak_weeks')::int = 0, 'new client: streak 0');

-- Their trainer for the header «Тренер: <имя>» (active link only).
select tests.ok((select count(*) from public.trainer_clients where client_id = auth.uid() and status = 'active') = 1,
  'new client: exactly one active trainer link (the former one is ended)');
select tests.ok((select p.full_name from public.trainer_clients tc
                   join public.profiles p on p.id = tc.trainer_id
                  where tc.client_id = auth.uid() and tc.status = 'active') = 'Тренер Карточки',
  'new client: reads the active trainer''s name');
-- The trainer card.
select tests.ok((select trainer_details ->> 'social' from public.profiles where id = '00000000-0000-0000-0000-000000001731') = '@card.coach',
  'client reads the trainer card details');
select tests.ok((select bio from public.profiles where id = '00000000-0000-0000-0000-000000001731') = 'Силовая подготовка',
  'client reads the trainer bio');
-- Cannot write the trainer's card.
update public.profiles set trainer_details = '{"info":"взлом"}' where id = '00000000-0000-0000-0000-000000001731';
select tests.ok((select trainer_details ->> 'info' from public.profiles where id = '00000000-0000-0000-0000-000000001731') = 'Персональный тренер',
  'a client cannot change the trainer card');
-- Another client's data stays closed.
select tests.fails($$select public.get_trainee_progress('00000000-0000-0000-0000-000000001734')$$,
  'a client cannot read another client''s progress');
select tests.ok(tests.count_rows($$select 1 from public.workout_sessions where client_id = '00000000-0000-0000-0000-000000001734'$$) = 0,
  'a client sees no sessions of another client');
reset role;

-- ------------------------------------------------ once the trainer assigns
select tests.login('00000000-0000-0000-0000-000000001734');
select public.get_trainee_progress(auth.uid()) as busy \gset
select tests.ok(jsonb_array_length(:'busy'::jsonb -> 'upcoming') = 1, 'assigned workout shows on the client''s own card');
select tests.ok(:'busy'::jsonb -> 'upcoming' -> 0 ->> 'title' = 'Назначенная', 'the assigned workout is the trainer''s one');
reset role;

-- ------------------------------------------------ others
select tests.login('00000000-0000-0000-0000-000000001731');
select tests.ok(public.get_trainee_progress('00000000-0000-0000-0000-000000001732') ->> 'client_id' = '00000000-0000-0000-0000-000000001732',
  'the active trainer still reads the client progress');
reset role;
select tests.login('00000000-0000-0000-0000-000000001735');
select tests.fails($$select public.get_trainee_progress('00000000-0000-0000-0000-000000001732')$$,
  'a former trainer still sees no progress');
reset role;
select tests.login('00000000-0000-0000-0000-000000001733');
select tests.fails($$select public.get_trainee_progress('00000000-0000-0000-0000-000000001732')$$,
  'a stranger client sees no progress');
select tests.fails($$update public.profiles set trainer_details = '[1]'::jsonb where id = auth.uid()$$,
  'trainer_details must be a JSON object');
reset role;
set role anon;
select tests.fails($$select public.get_trainee_progress('00000000-0000-0000-0000-000000001732')$$,
  'anon cannot call the progress RPC');
reset role;

\echo 'All client card assertions passed'
