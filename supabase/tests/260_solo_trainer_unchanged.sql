-- Раунд 3, этап 3 — DBA-M19 regression: a solo trainer (no club) and their client see exactly
-- what they saw before club mode, and staff of a (verified) club see NONE of it. Grows with every
-- M19 migration (links, packages, consents, dashboard).
-- Fixtures: 2601 = solo trainer, 2602 = their client, 2603 = club owner (verified club),
-- 2604 = club trainer, 2605 = club admin.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000002601', 'solo-trainer@test.local', '{"account_role":"trainer","full_name":"Одиночный Тренер"}'),
  ('00000000-0000-0000-0000-000000002602', 'solo-client@test.local',  '{"account_role":"client","full_name":"Клиент Одиночки"}'),
  ('00000000-0000-0000-0000-000000002603', 'solo-club@test.local',    '{"account_role":"club","full_name":"Клуб Рядом"}'),
  ('00000000-0000-0000-0000-000000002604', 'solo-ctrainer@test.local','{"account_role":"trainer","full_name":"Тренер Клуба Рядом"}'),
  ('00000000-0000-0000-0000-000000002605', 'solo-cadmin@test.local',  '{"account_role":"club","full_name":"Админ Клуба Рядом"}');
update public.profiles set trainer_verified_at = now()
 where id in ('00000000-0000-0000-0000-000000002601', '00000000-0000-0000-0000-000000002604');

-- solo data: an active link, a package, a workout, a weight, the questionnaire
insert into public.trainer_clients (id, trainer_id, client_id, status, requested_by, started_at) values
  ('a0000000-0000-0000-0000-000000002601', '00000000-0000-0000-0000-000000002601', '00000000-0000-0000-0000-000000002602', 'active', '00000000-0000-0000-0000-000000002601', now());
insert into public.client_packages (trainer_id, client_id, title, sessions_total) values
  ('00000000-0000-0000-0000-000000002601', '00000000-0000-0000-0000-000000002602', 'Пакет одиночки', 8);
insert into public.workout_sessions (client_id, trainer_id, title, scheduled_on, status, source) values
  ('00000000-0000-0000-0000-000000002602', '00000000-0000-0000-0000-000000002601', 'Ноги', current_date, 'planned', 'trainer');
insert into public.body_measurements (client_id, weight_kg, source) values ('00000000-0000-0000-0000-000000002602', 70, 'manual');

-- a verified club with an owner, an admin and a trainer
insert into public.clubs (id, name, slug, created_by, verified_at) values
  ('c0000000-0000-0000-0000-000000002603', 'Клуб Рядом', 'club-nearby', '00000000-0000-0000-0000-000000002603', now());
insert into public.club_memberships (club_id, user_id, role, status, invited_by, joined_at) values
  ('c0000000-0000-0000-0000-000000002603', '00000000-0000-0000-0000-000000002604', 'trainer', 'active', '00000000-0000-0000-0000-000000002603', now()),
  ('c0000000-0000-0000-0000-000000002603', '00000000-0000-0000-0000-000000002605', 'admin',   'active', '00000000-0000-0000-0000-000000002603', now());

-- ------------------------------------------------ the solo trainer and client: unchanged
select tests.login('00000000-0000-0000-0000-000000002601');
select tests.ok(tests.count_rows($$select 1 from public.trainer_clients where client_id = '00000000-0000-0000-0000-000000002602' and club_id is null$$) = 1, 'solo trainer: their link, no club');
select tests.ok(tests.count_rows($$select 1 from public.client_packages where client_id = '00000000-0000-0000-0000-000000002602'$$) = 1, 'solo trainer: the package');
select tests.ok(tests.count_rows($$select 1 from public.workout_sessions where client_id = '00000000-0000-0000-0000-000000002602'$$) = 1, 'solo trainer: the workout');
select tests.ok(tests.count_rows($$select 1 from public.body_measurements where client_id = '00000000-0000-0000-0000-000000002602'$$) = 1, 'solo trainer: the weight');
select tests.ok(tests.count_rows($$select 1 from public.profiles where id = '00000000-0000-0000-0000-000000002602'$$) = 1, 'solo trainer: the client profile');
reset role;
select tests.login('00000000-0000-0000-0000-000000002602');
select tests.ok(tests.count_rows($$select 1 from public.trainer_clients where client_id = auth.uid()$$) = 1, 'solo client: their link');
select tests.ok(tests.count_rows($$select 1 from public.client_packages where client_id = auth.uid()$$) = 1, 'solo client: their package');
select tests.ok(tests.count_rows($$select 1 from public.workout_sessions where client_id = auth.uid()$$) = 1, 'solo client: their workout');
reset role;

-- ------------------------------------------------ club staff and club trainers see none of it
do $$
declare
  v_uid text;
begin
  foreach v_uid in array array['00000000-0000-0000-0000-000000002603', '00000000-0000-0000-0000-000000002605', '00000000-0000-0000-0000-000000002604'] loop
    perform tests.login(v_uid::uuid);
    perform tests.ok(tests.count_rows($q$select 1 from public.trainer_clients where client_id = '00000000-0000-0000-0000-000000002602'$q$) = 0, v_uid || ': no solo link');
    perform tests.ok(tests.count_rows($q$select 1 from public.client_packages where client_id = '00000000-0000-0000-0000-000000002602'$q$) = 0, v_uid || ': no solo package');
    perform tests.ok(tests.count_rows($q$select 1 from public.workout_sessions where client_id = '00000000-0000-0000-0000-000000002602'$q$) = 0, v_uid || ': no solo workout');
    perform tests.ok(tests.count_rows($q$select 1 from public.body_measurements where client_id = '00000000-0000-0000-0000-000000002602'$q$) = 0, v_uid || ': no solo weight');
    perform tests.ok(tests.count_rows($q$select 1 from public.client_intakes where client_id = '00000000-0000-0000-0000-000000002602'$q$) = 0, v_uid || ': no solo questionnaire');
    perform tests.ok(tests.count_rows($q$select 1 from public.profiles where id = '00000000-0000-0000-0000-000000002602'$q$) = 0, v_uid || ': no solo client profile');
    perform tests.fails($q$select public.get_progress_report('00000000-0000-0000-0000-000000002602', current_date - 27, current_date)$q$, v_uid || ': no solo report');
    reset role;
  end loop;
end $$;

\echo All solo-trainer regression assertions passed
