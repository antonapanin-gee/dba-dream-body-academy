-- Раунд 3, этап 3 — DBA-M19-1: a club is verified by a platform admin before it is listed and can
-- invite (migration 20261221100000).
-- Fixtures: 2611 = club owner (club account), 2612 = a verified trainer, 2613 = a client,
-- 2614 = a platform admin, 2615 = a stranger, 2616 = another club's owner.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000002611', 'cv-owner@test.local',    '{"account_role":"club","full_name":"Владелец Клуба"}'),
  ('00000000-0000-0000-0000-000000002612', 'cv-trainer@test.local',  '{"account_role":"trainer","full_name":"Тренер Клуба"}'),
  ('00000000-0000-0000-0000-000000002613', 'cv-client@test.local',   '{"account_role":"client","full_name":"Клиент Клуба"}'),
  ('00000000-0000-0000-0000-000000002614', 'cv-admin@test.local',    '{"account_role":"client","full_name":"Админ Платформы"}'),
  ('00000000-0000-0000-0000-000000002615', 'cv-stranger@test.local', '{"account_role":"trainer","full_name":"Посторонний"}'),
  ('00000000-0000-0000-0000-000000002616', 'cv-other@test.local',    '{"account_role":"club","full_name":"Другой Клуб"}');
update public.profiles set trainer_verified_at = now()
 where id in ('00000000-0000-0000-0000-000000002612', '00000000-0000-0000-0000-000000002615');
insert into private.platform_admins (user_id) values ('00000000-0000-0000-0000-000000002614');

-- ------------------------------------------------ a new club starts unverified
select tests.login('00000000-0000-0000-0000-000000002611');
insert into public.clubs (id, name, slug, city) values ('c0000000-0000-0000-0000-000000002611', 'Студия Проверки', 'studio-check', 'Москва');
select tests.ok((select verified_at is null from public.clubs where id = 'c0000000-0000-0000-0000-000000002611'), 'a new club is NOT verified');
select tests.ok(not private.is_verified_club('c0000000-0000-0000-0000-000000002611'), 'is_verified_club: false');
select tests.ok(private.is_club_staff('c0000000-0000-0000-0000-000000002611'), 'the owner is club staff');
select tests.ok(tests.count_rows($$select 1 from public.clubs where id = 'c0000000-0000-0000-0000-000000002611'$$) = 1, 'the owner sees the unverified club');
select tests.fails($$update public.clubs set verified_at = now() where id = 'c0000000-0000-0000-0000-000000002611'$$, 'the owner cannot verify the club');
select tests.fails($$select public.set_club_verified('c0000000-0000-0000-0000-000000002611', true)$$, 'the owner cannot call the admin RPC');
select tests.fails($$select * from public.list_club_verifications()$$, 'the owner cannot list club verifications');
select tests.fails($$insert into public.club_memberships (club_id, user_id, role, status, invited_by)
  values ('c0000000-0000-0000-0000-000000002611', '00000000-0000-0000-0000-000000002612', 'trainer', 'invited', auth.uid())$$,
  'an unverified club cannot invite a trainer');
select tests.fails($$insert into public.trainer_clients (trainer_id, client_id, club_id, requested_by)
  values ('00000000-0000-0000-0000-000000002612', '00000000-0000-0000-0000-000000002613', 'c0000000-0000-0000-0000-000000002611', auth.uid())$$,
  'an unverified club cannot request a client link');
reset role;

select tests.login('00000000-0000-0000-0000-000000002615');
select tests.ok(tests.count_rows($$select 1 from public.clubs where id = 'c0000000-0000-0000-0000-000000002611'$$) = 0, 'a stranger does not see an unverified club');
select tests.fails($$insert into public.club_memberships (club_id, user_id, role, status)
  values ('c0000000-0000-0000-0000-000000002611', auth.uid(), 'trainer', 'requested')$$,
  'nobody can ask to join an unverified club');
select tests.fails($$select public.set_club_verified('c0000000-0000-0000-0000-000000002611', true)$$, 'a trainer cannot verify a club');
reset role;

set role anon;
select tests.fails($$select * from public.list_club_verifications()$$, 'anon cannot list club verifications');
select tests.fails($$select public.set_club_verified('c0000000-0000-0000-0000-000000002611', true)$$, 'anon cannot verify a club');
reset role;

-- ------------------------------------------------ the platform admin verifies
select tests.login('00000000-0000-0000-0000-000000002614');
select tests.ok(tests.count_rows($$select 1 from public.list_club_verifications() v
  where v.club_id = 'c0000000-0000-0000-0000-000000002611' and v.verified_at is null and v.owner_name = 'Владелец Клуба' and v.owner_email = 'cv-owner@test.local'$$) = 1,
  'the admin lists the unverified club with its owner');
select tests.fails_with($$select public.set_club_verified('c0000000-0000-0000-0000-000000002611', null)$$, '22023', 'p_verified is required');
select tests.fails_with($$select public.set_club_verified('00000000-0000-0000-0000-000000000000', true)$$, '22023', 'an unknown club is refused');
select tests.ok(public.set_club_verified('c0000000-0000-0000-0000-000000002611', true) is not null, 'the admin verifies the club');
select tests.ok((select verified_by = '00000000-0000-0000-0000-000000002614' from public.clubs where id = 'c0000000-0000-0000-0000-000000002611'), 'verified_by = the admin');
reset role;

select tests.login('00000000-0000-0000-0000-000000002615');
select tests.ok(tests.count_rows($$select 1 from public.clubs where id = 'c0000000-0000-0000-0000-000000002611'$$) = 1, 'a verified club is in the directory');
insert into public.club_memberships (club_id, user_id, role, status) values ('c0000000-0000-0000-0000-000000002611', auth.uid(), 'trainer', 'requested');
select tests.ok(tests.count_rows($$select 1 from public.club_memberships where user_id = auth.uid() and status = 'requested'$$) = 1, 'a trainer can ask to join a verified club');
reset role;

select tests.login('00000000-0000-0000-0000-000000002611');
insert into public.club_memberships (club_id, user_id, role, status, invited_by)
  values ('c0000000-0000-0000-0000-000000002611', '00000000-0000-0000-0000-000000002612', 'trainer', 'invited', auth.uid());
select tests.ok(tests.count_rows($$select 1 from public.club_memberships where user_id = '00000000-0000-0000-0000-000000002612' and status = 'invited'$$) = 1,
  'a verified club invites a trainer');
reset role;

select tests.login('00000000-0000-0000-0000-000000002612');
select public.respond_club_membership(id, true) from public.club_memberships where user_id = auth.uid();
select tests.ok(private.is_club_trainer('c0000000-0000-0000-0000-000000002611', '00000000-0000-0000-0000-000000002612'), 'is_club_trainer: an active verified trainer');
select tests.ok(not private.is_club_staff('c0000000-0000-0000-0000-000000002611'), 'a club trainer is not club staff');
select tests.ok(not private.is_club_trainer('c0000000-0000-0000-0000-000000002611', '00000000-0000-0000-0000-000000002615'), 'is_club_trainer: a requested trainer is not yet');
reset role;

-- another club's owner is not staff of this one
select tests.login('00000000-0000-0000-0000-000000002616');
select tests.ok(not private.is_club_staff('c0000000-0000-0000-0000-000000002611'), 'another club owner is not staff here');
reset role;

-- ------------------------------------------------ un-verify: hidden again, no invites; members keep their rows
select tests.login('00000000-0000-0000-0000-000000002614');
select tests.ok(public.set_club_verified('c0000000-0000-0000-0000-000000002611', false) is null, 'the admin withdraws the verification');
reset role;
select tests.login('00000000-0000-0000-0000-000000002615');
select tests.ok(tests.count_rows($$select 1 from public.clubs where id = 'c0000000-0000-0000-0000-000000002611'$$) = 0, 'an un-verified club leaves the directory');
reset role;
select tests.login('00000000-0000-0000-0000-000000002612');
select tests.ok(tests.count_rows($$select 1 from public.clubs where id = 'c0000000-0000-0000-0000-000000002611'$$) = 1, 'a member still sees their club');
reset role;
select tests.login('00000000-0000-0000-0000-000000002611');
select tests.fails($$insert into public.club_memberships (club_id, user_id, role, status, invited_by)
  values ('c0000000-0000-0000-0000-000000002611', '00000000-0000-0000-0000-000000002613', 'client', 'invited', auth.uid())$$,
  'an un-verified club cannot invite again');
reset role;

\echo All club verification assertions passed
