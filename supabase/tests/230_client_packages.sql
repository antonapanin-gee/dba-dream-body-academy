-- Раунд 3, этап 2 — DBA-M16 «Оплаты и пакеты» (migration 20261220100000).
-- Own fixtures: 2301 = trainer (active link to 2302); 2302 = client; 2303 = another client
-- (no link); 2304 = another trainer; 2305 = a client whose link with 2301 has ended.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000002301', 'pkg-trainer@test.local',  '{"account_role":"trainer","full_name":"Тренер Пакетов"}'),
  ('00000000-0000-0000-0000-000000002302', 'pkg-client@test.local',   '{"account_role":"client","full_name":"Клиент Пакета"}'),
  ('00000000-0000-0000-0000-000000002303', 'pkg-other@test.local',    '{"account_role":"client","full_name":"Чужой Клиент"}'),
  ('00000000-0000-0000-0000-000000002304', 'pkg-stranger@test.local', '{"account_role":"trainer","full_name":"Чужой Тренер"}'),
  ('00000000-0000-0000-0000-000000002305', 'pkg-ended@test.local',    '{"account_role":"client","full_name":"Бывший Клиент"}');
update public.profiles set trainer_verified_at = now() where account_role = 'trainer' and trainer_verified_at is null;
insert into public.trainer_clients (trainer_id, client_id, requested_by, status, started_at) values
  ('00000000-0000-0000-0000-000000002301', '00000000-0000-0000-0000-000000002302', '00000000-0000-0000-0000-000000002301', 'active', now()),
  ('00000000-0000-0000-0000-000000002301', '00000000-0000-0000-0000-000000002305', '00000000-0000-0000-0000-000000002301', 'ended', now() - interval '30 days');

-- ------------------------------------------------ create
select tests.login('00000000-0000-0000-0000-000000002301');
select tests.fails($$insert into public.client_packages (trainer_id, client_id, title, sessions_total)
  values (auth.uid(), '00000000-0000-0000-0000-000000002302', 'Прямая вставка', 8)$$,
  'packages are not written directly (RPCs only)');
select tests.fails_with($$select public.create_client_package('00000000-0000-0000-0000-000000002303', 'Пакет 8', 8, current_date, null, false, null)$$,
  '42501', 'no package for a client without an active link');
select tests.fails_with($$select public.create_client_package('00000000-0000-0000-0000-000000002305', 'Пакет 8', 8, current_date, null, false, null)$$,
  '42501', 'no package for a former client');
select tests.fails_with($$select public.create_client_package('00000000-0000-0000-0000-000000002302', 'Пакет', 0, current_date, null, false, null)$$,
  '22023', 'at least one session');
select tests.fails_with($$select public.create_client_package('00000000-0000-0000-0000-000000002302', 'Пакет', 8, current_date, current_date - 1, false, null)$$,
  '22023', 'the end date is not before the start');
select tests.fails_with($$select public.create_client_package('00000000-0000-0000-0000-000000002302', '  ', 8, current_date, null, false, null)$$,
  '22023', 'a title is required');
select (public.create_client_package('00000000-0000-0000-0000-000000002302', 'Пакет 8 тренировок', 8,
  current_date - 3, current_date + 30, false, 'Оплата наличными')).id as pkg \gset
select tests.ok((select sessions_used = 0 and paid_at is null and status = 'active' and trainer_id = auth.uid()
                   from public.client_packages where id = :'pkg'), 'a new package: 0 used, not paid, active, owned by the trainer');
select tests.fails_with($$select public.create_client_package('00000000-0000-0000-0000-000000002302', 'Второй', 4, current_date, null, false, null)$$,
  'P0001', 'one active package per client at a time');
reset role;

-- ------------------------------------------------ who sees it
select tests.login('00000000-0000-0000-0000-000000002302');
select tests.ok(tests.count_rows($$select 1 from public.client_packages$$) = 1, 'the client sees his package');
select tests.fails(format($$select public.set_package_paid(%L, true)$$, :'pkg'), 'the client cannot mark the payment');
select tests.fails(format($$select public.adjust_package_sessions(%L, -1)$$, :'pkg'), 'the client cannot change the sessions');
select tests.fails(format($$update public.client_packages set sessions_used = 0 where id = %L$$, :'pkg'), 'no direct update');
reset role;
select tests.login('00000000-0000-0000-0000-000000002303');
select tests.ok(tests.count_rows($$select 1 from public.client_packages$$) = 0, 'another client sees nothing');
reset role;
select tests.login('00000000-0000-0000-0000-000000002304');
select tests.ok(tests.count_rows($$select 1 from public.client_packages$$) = 0, 'another trainer sees nothing');
select tests.fails_with(format($$select public.set_package_paid(%L, true)$$, :'pkg'), '42501', 'another trainer cannot mark the payment');
reset role;
set role anon;
select tests.fails($$select * from public.client_packages$$, 'anon reads nothing');
reset role;
-- a package from the time of the ended link: the client keeps it, the former trainer no longer sees it
insert into public.client_packages (trainer_id, client_id, title, sessions_total, sessions_used, starts_on, status, closed_at)
  values ('00000000-0000-0000-0000-000000002301', '00000000-0000-0000-0000-000000002305', 'Старый пакет', 4, 4, current_date - 60, 'closed', now() - interval '30 days');
select tests.login('00000000-0000-0000-0000-000000002305');
select tests.ok(tests.count_rows($$select 1 from public.client_packages$$) = 1, 'a former client still sees his old package');
reset role;
select tests.login('00000000-0000-0000-0000-000000002301');
select tests.ok(tests.count_rows($$select 1 from public.client_packages where client_id = '00000000-0000-0000-0000-000000002305'$$) = 0,
  'the former trainer no longer sees the package of the ended link');
reset role;

-- ------------------------------------------------ the trainer marks the payment
select tests.login('00000000-0000-0000-0000-000000002301');
select public.set_package_paid(:'pkg', true);
select tests.ok((select paid_at is not null and paid_marked_by = auth.uid() from public.client_packages where id = :'pkg'),
  'paid: when and by whom');
select public.set_package_paid(:'pkg', false);
select tests.ok((select paid_at is null and paid_marked_by is null from public.client_packages where id = :'pkg'), 'the mark can be undone');
select public.set_package_paid(:'pkg', true);
reset role;

-- ------------------------------------------------ completed trainer workouts use up sessions
insert into public.workout_sessions (id, client_id, trainer_id, title, scheduled_on, created_by) values
  ('00000000-0000-0000-0000-0000000023a1', '00000000-0000-0000-0000-000000002302', '00000000-0000-0000-0000-000000002301', 'Ноги', current_date, '00000000-0000-0000-0000-000000002301'),
  ('00000000-0000-0000-0000-0000000023a2', '00000000-0000-0000-0000-000000002302', '00000000-0000-0000-0000-000000002301', 'Спина', current_date, '00000000-0000-0000-0000-000000002301');
update public.workout_sessions set status = 'completed' where id = '00000000-0000-0000-0000-0000000023a1';
select tests.ok((select sessions_used = 1 from public.client_packages where id = :'pkg'), 'a completed trainer workout uses one session');
select tests.ok((select package_id = :'pkg' from public.workout_sessions where id = '00000000-0000-0000-0000-0000000023a1'),
  'the workout remembers its package');
select tests.login('00000000-0000-0000-0000-000000002302');
update public.workout_sessions set package_id = null where id = '00000000-0000-0000-0000-0000000023a1';
reset role;
select tests.ok((select package_id = :'pkg' from public.workout_sessions where id = '00000000-0000-0000-0000-0000000023a1'),
  'package_id is not written by the app (a direct change is ignored)');
update public.workout_sessions set client_notes = 'ок' where id = '00000000-0000-0000-0000-0000000023a1';
select tests.ok((select sessions_used = 1 from public.client_packages where id = :'pkg'), 'another update of a completed workout counts nothing');
-- the client's own workout does not use the trainer's package
insert into public.workout_sessions (id, client_id, title, scheduled_on, created_by) values
  ('00000000-0000-0000-0000-0000000023a3', '00000000-0000-0000-0000-000000002302', 'Своя пробежка', current_date, '00000000-0000-0000-0000-000000002302');
update public.workout_sessions set status = 'completed' where id = '00000000-0000-0000-0000-0000000023a3';
select tests.ok((select sessions_used = 1 from public.client_packages where id = :'pkg'), 'the client''s own workout does not count');

-- ------------------------------------------------ manual corrections
select tests.login('00000000-0000-0000-0000-000000002301');
select public.adjust_package_sessions(:'pkg', 1);
select tests.ok((select sessions_used = 2 from public.client_packages where id = :'pkg'), '+1: a session done offline');
select tests.fails_with(format($$select public.adjust_package_sessions(%L, -3)$$, :'pkg'), '22023', 'used cannot go below zero');
select tests.fails_with(format($$select public.adjust_package_sessions(%L, 7)$$, :'pkg'), '22023', 'used cannot exceed the total');
select tests.fails_with(format($$select public.update_client_package(%L, 'Пакет', 1, current_date + 30, null)$$, :'pkg'), '22023',
  'the total cannot drop below the used sessions');
select public.update_client_package(:'pkg', 'Пакет 3 тренировки', 3, current_date + 5, null);
select tests.ok((select title = 'Пакет 3 тренировки' and sessions_total = 3 and ends_on = current_date + 5 and note is null
                   from public.client_packages where id = :'pkg'), 'the trainer edits title, total, end date, note');
reset role;
-- the last session: the package is used up, the next workout is not counted
update public.workout_sessions set status = 'completed' where id = '00000000-0000-0000-0000-0000000023a2';
select tests.ok((select sessions_used = 3 from public.client_packages where id = :'pkg'), 'the last session is used');
insert into public.workout_sessions (id, client_id, trainer_id, title, scheduled_on, created_by) values
  ('00000000-0000-0000-0000-0000000023a4', '00000000-0000-0000-0000-000000002302', '00000000-0000-0000-0000-000000002301', 'Сверх пакета', current_date, '00000000-0000-0000-0000-000000002301');
update public.workout_sessions set status = 'completed' where id = '00000000-0000-0000-0000-0000000023a4';
select tests.ok((select sessions_used = 3 from public.client_packages where id = :'pkg')
                and (select package_id is null from public.workout_sessions where id = '00000000-0000-0000-0000-0000000023a4'),
  'a used-up package takes no more workouts');

-- ------------------------------------------------ close and start a new one
select tests.login('00000000-0000-0000-0000-000000002301');
select public.close_client_package(:'pkg');
select tests.ok((select status = 'closed' and closed_at is not null from public.client_packages where id = :'pkg'), 'closed');
select tests.fails_with(format($$select public.adjust_package_sessions(%L, -1)$$, :'pkg'), '22023', 'a closed package is not changed');
select (public.create_client_package('00000000-0000-0000-0000-000000002302', 'Пакет 12', 12, current_date, null, true, null)).id as pkg2 \gset
select tests.ok((select paid_at is not null from public.client_packages where id = :'pkg2'), 'a package can be created as paid');
select tests.ok(tests.count_rows($$select 1 from public.client_packages where client_id = '00000000-0000-0000-0000-000000002302'$$) = 2,
  'history: the closed package stays visible');
reset role;

-- un-completing a workout gives its session back
insert into public.workout_sessions (id, client_id, trainer_id, title, scheduled_on, created_by) values
  ('00000000-0000-0000-0000-0000000023a5', '00000000-0000-0000-0000-000000002302', '00000000-0000-0000-0000-000000002301', 'Грудь', current_date, '00000000-0000-0000-0000-000000002301');
update public.workout_sessions set status = 'completed' where id = '00000000-0000-0000-0000-0000000023a5';
select tests.ok((select sessions_used = 1 from public.client_packages where id = :'pkg2'), 'the new package takes the next workout');
update public.workout_sessions set status = 'planned', completed_at = null where id = '00000000-0000-0000-0000-0000000023a5';
select tests.ok((select sessions_used = 0 from public.client_packages where id = :'pkg2')
                and (select package_id is null from public.workout_sessions where id = '00000000-0000-0000-0000-0000000023a5'),
  'un-completing gives the session back');

-- deleting a package (or a user, which cascades) clears the workouts' package_id (the FK's
-- «on delete set null» must get through the trigger that otherwise keeps package_id)
update public.workout_sessions set status = 'completed' where id = '00000000-0000-0000-0000-0000000023a5';
select tests.ok((select package_id is not null from public.workout_sessions where id = '00000000-0000-0000-0000-0000000023a5'), 'the workout uses the package again');
delete from public.client_packages where id = :'pkg2';
select tests.ok((select package_id is null and status = 'completed' from public.workout_sessions where id = '00000000-0000-0000-0000-0000000023a5'),
  'a deleted package leaves the workout completed, without package_id');
delete from auth.users where id = '00000000-0000-0000-0000-000000002301';
select tests.ok(not exists (select 1 from public.profiles where id = '00000000-0000-0000-0000-000000002301')
                and not exists (select 1 from public.client_packages where trainer_id = '00000000-0000-0000-0000-000000002301'),
  'a trainer with packages and used sessions can be deleted');

\echo All client package assertions passed
