-- DBA-M09 правка 2(в) (owner-approved 2026-12-18): «Показать тренеру» — the client shares
-- their own workout in the direct thread with their active trainer (migration 20261218130000).
-- Own fixtures: 1801 = trainer (active link to 1802); 1802 = client; 1803 = another client;
-- 1804 = a former trainer of 1802 (link accepted, then ended).
\set ON_ERROR_STOP 1
set client_min_messages = warning;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000001801', 'share-trainer@test.local', '{"account_role":"trainer","full_name":"Тренер Показа"}'),
  ('00000000-0000-0000-0000-000000001802', 'share-client@test.local',  '{"account_role":"client","full_name":"Клиент Показа"}'),
  ('00000000-0000-0000-0000-000000001803', 'share-other@test.local',   '{"account_role":"client","full_name":"Другой Показа"}'),
  ('00000000-0000-0000-0000-000000001804', 'share-former@test.local',  '{"account_role":"trainer","full_name":"Бывший Тренер"}');
-- Fixture trainers are verified (round 3 stage 1, migration 20261220090000; tested in 220).
update public.profiles set trainer_verified_at = now() where account_role = 'trainer' and trainer_verified_at is null;
-- a global catalogue exercise (no owner): visible to every client
insert into public.exercises (id, name, owner_id) values ('00000000-0000-0000-0000-00000001801a', 'Присед показа', null);
select tests.login('00000000-0000-0000-0000-000000001801');
insert into public.trainer_clients (trainer_id, client_id, requested_by) values
  ('00000000-0000-0000-0000-000000001801', '00000000-0000-0000-0000-000000001802', '00000000-0000-0000-0000-000000001801');
insert into public.workout_templates (id, title) values ('00000000-0000-0000-0000-0000000180a1', 'Назначенная');
insert into public.workout_template_exercises (template_id, exercise_id, position, target_sets, target_reps, target_weight_kg) values
  ('00000000-0000-0000-0000-0000000180a1', '00000000-0000-0000-0000-00000001801a', 1, 3, 10, 50);
reset role;
select tests.login('00000000-0000-0000-0000-000000001804');
insert into public.trainer_clients (trainer_id, client_id, requested_by) values
  ('00000000-0000-0000-0000-000000001804', '00000000-0000-0000-0000-000000001802', '00000000-0000-0000-0000-000000001804');
reset role;
select tests.login('00000000-0000-0000-0000-000000001802');
select public.respond_trainer_client(id, true) from public.trainer_clients where client_id = auth.uid();
reset role;

-- the trainer assigns one workout; the client creates an own one; another client too
select tests.login('00000000-0000-0000-0000-000000001801');
select public.create_session_from_template('00000000-0000-0000-0000-0000000180a1', '00000000-0000-0000-0000-000000001802', current_date) as tsid \gset
reset role;
select tests.login('00000000-0000-0000-0000-000000001803');
select (public.create_my_session('Чужая своя', current_date, '[{"exercise_id":"00000000-0000-0000-0000-00000001801a"}]') ->> 'session_id') as xsid \gset
reset role;
select tests.login('00000000-0000-0000-0000-000000001802');
select (public.create_my_session('Моя для показа', current_date, '[{"exercise_id":"00000000-0000-0000-0000-00000001801a","sets":2}]') ->> 'session_id') as osid \gset
select public.start_direct_conversation('00000000-0000-0000-0000-000000001801') as conv \gset
select public.start_direct_conversation('00000000-0000-0000-0000-000000001804') as oldconv \gset

-- ------------------------------------------------ the client shares their own workout with the trainer
insert into public.messages (conversation_id, kind, body, workout_session_id)
  values (:'conv', 'text', 'Моя тренировка: Моя для показа', :'osid');
select tests.ok((select count(*) from public.messages where conversation_id = :'conv' and workout_session_id = :'osid') = 1,
  'the client shared their own workout with the active trainer');
-- an ordinary message still works
insert into public.messages (conversation_id, kind, body) values (:'conv', 'text', 'Привет');
select tests.ok((select count(*) from public.messages where conversation_id = :'conv') = 2, 'ordinary messages are unaffected');

-- ------------------------------------------------ refusals
select tests.fails_with(format($$insert into public.messages (conversation_id, kind, body, workout_session_id) values (%L, 'text', 'x', %L)$$, :'conv', :'tsid'),
  '42501', 'the trainer''s assigned workout cannot be shared as «my» workout');
select tests.fails_with(format($$insert into public.messages (conversation_id, kind, body, workout_session_id) values (%L, 'text', 'x', %L)$$, :'conv', :'xsid'),
  '42501', 'another client''s workout cannot be shared');
reset role;

-- the link with 1804 ends: the old thread is closed, nothing can be shared there
select tests.login('00000000-0000-0000-0000-000000001804');
select public.end_trainer_client(id) from public.trainer_clients where trainer_id = auth.uid() and client_id = '00000000-0000-0000-0000-000000001802';
reset role;
select tests.login('00000000-0000-0000-0000-000000001802');
select tests.fails(format($$insert into public.messages (conversation_id, kind, body, workout_session_id) values (%L, 'text', 'x', %L)$$, :'oldconv', :'osid'),
  'a workout cannot be shared with a former trainer');
reset role;

-- a trainer cannot attach the client's workout to a message of their own
select tests.login('00000000-0000-0000-0000-000000001801');
select tests.fails_with(format($$insert into public.messages (conversation_id, kind, body, workout_session_id) values (%L, 'text', 'смотри', %L)$$, :'conv', :'osid'),
  '42501', 'only the client can share their own workout');
-- the trainer sees the card and can open the workout (read-only — edits stay refused, test 170)
select tests.ok((select workout_session_id = :'osid' from public.messages where conversation_id = :'conv' and body like 'Моя тренировка:%'),
  'the trainer reads the shared message with its workout link');
select tests.ok((select title = 'Моя для показа' and source = 'client' from public.workout_sessions where id = :'osid'),
  'the trainer can open the shared workout');
-- the trainer answers in the same thread
insert into public.messages (conversation_id, kind, body) values (:'conv', 'text', 'Хорошо, добавь вес');
reset role;

-- another client sees nothing
select tests.login('00000000-0000-0000-0000-000000001803');
select tests.ok((select count(*) from public.messages where workout_session_id = :'osid') = 0, 'another client does not see the shared message');
reset role;

\echo 'All workout share assertions passed'
