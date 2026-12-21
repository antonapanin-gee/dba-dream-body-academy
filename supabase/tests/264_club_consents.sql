-- Раунд 3, этап 3 — DBA-M19-4: the client's consent, the club report, the club journal
-- (migration 20261221130000).
--   * only the client grants / revokes «Мой клуб видит мой прогресс», only for a club they are in;
--   * without the consent the club's owner / admin cannot build or log the client's report
--     (owner's decision 3); with it they can — no photos, ever; the club package is in;
--   * a club trainer who is not the client's trainer, another club, a solo trainer, anon: never;
--   * the link leaving the club revokes the consent; deleting a club clears the packages' club;
--   * the journal: written by triggers, read by the club's staff and the platform admin only.
-- Fixtures 2641..2649: 2641 owner (club), 2642 admin (club), 2643 trainer T (club), 2644 client A
-- (club client of T), 2645 trainer U (club, not A's trainer), 2646 other club owner, 2647 solo
-- trainer, 2648 solo client, 2649 platform admin.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000002641', 'cc-owner@test.local', '{"account_role":"club","full_name":"Владелец"}'),
  ('00000000-0000-0000-0000-000000002642', 'cc-admin@test.local', '{"account_role":"club","full_name":"Администратор"}'),
  ('00000000-0000-0000-0000-000000002643', 'cc-t@test.local',     '{"account_role":"trainer","full_name":"Тренер Т"}'),
  ('00000000-0000-0000-0000-000000002644', 'cc-a@test.local',     '{"account_role":"client","full_name":"Клиент А"}'),
  ('00000000-0000-0000-0000-000000002645', 'cc-u@test.local',     '{"account_role":"trainer","full_name":"Тренер У"}'),
  ('00000000-0000-0000-0000-000000002646', 'cc-other@test.local', '{"account_role":"club","full_name":"Другой"}'),
  ('00000000-0000-0000-0000-000000002647', 'cc-solo@test.local',  '{"account_role":"trainer","full_name":"Одиночка"}'),
  ('00000000-0000-0000-0000-000000002648', 'cc-sc@test.local',    '{"account_role":"client","full_name":"Клиент Одиночки"}'),
  ('00000000-0000-0000-0000-000000002649', 'cc-pa@test.local',    '{"account_role":"client","full_name":"Платформа"}');
update public.profiles set trainer_verified_at = now()
 where id in ('00000000-0000-0000-0000-000000002643', '00000000-0000-0000-0000-000000002645', '00000000-0000-0000-0000-000000002647');
insert into private.platform_admins (user_id) values ('00000000-0000-0000-0000-000000002649');

select tests.login('00000000-0000-0000-0000-000000002641');
insert into public.clubs (id, name, city) values ('c0000000-0000-0000-0000-000000002641', 'Клуб Согласий', 'Казань');
reset role;
select tests.login('00000000-0000-0000-0000-000000002646');
insert into public.clubs (id, name, city) values ('c0000000-0000-0000-0000-000000002642', 'Чужой Клуб', 'Омск');
reset role;
update public.clubs set verified_at = now() where id in ('c0000000-0000-0000-0000-000000002641', 'c0000000-0000-0000-0000-000000002642');
insert into public.club_memberships (club_id, user_id, role, status, joined_at) values
  ('c0000000-0000-0000-0000-000000002641', '00000000-0000-0000-0000-000000002642', 'admin', 'active', now()),
  ('c0000000-0000-0000-0000-000000002641', '00000000-0000-0000-0000-000000002643', 'trainer', 'active', now()),
  ('c0000000-0000-0000-0000-000000002641', '00000000-0000-0000-0000-000000002645', 'trainer', 'active', now());
insert into public.trainer_clients (trainer_id, client_id, club_id, status, requested_by, started_at) values
  ('00000000-0000-0000-0000-000000002643', '00000000-0000-0000-0000-000000002644', 'c0000000-0000-0000-0000-000000002641', 'active', '00000000-0000-0000-0000-000000002643', now()),
  ('00000000-0000-0000-0000-000000002647', '00000000-0000-0000-0000-000000002648', null, 'active', '00000000-0000-0000-0000-000000002647', now());
insert into public.body_measurements (client_id, measured_at, weight_kg) values
  ('00000000-0000-0000-0000-000000002644', now() - interval '3 days', 70.5);
update public.profiles set photos_visible_to_trainer = true where id = '00000000-0000-0000-0000-000000002644';
insert into public.progress_photos (client_id, taken_on, angle, storage_path) values
  ('00000000-0000-0000-0000-000000002644', current_date - 2, 'front', '00000000-0000-0000-0000-000000002644/p.jpg');
select tests.login('00000000-0000-0000-0000-000000002643');
select (public.create_client_package('00000000-0000-0000-0000-000000002644', 'Клубный', 8)).id as pkg \gset
reset role;

-- ------------------------------------------------ without the consent: nothing about the body
\set rep 'select public.get_progress_report(''00000000-0000-0000-0000-000000002644'', current_date - 30, current_date, true, true)'
\set exp 'select public.log_report_export(''00000000-0000-0000-0000-000000002644'', current_date - 30, current_date, array[''summary''])'
select tests.login('00000000-0000-0000-0000-000000002641');
select tests.fails_with(:'rep', '42501', 'the owner: no report without the consent');
select tests.fails_with(:'exp', '42501', 'the owner: no export without the consent');
reset role;
select tests.login('00000000-0000-0000-0000-000000002642');
select tests.fails_with(:'rep', '42501', 'the admin: no report without the consent');
select tests.ok(tests.count_rows('select 1 from public.body_measurements where client_id = ''00000000-0000-0000-0000-000000002644''') = 0, 'the admin reads no measurements');
reset role;

-- ------------------------------------------------ only the client consents, only for their club
select tests.login('00000000-0000-0000-0000-000000002641');
select tests.fails_with('select public.grant_club_consent(''c0000000-0000-0000-0000-000000002641'')', '42501', 'the owner cannot consent for the client');
reset role;
select tests.login('00000000-0000-0000-0000-000000002643');
select tests.fails_with('select public.grant_club_consent(''c0000000-0000-0000-0000-000000002641'')', '42501', 'the trainer cannot consent for the client');
reset role;
select tests.login('00000000-0000-0000-0000-000000002644');
select tests.fails_with('select public.grant_club_consent(''c0000000-0000-0000-0000-000000002642'')', '42501', 'not for a club the client is not in');
select tests.fails_with('select public.grant_club_consent(''c0000000-0000-0000-0000-000000002641'', ''photos'')', '22023', 'only the progress scope');
select tests.fails('insert into public.club_client_consents (club_id, client_id) values (''c0000000-0000-0000-0000-000000002641'', ''00000000-0000-0000-0000-000000002644'')', 'no direct write');
select tests.ok((public.grant_club_consent('c0000000-0000-0000-0000-000000002641')).revoked_at is null, 'the client consents');
select tests.ok(tests.count_rows('select 1 from public.club_client_consents') = 1, 'the client sees own consent');
reset role;
select tests.login('00000000-0000-0000-0000-000000002648');
select tests.fails_with('select public.grant_club_consent(''c0000000-0000-0000-0000-000000002641'')', '42501', 'a solo client cannot consent to a club');
select tests.ok(tests.count_rows('select 1 from public.club_client_consents') = 0, 'another client sees no consent');
reset role;

-- ------------------------------------------------ with the consent: the report, never photos
select tests.login('00000000-0000-0000-0000-000000002642');
select tests.ok(tests.count_rows('select 1 from public.club_client_consents') = 1, 'the admin sees the consent');
select public.get_progress_report('00000000-0000-0000-0000-000000002644', current_date - 30, current_date, true, true) as r \gset
select tests.ok((:'r'::jsonb)->>'viewer' = 'club', 'the admin builds the report as the club');
select tests.ok(jsonb_array_length((:'r'::jsonb)->'weight') = 1, 'the weight is in');
select tests.ok((:'r'::jsonb)->'photos' = 'null'::jsonb and ((:'r'::jsonb)->>'photos_hidden')::boolean, 'no photos for the club, even when asked and shown to the trainer');
select tests.ok((:'r'::jsonb)->'package'->>'title' = 'Клубный', 'the club package is in');
select tests.ok((:'r'::jsonb)->'trainer'->>'full_name' = 'Тренер Т', 'the header names the club trainer');
select tests.ok(position('@' in :'r') = 0, 'no e-mail in the report');
select tests.ok(public.log_report_export('00000000-0000-0000-0000-000000002644', current_date - 30, current_date, array['summary', 'weight']) is not null, 'the admin logs the export');
reset role;
select tests.login('00000000-0000-0000-0000-000000002644');
select tests.ok(tests.count_rows('select 1 from public.report_exports where generated_by = ''00000000-0000-0000-0000-000000002642''') = 1, 'the client sees the club''s export');
select public.get_progress_report('00000000-0000-0000-0000-000000002644', current_date - 30, current_date, true, false) as rs \gset
select tests.ok((:'rs'::jsonb)->>'viewer' = 'client' and (:'rs'::jsonb)->'photos' <> 'null'::jsonb, 'the client still gets own photos');
reset role;
select tests.login('00000000-0000-0000-0000-000000002643');
select public.get_progress_report('00000000-0000-0000-0000-000000002644', current_date - 30, current_date, true, false) as rt \gset
select tests.ok((:'rt'::jsonb)->>'viewer' = 'trainer' and (:'rt'::jsonb)->'photos' <> 'null'::jsonb, 'the trainer is unchanged (photos shown to the trainer)');
reset role;
select tests.login('00000000-0000-0000-0000-000000002645');
select tests.fails_with(:'rep', '42501', 'another club trainer: no report even with the consent');
reset role;
select tests.login('00000000-0000-0000-0000-000000002646');
select tests.fails_with(:'rep', '42501', 'another club: no report');
select tests.ok(tests.count_rows('select 1 from public.club_client_consents') = 0, 'another club sees no consent');
reset role;
select tests.login('00000000-0000-0000-0000-000000002647');
select tests.fails_with(:'rep', '42501', 'a solo trainer: no report');
reset role;
set role anon;
select tests.fails(:'rep', 'anon: no report');
select tests.fails('select 1 from public.club_client_consents', 'anon: no consents');
select tests.fails('select 1 from public.club_audit_log', 'anon: no journal');
reset role;

-- ------------------------------------------------ revoking stops it at once
select tests.login('00000000-0000-0000-0000-000000002644');
select tests.ok((public.revoke_club_consent('c0000000-0000-0000-0000-000000002641')).revoked_at is not null, 'the client revokes');
reset role;
select tests.login('00000000-0000-0000-0000-000000002642');
select tests.fails_with(:'rep', '42501', 'after the revocation: no report');
reset role;
select tests.login('00000000-0000-0000-0000-000000002644');
select public.grant_club_consent('c0000000-0000-0000-0000-000000002641');
reset role;
select tests.login('00000000-0000-0000-0000-000000002641');
select tests.ok((public.get_progress_report('00000000-0000-0000-0000-000000002644', current_date - 7, current_date))->>'viewer' = 'club', 'consented again: the owner builds it');
reset role;

-- ------------------------------------------------ the journal
select tests.login('00000000-0000-0000-0000-000000002642');
select tests.ok((select count(*) from public.club_audit_log where club_id = 'c0000000-0000-0000-0000-000000002641' and action = 'consent_granted') = 2
            and (select count(*) from public.club_audit_log where club_id = 'c0000000-0000-0000-0000-000000002641' and action = 'consent_revoked') = 1, 'consents are in the journal');
select tests.ok((select count(*) from public.club_audit_log where club_id = 'c0000000-0000-0000-0000-000000002641' and action = 'report_exported' and target_id = '00000000-0000-0000-0000-000000002644') = 1, 'the club export is in the journal');
select public.set_package_paid(:'pkg', true);
select tests.ok((select count(*) from public.club_audit_log where club_id = 'c0000000-0000-0000-0000-000000002641' and action = 'package_paid' and target_id = :'pkg'::uuid
                   and actor_id = '00000000-0000-0000-0000-000000002642') = 1, 'the club payment is in the journal, with the admin');
select public.set_club_reminder_defaults('c0000000-0000-0000-0000-000000002641', true, false, false);
select tests.ok((select count(*) from public.club_audit_log where club_id = 'c0000000-0000-0000-0000-000000002641' and action = 'reminders_set') = 1, 'the reminder defaults are in the journal');
select tests.ok((select count(*) from public.club_audit_log where club_id = 'c0000000-0000-0000-0000-000000002641' and action = 'member_active') >= 1, 'memberships are in the journal');
select tests.fails('insert into public.club_audit_log (club_id, action) values (''c0000000-0000-0000-0000-000000002641'', ''forged'')', 'no direct write to the journal');
select (public.list_club_audit('c0000000-0000-0000-0000-000000002641', 100)) as j \gset
select tests.ok(jsonb_array_length(:'j'::jsonb) >= 6, 'list_club_audit lists the journal');
select tests.ok(exists (select 1 from jsonb_array_elements(:'j'::jsonb) e where e->>'action' = 'package_paid' and e->>'actor_name' = 'Администратор' and e->>'target_name' = 'Клубный'), 'with the actor and the package named');
select tests.ok(position('@' in :'j') = 0, 'no e-mail in the journal');
reset role;
select tests.login('00000000-0000-0000-0000-000000002643');
select tests.ok(tests.count_rows('select 1 from public.club_audit_log') = 0, 'a club trainer reads no journal');
select tests.fails_with('select public.list_club_audit(''c0000000-0000-0000-0000-000000002641'')', '42501', 'a club trainer: no list_club_audit');
reset role;
select tests.login('00000000-0000-0000-0000-000000002644');
select tests.ok(tests.count_rows('select 1 from public.club_audit_log') = 0, 'the client reads no journal');
reset role;
select tests.login('00000000-0000-0000-0000-000000002646');
select tests.ok(tests.count_rows('select 1 from public.club_audit_log where club_id = ''c0000000-0000-0000-0000-000000002641''') = 0, 'another club reads no journal of this club');
select tests.fails_with('select public.list_club_audit(''c0000000-0000-0000-0000-000000002641'')', '42501', 'another club: no list_club_audit');
reset role;
select tests.login('00000000-0000-0000-0000-000000002649');
select tests.ok(tests.count_rows('select 1 from public.club_audit_log where club_id = ''c0000000-0000-0000-0000-000000002641''') >= 6, 'the platform admin reads the journal');
reset role;

-- ------------------------------------------------ the link leaves the club: the consent goes
select tests.login('00000000-0000-0000-0000-000000002643');
select public.detach_link_from_club((select id from public.trainer_clients where client_id = '00000000-0000-0000-0000-000000002644'));
reset role;
select tests.ok((select revoked_at is not null from public.club_client_consents where client_id = '00000000-0000-0000-0000-000000002644'), 'leaving the club revokes the consent');
select tests.ok((select count(*) from public.club_audit_log where club_id = 'c0000000-0000-0000-0000-000000002641' and action = 'client_left') = 1, 'the leaving is in the journal');
select tests.login('00000000-0000-0000-0000-000000002641');
select tests.fails_with(:'rep', '42501', 'a former club client: no report for the club');
reset role;
select tests.login('00000000-0000-0000-0000-000000002643');
select tests.ok((public.get_progress_report('00000000-0000-0000-0000-000000002644', current_date - 7, current_date))->>'viewer' = 'trainer', 'the trainer keeps the client');
reset role;

-- ------------------------------------------------ deleting a club clears the packages' club (fix of 20261221120000)
select set_config('dba.club_link_rpc', 'on', false);
update public.trainer_clients set club_id = 'c0000000-0000-0000-0000-000000002641' where client_id = '00000000-0000-0000-0000-000000002644';
update public.client_packages set club_id = 'c0000000-0000-0000-0000-000000002641' where id = :'pkg';
select set_config('dba.club_link_rpc', '', false);
select tests.ok((select club_id is not null from public.client_packages where id = :'pkg'), 'the package is the club''s again');
delete from public.clubs where id = 'c0000000-0000-0000-0000-000000002641';
select tests.ok((select club_id is null from public.client_packages where id = :'pkg'), 'deleting the club clears the package''s club');
select tests.ok((select club_id is null from public.trainer_clients where client_id = '00000000-0000-0000-0000-000000002644'), 'and the link''s club');
select tests.ok(not exists (select 1 from public.club_audit_log where club_id = 'c0000000-0000-0000-0000-000000002641')
            and not exists (select 1 from public.club_client_consents where club_id = 'c0000000-0000-0000-0000-000000002641'), 'the journal and consents go with the club');

\echo All club consent / club report / club journal assertions passed
