-- Раунд 3, этап 3 — DBA-M19-3: club packages, the club cash desk and club reminder defaults
-- (migration 20261221120000).
--   * a package of a club client carries the club (taken from the link; also when the client agrees later);
--   * club staff see the club's packages and mark payment like the trainer (owner's decision 4) —
--     nothing else; only while the client is the club's;
--   * club reminder defaults: staff set them, club trainers read them; a trainer's own settings win;
--   * solo trainers, their clients and packages are untouched.
-- Fixtures 2631..2639: 2631 owner (club), 2632 admin (club), 2633 trainer T, 2634 client A (club),
-- 2635 client B (solo at first), 2636 other club owner, 2637 solo trainer, 2638 solo client,
-- 2639 trainer U (club, no own settings, for the reminder queue).
\set ON_ERROR_STOP 1
set client_min_messages = warning;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000002631', 'cp-owner@test.local', '{"account_role":"club","full_name":"Владелец"}'),
  ('00000000-0000-0000-0000-000000002632', 'cp-admin@test.local', '{"account_role":"club","full_name":"Касса"}'),
  ('00000000-0000-0000-0000-000000002633', 'cp-t@test.local',     '{"account_role":"trainer","full_name":"Тренер Т"}'),
  ('00000000-0000-0000-0000-000000002634', 'cp-a@test.local',     '{"account_role":"client","full_name":"Клиент А"}'),
  ('00000000-0000-0000-0000-000000002635', 'cp-b@test.local',     '{"account_role":"client","full_name":"Клиент Б"}'),
  ('00000000-0000-0000-0000-000000002636', 'cp-other@test.local', '{"account_role":"club","full_name":"Другой"}'),
  ('00000000-0000-0000-0000-000000002637', 'cp-solo@test.local',  '{"account_role":"trainer","full_name":"Одиночка"}'),
  ('00000000-0000-0000-0000-000000002638', 'cp-sc@test.local',    '{"account_role":"client","full_name":"Клиент Одиночки"}'),
  ('00000000-0000-0000-0000-000000002639', 'cp-u@test.local',     '{"account_role":"trainer","full_name":"Тренер У"}');
update public.profiles set trainer_verified_at = now()
 where id in ('00000000-0000-0000-0000-000000002633', '00000000-0000-0000-0000-000000002637', '00000000-0000-0000-0000-000000002639');

select tests.login('00000000-0000-0000-0000-000000002631');
insert into public.clubs (id, name, city) values ('c0000000-0000-0000-0000-000000002631', 'Касса Клуба', 'Казань');
reset role;
select tests.login('00000000-0000-0000-0000-000000002636');
insert into public.clubs (id, name, city) values ('c0000000-0000-0000-0000-000000002632', 'Другой Клуб', 'Омск');
reset role;
update public.clubs set verified_at = now() where id in ('c0000000-0000-0000-0000-000000002631', 'c0000000-0000-0000-0000-000000002632');
insert into public.club_memberships (club_id, user_id, role, status, joined_at) values
  ('c0000000-0000-0000-0000-000000002631', '00000000-0000-0000-0000-000000002632', 'admin', 'active', now()),
  ('c0000000-0000-0000-0000-000000002631', '00000000-0000-0000-0000-000000002633', 'trainer', 'active', now()),
  ('c0000000-0000-0000-0000-000000002631', '00000000-0000-0000-0000-000000002639', 'trainer', 'active', now());
insert into public.trainer_clients (trainer_id, client_id, club_id, status, requested_by, started_at) values
  ('00000000-0000-0000-0000-000000002633', '00000000-0000-0000-0000-000000002634', 'c0000000-0000-0000-0000-000000002631', 'active', '00000000-0000-0000-0000-000000002633', now()),
  ('00000000-0000-0000-0000-000000002633', '00000000-0000-0000-0000-000000002635', null, 'active', '00000000-0000-0000-0000-000000002633', now()),
  ('00000000-0000-0000-0000-000000002637', '00000000-0000-0000-0000-000000002638', null, 'active', '00000000-0000-0000-0000-000000002637', now()),
  ('00000000-0000-0000-0000-000000002639', '00000000-0000-0000-0000-000000002638', 'c0000000-0000-0000-0000-000000002631', 'active', '00000000-0000-0000-0000-000000002639', now());

-- ------------------------------------------------ packages carry the club of the link
select tests.login('00000000-0000-0000-0000-000000002633');
select (public.create_client_package('00000000-0000-0000-0000-000000002634', 'Клубный 8', 8)).id as pkg_a \gset
select (public.create_client_package('00000000-0000-0000-0000-000000002635', 'Личный 4', 4)).id as pkg_b \gset
reset role;
select tests.ok((select club_id = 'c0000000-0000-0000-0000-000000002631' from public.client_packages where id = :'pkg_a'), 'a club client''s package is the club''s');
select tests.ok((select club_id is null from public.client_packages where id = :'pkg_b'), 'a solo client''s package is not');
select tests.login('00000000-0000-0000-0000-000000002637');
select (public.create_client_package('00000000-0000-0000-0000-000000002638', 'Одиночный', 5)).id as pkg_s \gset
reset role;

-- ------------------------------------------------ who sees what
select tests.login('00000000-0000-0000-0000-000000002631');
select tests.ok(tests.count_rows(format('select 1 from public.client_packages where id = %L', :'pkg_a')) = 1, 'the owner sees the club package');
select tests.ok(tests.count_rows(format('select 1 from public.client_packages where id in (%L, %L)', :'pkg_b', :'pkg_s')) = 0, 'the owner sees no solo package');
reset role;
select tests.login('00000000-0000-0000-0000-000000002632');
select tests.ok(tests.count_rows(format('select 1 from public.client_packages where id = %L', :'pkg_a')) = 1, 'the admin sees the club package');
reset role;
select tests.login('00000000-0000-0000-0000-000000002636');
select tests.ok(tests.count_rows('select 1 from public.client_packages') = 0, 'another club sees no package');
reset role;
select tests.login('00000000-0000-0000-0000-000000002639');
select tests.ok(tests.count_rows(format('select 1 from public.client_packages where id = %L', :'pkg_a')) = 0, 'another trainer of the club sees no colleague''s package');
reset role;

-- ------------------------------------------------ the cash desk: payment only (owner's decision 4)
select tests.login('00000000-0000-0000-0000-000000002632');
select tests.ok((public.set_package_paid(:'pkg_a', true)).paid_marked_by = '00000000-0000-0000-0000-000000002632', 'the club admin marks the package paid');
select tests.fails_with(format('select public.set_package_paid(%L, true)', :'pkg_b'), '42501', 'not a solo package');
select tests.fails_with(format('select public.update_client_package(%L, %L, 20, null, null)', :'pkg_a', 'Взлом'), '42501', 'staff cannot change the package');
select tests.fails_with(format('select public.adjust_package_sessions(%L, 1)', :'pkg_a'), '42501', 'staff cannot change used sessions');
select tests.fails_with(format('select public.close_client_package(%L)', :'pkg_a'), '42501', 'staff cannot close the package');
reset role;
select tests.login('00000000-0000-0000-0000-000000002631');
select tests.ok((public.set_package_paid(:'pkg_a', false)).paid_at is null, 'the owner takes the mark off');
select public.set_package_paid(:'pkg_a', true);
select public.get_club_overview('c0000000-0000-0000-0000-000000002631') as ov \gset
select tests.ok((select count(*) from jsonb_array_elements((:'ov'::jsonb) -> 'packages') p
  where p ->> 'id' = :'pkg_a' and p ->> 'client_name' = 'Клиент А' and p ->> 'trainer_name' = 'Тренер Т'
    and p ->> 'paid_by_name' = 'Владелец' and (p ->> 'sessions_total')::int = 8) = 1, 'overview: the club package with names and who marked it');
select tests.ok(jsonb_array_length((:'ov'::jsonb) -> 'packages') = 1, 'overview: only club packages');
reset role;
select tests.login('00000000-0000-0000-0000-000000002636');
select tests.fails_with(format('select public.set_package_paid(%L, false)', :'pkg_a'), '42501', 'another club cannot mark it');
reset role;
select tests.login('00000000-0000-0000-0000-000000002633');
select tests.ok((public.set_package_paid(:'pkg_a', false)).paid_at is null, 'the trainer still marks payment too');
select public.set_package_paid(:'pkg_a', true);
reset role;
select tests.login('00000000-0000-0000-0000-000000002634');
select tests.ok(tests.count_rows(format('select 1 from public.client_packages where id = %L and paid_at is not null', :'pkg_a')) = 1, 'the client sees the package as paid');
reset role;

-- ------------------------------------------------ a client who agrees later brings the active package
select tests.login('00000000-0000-0000-0000-000000002633');
select public.attach_link_to_club(id, 'c0000000-0000-0000-0000-000000002631') from public.trainer_clients where client_id = '00000000-0000-0000-0000-000000002635';
reset role;
select tests.ok((select club_id is null from public.client_packages where id = :'pkg_b'), 'a proposal alone moves nothing');
select tests.login('00000000-0000-0000-0000-000000002635');
select public.respond_club_link(id, true) from public.trainer_clients where client_id = auth.uid();
reset role;
select tests.ok((select club_id = 'c0000000-0000-0000-0000-000000002631' from public.client_packages where id = :'pkg_b'), 'the client agreed: the active package is the club''s');

-- ------------------------------------------------ club reminder defaults
select tests.login('00000000-0000-0000-0000-000000002633');
select tests.fails_with($$select public.set_club_reminder_defaults('c0000000-0000-0000-0000-000000002631', true, true, true)$$, '42501', 'a trainer cannot set club defaults');
reset role;
select tests.login('00000000-0000-0000-0000-000000002636');
select tests.fails_with($$select public.set_club_reminder_defaults('c0000000-0000-0000-0000-000000002631', true, true, true)$$, '42501', 'another club cannot');
reset role;
select tests.login('00000000-0000-0000-0000-000000002632');
select tests.fails_with($$select public.set_club_reminder_defaults('c0000000-0000-0000-0000-000000002631', true, null, true)$$, '22023', 'all three values are required');
select tests.ok((public.set_club_reminder_defaults('c0000000-0000-0000-0000-000000002631', false, true, false)).hour_before, 'the club admin sets the defaults');
select tests.ok((public.get_club_overview('c0000000-0000-0000-0000-000000002631') -> 'reminder_defaults' ->> 'hour_before')::boolean, 'overview: the defaults');
reset role;
select tests.login('00000000-0000-0000-0000-000000002639');
select tests.ok(tests.count_rows($$select 1 from public.club_reminder_defaults where club_id = 'c0000000-0000-0000-0000-000000002631'$$) = 1, 'a club trainer reads the defaults');
reset role;
select tests.login('00000000-0000-0000-0000-000000002637');
select tests.ok(tests.count_rows('select 1 from public.club_reminder_defaults') = 0, 'a solo trainer does not');
reset role;
select tests.ok((select hour_before and not day_before and not email from private.effective_reminders('00000000-0000-0000-0000-000000002639', '00000000-0000-0000-0000-000000002638')),
  'effective: the club defaults for a club client of a trainer without own settings');
select tests.ok(not exists (select 1 from private.effective_reminders('00000000-0000-0000-0000-000000002637', '00000000-0000-0000-0000-000000002638')),
  'effective: nothing for a solo trainer without settings (off)');
select tests.login('00000000-0000-0000-0000-000000002633');
select public.set_reminder_settings(true, false, true);
reset role;
select tests.ok((select day_before and not hour_before from private.effective_reminders('00000000-0000-0000-0000-000000002633', '00000000-0000-0000-0000-000000002634')),
  'effective: the trainer''s own settings win over the club');

-- the queue uses the club defaults (U has no own settings): the hour reminder only
select now() + interval '30 minutes' as soon \gset
insert into public.workout_sessions (id, client_id, trainer_id, title, scheduled_on, scheduled_at, created_by) values
  ('00000000-0000-0000-0000-0000000026b1', '00000000-0000-0000-0000-000000002638', '00000000-0000-0000-0000-000000002639', 'Клубная', (:'soon'::timestamptz)::date, :'soon', '00000000-0000-0000-0000-000000002639'),
  ('00000000-0000-0000-0000-0000000026b2', '00000000-0000-0000-0000-000000002638', '00000000-0000-0000-0000-000000002637', 'Одиночная', (:'soon'::timestamptz)::date, :'soon', '00000000-0000-0000-0000-000000002637');
-- the time is set the app's way (the insert trigger drops scheduled_at)
select set_config('dba.session_time', 'on', false);
update public.workout_sessions set scheduled_at = :'soon' where id in ('00000000-0000-0000-0000-0000000026b1', '00000000-0000-0000-0000-0000000026b2');
select set_config('dba.session_time', '', false);
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
set role service_role;
select public.queue_workout_reminders(now());
reset role;
select tests.ok((select count(*) from public.notifications where kind = 'workout_reminder' and workout_session_id = '00000000-0000-0000-0000-0000000026b1' and reminder_threshold = 'hour') = 1,
  'queue: the club workout gets the hour reminder from the club defaults');
select tests.ok((select count(*) from public.notifications where kind = 'workout_reminder' and workout_session_id = '00000000-0000-0000-0000-0000000026b2') = 0,
  'queue: the solo trainer without settings — no reminder');
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
set role service_role;
select tests.ok(not exists (select 1 from public.claim_reminder_emails(50) c where c.session_id = '00000000-0000-0000-0000-0000000026b1'),
  'e-mail: the club defaults say no e-mail');
reset role;

-- ------------------------------------------------ the trainer leaves: the club keeps no cash desk on the clients
select tests.login('00000000-0000-0000-0000-000000002633');
select public.end_club_membership(id) from public.club_memberships where user_id = auth.uid() and club_id = 'c0000000-0000-0000-0000-000000002631';
reset role;
select tests.login('00000000-0000-0000-0000-000000002631');
select tests.fails_with(format('select public.set_package_paid(%L, false)', :'pkg_a'), '42501', 'after the trainer left the club cannot mark the package');
select tests.ok(jsonb_array_length(public.get_club_overview('c0000000-0000-0000-0000-000000002631') -> 'packages') = 0, 'overview: no packages of former club clients');
reset role;
select tests.login('00000000-0000-0000-0000-000000002633');
select tests.ok((public.set_package_paid(:'pkg_a', false)).paid_at is null, 'the trainer still manages the package');
reset role;

\echo All club package / reminder default assertions passed
