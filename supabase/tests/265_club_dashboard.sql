-- Раунд 3, этап 3 — DBA-M19-4: the club dashboard (migration 20261221130000).
--   * get_club_dashboard: the club's owner / admin only; aggregates only — trainers with their club
--     clients and workouts of the period, active clients, adherence, packages (unpaid / ending),
--     retention (a completed workout in each of the last 4 weeks);
--   * solo work of a club trainer (clients outside the club) is not counted; no client name, no e-mail.
-- Fixtures 2651..2658: 2651 owner, 2652 admin, 2653 trainer T, 2654 client A (club, 4 weeks in a row),
-- 2655 client B (club, one workout), 2656 client C (T's solo client), 2657 trainer U (club, no clients),
-- 2658 other club owner.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000002651', 'cd-owner@test.local', '{"account_role":"club","full_name":"Владелец"}'),
  ('00000000-0000-0000-0000-000000002652', 'cd-admin@test.local', '{"account_role":"club","full_name":"Админ"}'),
  ('00000000-0000-0000-0000-000000002653', 'cd-t@test.local',     '{"account_role":"trainer","full_name":"Тренер Т"}'),
  ('00000000-0000-0000-0000-000000002654', 'cd-a@test.local',     '{"account_role":"client","full_name":"Клиент А"}'),
  ('00000000-0000-0000-0000-000000002655', 'cd-b@test.local',     '{"account_role":"client","full_name":"Клиент Б"}'),
  ('00000000-0000-0000-0000-000000002656', 'cd-c@test.local',     '{"account_role":"client","full_name":"Клиент Ц"}'),
  ('00000000-0000-0000-0000-000000002657', 'cd-u@test.local',     '{"account_role":"trainer","full_name":"Тренер У"}'),
  ('00000000-0000-0000-0000-000000002658', 'cd-other@test.local', '{"account_role":"club","full_name":"Другой"}');
update public.profiles set trainer_verified_at = now()
 where id in ('00000000-0000-0000-0000-000000002653', '00000000-0000-0000-0000-000000002657');

select tests.login('00000000-0000-0000-0000-000000002651');
insert into public.clubs (id, name, city) values ('c0000000-0000-0000-0000-000000002651', 'Клуб Дашборда', 'Казань');
reset role;
update public.clubs set verified_at = now() where id = 'c0000000-0000-0000-0000-000000002651';
insert into public.club_memberships (club_id, user_id, role, status, joined_at) values
  ('c0000000-0000-0000-0000-000000002651', '00000000-0000-0000-0000-000000002652', 'admin', 'active', now()),
  ('c0000000-0000-0000-0000-000000002651', '00000000-0000-0000-0000-000000002653', 'trainer', 'active', now()),
  ('c0000000-0000-0000-0000-000000002651', '00000000-0000-0000-0000-000000002657', 'trainer', 'active', now());
insert into public.trainer_clients (trainer_id, client_id, club_id, status, requested_by, started_at) values
  ('00000000-0000-0000-0000-000000002653', '00000000-0000-0000-0000-000000002654', 'c0000000-0000-0000-0000-000000002651', 'active', '00000000-0000-0000-0000-000000002653', now()),
  ('00000000-0000-0000-0000-000000002653', '00000000-0000-0000-0000-000000002655', 'c0000000-0000-0000-0000-000000002651', 'active', '00000000-0000-0000-0000-000000002653', now()),
  ('00000000-0000-0000-0000-000000002653', '00000000-0000-0000-0000-000000002656', null, 'active', '00000000-0000-0000-0000-000000002653', now());

-- A: completed workouts 0, 7, 14, 21 days ago (4 weeks in a row) + one planned; B: one completed,
-- one skipped; C (solo): two completed — must not count.
insert into public.workout_sessions (client_id, trainer_id, title, scheduled_on, status, completed_at) values
  ('00000000-0000-0000-0000-000000002654', '00000000-0000-0000-0000-000000002653', 'А1', current_date,      'completed', now()),
  ('00000000-0000-0000-0000-000000002654', '00000000-0000-0000-0000-000000002653', 'А2', current_date - 7,  'completed', now() - interval '7 days'),
  ('00000000-0000-0000-0000-000000002654', '00000000-0000-0000-0000-000000002653', 'А3', current_date - 14, 'completed', now() - interval '14 days'),
  ('00000000-0000-0000-0000-000000002654', '00000000-0000-0000-0000-000000002653', 'А4', current_date - 21, 'completed', now() - interval '21 days'),
  ('00000000-0000-0000-0000-000000002654', '00000000-0000-0000-0000-000000002653', 'А5', current_date - 1,  'planned', null),
  ('00000000-0000-0000-0000-000000002655', '00000000-0000-0000-0000-000000002653', 'Б1', current_date - 2,  'completed', now() - interval '2 days'),
  ('00000000-0000-0000-0000-000000002655', '00000000-0000-0000-0000-000000002653', 'Б2', current_date - 3,  'skipped', null),
  ('00000000-0000-0000-0000-000000002656', '00000000-0000-0000-0000-000000002653', 'Ц1', current_date - 2,  'completed', now() - interval '2 days'),
  ('00000000-0000-0000-0000-000000002656', '00000000-0000-0000-0000-000000002653', 'Ц2', current_date - 4,  'completed', now() - interval '4 days');

select tests.login('00000000-0000-0000-0000-000000002653');
select public.create_client_package('00000000-0000-0000-0000-000000002654', 'А пакет', 8);
select public.create_client_package('00000000-0000-0000-0000-000000002655', 'Б пакет', 2, null, current_date + 5, true);
select public.create_client_package('00000000-0000-0000-0000-000000002656', 'Ц пакет', 8);
reset role;

-- ------------------------------------------------ who
\set dash 'select public.get_club_dashboard(''c0000000-0000-0000-0000-000000002651'', current_date - 29, current_date)'
select tests.login('00000000-0000-0000-0000-000000002653');
select tests.fails_with(:'dash', '42501', 'a club trainer sees no dashboard');
reset role;
select tests.login('00000000-0000-0000-0000-000000002654');
select tests.fails_with(:'dash', '42501', 'a client sees no dashboard');
reset role;
select tests.login('00000000-0000-0000-0000-000000002658');
select tests.fails_with(:'dash', '42501', 'another club sees no dashboard');
reset role;
set role anon;
select tests.fails(:'dash', 'anon: no dashboard');
reset role;
select tests.login('00000000-0000-0000-0000-000000002652');
select tests.fails_with('select public.get_club_dashboard(''c0000000-0000-0000-0000-000000002651'', current_date, current_date - 1)', '22023', 'the period must be valid');

-- ------------------------------------------------ what
select public.get_club_dashboard('c0000000-0000-0000-0000-000000002651', current_date - 29, current_date) as d \gset
select tests.ok((:'d'::jsonb)->'totals'->>'trainers' = '2', 'two active trainers');
select tests.ok((:'d'::jsonb)->'totals'->>'clients' = '2', 'two club clients (the solo client is not counted)');
select tests.ok((:'d'::jsonb)->'totals'->>'planned' = '7' and (:'d'::jsonb)->'totals'->>'completed' = '5', 'club workouts only: 7 due, 5 done');
select tests.ok((:'d'::jsonb)->'totals'->>'adherence_pct' = '71', 'adherence 71 %');
select tests.ok((:'d'::jsonb)->'totals'->>'retained_4w' = '1' and (:'d'::jsonb)->'totals'->>'retention_pct' = '50', 'retention: one client of two trained 4 weeks in a row');
select tests.ok((:'d'::jsonb)->'packages'->>'active' = '2' and (:'d'::jsonb)->'packages'->>'unpaid' = '1' and (:'d'::jsonb)->'packages'->>'ending' = '1', 'club packages: 2 active, 1 unpaid, 1 ending');
select tests.ok(exists (select 1 from jsonb_array_elements((:'d'::jsonb)->'trainers') t
                         where t->>'full_name' = 'Тренер Т' and t->>'clients' = '2' and t->>'planned' = '7' and t->>'completed' = '5'), 'per trainer: T with 2 clients, 7 / 5');
select tests.ok(exists (select 1 from jsonb_array_elements((:'d'::jsonb)->'trainers') t
                         where t->>'full_name' = 'Тренер У' and t->>'clients' = '0' and t->>'planned' = '0'), 'per trainer: U with nothing');
select tests.ok(position('Клиент' in :'d') = 0 and position('@' in :'d') = 0, 'no client name and no e-mail');
select public.get_club_dashboard('c0000000-0000-0000-0000-000000002651', current_date - 6, current_date) as w \gset
select tests.ok((:'w'::jsonb)->'totals'->>'planned' = '4' and (:'w'::jsonb)->'totals'->>'completed' = '2', 'the period limits the workouts (last 7 days: 4 / 2)');
select public.get_club_dashboard('c0000000-0000-0000-0000-000000002651') as dflt \gset
select tests.ok((:'dflt'::jsonb)->'period'->>'from' = (current_date - 29)::text, 'by default the last 30 days');
reset role;
select tests.login('00000000-0000-0000-0000-000000002651');
select tests.ok((public.get_club_dashboard('c0000000-0000-0000-0000-000000002651'))->'totals'->>'clients' = '2', 'the owner sees it too');
reset role;

\echo All club dashboard assertions passed
