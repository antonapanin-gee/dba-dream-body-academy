-- Раунд 3, этап 3 — DBA-M19-2: club staff, club trainers and club clients (migration 20261221110000).
--   * invite_club_member: staff invite verified trainers; only the owner invites an admin, by e-mail
--     of a club account (owner's decision 2); re-invite after leaving; request_to_join_club;
--   * get_club_overview: staff only; clients only after the client agreed (attach -> respond);
--   * attach_link_to_club / respond_club_link / detach_link_from_club;
--   * a trainer who leaves or is removed keeps the clients, the club link is cleared (decision 1);
--   * a solo trainer and their client stay invisible.
-- Fixtures 2621..262d: 2621 owner (club), 2622 club admin (club), 2623 trainer T, 2624 client A,
-- 2625 other club owner, 2626 other club's trainer, 2627 solo trainer, 2628 client B (solo),
-- 2629 trainer L, 262a client C (of L), 262b unverified trainer, 262c stranger club account,
-- 262d client D (of T).
\set ON_ERROR_STOP 1
set client_min_messages = warning;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000002621', 'cl-owner@test.local',   '{"account_role":"club","full_name":"Владелец Клуба"}'),
  ('00000000-0000-0000-0000-000000002622', 'cl-admin@test.local',   '{"account_role":"club","full_name":"Админ Клуба"}'),
  ('00000000-0000-0000-0000-000000002623', 'cl-t@test.local',       '{"account_role":"trainer","full_name":"Тренер Т"}'),
  ('00000000-0000-0000-0000-000000002624', 'cl-a@test.local',       '{"account_role":"client","full_name":"Клиент А"}'),
  ('00000000-0000-0000-0000-000000002625', 'cl-other@test.local',   '{"account_role":"club","full_name":"Другой Клуб"}'),
  ('00000000-0000-0000-0000-000000002626', 'cl-ot@test.local',      '{"account_role":"trainer","full_name":"Тренер Другого"}'),
  ('00000000-0000-0000-0000-000000002627', 'cl-solo@test.local',    '{"account_role":"trainer","full_name":"Одиночка"}'),
  ('00000000-0000-0000-0000-000000002628', 'cl-b@test.local',       '{"account_role":"client","full_name":"Клиент Б"}'),
  ('00000000-0000-0000-0000-000000002629', 'cl-l@test.local',       '{"account_role":"trainer","full_name":"Тренер Л"}'),
  ('00000000-0000-0000-0000-00000000262a', 'cl-c@test.local',       '{"account_role":"client","full_name":"Клиент В"}'),
  ('00000000-0000-0000-0000-00000000262b', 'cl-unv@test.local',     '{"account_role":"trainer","full_name":"Непроверенный"}'),
  ('00000000-0000-0000-0000-00000000262c', 'cl-stranger@test.local','{"account_role":"club","full_name":"Чужой Клубный"}'),
  ('00000000-0000-0000-0000-00000000262d', 'cl-d@test.local',       '{"account_role":"client","full_name":"Клиент Г"}');
update public.profiles set trainer_verified_at = now()
 where id in ('00000000-0000-0000-0000-000000002623', '00000000-0000-0000-0000-000000002626',
              '00000000-0000-0000-0000-000000002627', '00000000-0000-0000-0000-000000002629');

-- two verified clubs, one unverified
select tests.login('00000000-0000-0000-0000-000000002621');
insert into public.clubs (id, name, city) values ('c0000000-0000-0000-0000-000000002621', 'Студия Связей', 'Казань');
reset role;
select tests.login('00000000-0000-0000-0000-000000002625');
insert into public.clubs (id, name, city) values ('c0000000-0000-0000-0000-000000002622', 'Другая Студия', 'Самара');
reset role;
select tests.login('00000000-0000-0000-0000-00000000262c');
insert into public.clubs (id, name, city) values ('c0000000-0000-0000-0000-000000002623', 'Не Проверен', 'Омск');
reset role;
update public.clubs set verified_at = now() where id in ('c0000000-0000-0000-0000-000000002621', 'c0000000-0000-0000-0000-000000002622');

-- the other club has its own trainer
insert into public.club_memberships (club_id, user_id, role, status, joined_at)
  values ('c0000000-0000-0000-0000-000000002622', '00000000-0000-0000-0000-000000002626', 'trainer', 'active', now());

-- solo links: T–A, T–D, L–C, solo–B (all active)
insert into public.trainer_clients (trainer_id, client_id, status, requested_by, started_at) values
  ('00000000-0000-0000-0000-000000002623', '00000000-0000-0000-0000-000000002624', 'active', '00000000-0000-0000-0000-000000002623', now()),
  ('00000000-0000-0000-0000-000000002623', '00000000-0000-0000-0000-00000000262d', 'active', '00000000-0000-0000-0000-000000002623', now()),
  ('00000000-0000-0000-0000-000000002629', '00000000-0000-0000-0000-00000000262a', 'active', '00000000-0000-0000-0000-000000002629', now()),
  ('00000000-0000-0000-0000-000000002627', '00000000-0000-0000-0000-000000002628', 'active', '00000000-0000-0000-0000-000000002627', now());
select id as link_ta from public.trainer_clients where trainer_id = '00000000-0000-0000-0000-000000002623' and client_id = '00000000-0000-0000-0000-000000002624' \gset
select id as link_td from public.trainer_clients where trainer_id = '00000000-0000-0000-0000-000000002623' and client_id = '00000000-0000-0000-0000-00000000262d' \gset
select id as link_lc from public.trainer_clients where trainer_id = '00000000-0000-0000-0000-000000002629' \gset
select id as link_sb from public.trainer_clients where trainer_id = '00000000-0000-0000-0000-000000002627' \gset

-- ------------------------------------------------ the owner invites an admin by e-mail
select tests.login('00000000-0000-0000-0000-000000002621');
select tests.fails_with($$select public.invite_club_member('c0000000-0000-0000-0000-000000002621', 'admin', null, 'cl-a@test.local')$$,
  '22023', 'an admin must be a club account');
select tests.fails_with($$select public.invite_club_member('c0000000-0000-0000-0000-000000002621', 'admin', null, 'nobody@test.local')$$,
  '22023', 'an unknown e-mail is refused the same way');
select tests.ok((public.invite_club_member('c0000000-0000-0000-0000-000000002621', 'admin', null, ' CL-Admin@Test.Local ')).status = 'invited',
  'the owner invites an admin by e-mail (trimmed, any case)');
select tests.fails_with($$select public.invite_club_member('c0000000-0000-0000-0000-000000002621', 'admin', null, 'cl-admin@test.local')$$,
  '23505', 'the same admin cannot be invited twice');
select tests.fails_with($$select public.invite_club_member('c0000000-0000-0000-0000-000000002621', 'client', '00000000-0000-0000-0000-000000002624', null)$$,
  '22023', 'clients join through their trainer, not by a membership invite');
select tests.fails_with($$select public.invite_club_member('c0000000-0000-0000-0000-000000002621', 'trainer', '00000000-0000-0000-0000-00000000262b', null)$$,
  '22023', 'an unverified trainer cannot be invited');
reset role;

select tests.login('00000000-0000-0000-0000-000000002622');
select public.respond_club_membership(id, true) from public.club_memberships where user_id = auth.uid();
select tests.ok(private.is_club_staff('c0000000-0000-0000-0000-000000002621'), 'the invited admin accepted and is club staff');
select tests.ok((public.invite_club_member('c0000000-0000-0000-0000-000000002621', 'trainer', '00000000-0000-0000-0000-000000002623', null)).status = 'invited',
  'the club admin invites a verified trainer');
select tests.fails_with($$select public.invite_club_member('c0000000-0000-0000-0000-000000002621', 'admin', null, 'cl-stranger@test.local')$$,
  '42501', 'only the owner invites admins');
reset role;

select tests.login('00000000-0000-0000-0000-000000002625');
select tests.fails_with($$select public.invite_club_member('c0000000-0000-0000-0000-000000002621', 'trainer', '00000000-0000-0000-0000-000000002629', null)$$,
  '42501', 'another club''s owner cannot invite into this club');
reset role;
select tests.login('00000000-0000-0000-0000-00000000262c');
select tests.fails_with($$select public.invite_club_member('c0000000-0000-0000-0000-000000002623', 'trainer', '00000000-0000-0000-0000-000000002629', null)$$,
  '22023', 'an unverified club cannot invite (RPC)');
reset role;
select tests.login('00000000-0000-0000-0000-000000002623');
select tests.fails_with($$select public.invite_club_member('c0000000-0000-0000-0000-000000002621', 'trainer', '00000000-0000-0000-0000-000000002629', null)$$,
  '42501', 'a trainer cannot invite');
select public.respond_club_membership(id, true) from public.club_memberships where user_id = auth.uid();
select tests.ok(private.is_club_trainer('c0000000-0000-0000-0000-000000002621', auth.uid()), 'T accepted: an active club trainer');
reset role;

-- L asks to join; the admin accepts
select tests.login('00000000-0000-0000-0000-000000002629');
select tests.ok((public.request_to_join_club('c0000000-0000-0000-0000-000000002621')).status = 'requested', 'L asks to join the club');
select tests.fails_with($$select public.request_to_join_club('c0000000-0000-0000-0000-000000002621')$$, '23505', 'a second request is refused');
select tests.fails_with($$select public.request_to_join_club('c0000000-0000-0000-0000-000000002623')$$, '22023', 'nobody asks to join an unverified club');
reset role;
select tests.login('00000000-0000-0000-0000-00000000262b');
select tests.fails_with($$select public.request_to_join_club('c0000000-0000-0000-0000-000000002621')$$, '42501', 'an unverified trainer cannot ask to join');
reset role;
select tests.login('00000000-0000-0000-0000-000000002624');
select tests.fails_with($$select public.request_to_join_club('c0000000-0000-0000-0000-000000002621')$$, '42501', 'a client cannot ask to join as a trainer');
reset role;
select tests.login('00000000-0000-0000-0000-000000002622');
select public.respond_club_membership(id, true) from public.club_memberships where user_id = '00000000-0000-0000-0000-000000002629';
reset role;

-- ------------------------------------------------ the overview: staff only
select tests.login('00000000-0000-0000-0000-000000002621');
select public.get_club_overview('c0000000-0000-0000-0000-000000002621') as ov \gset
select tests.ok((:'ov'::jsonb) ->> 'my_role' = 'owner', 'overview: my role = owner');
select tests.ok((select count(*) from jsonb_array_elements((:'ov'::jsonb) -> 'members') m
  where m ->> 'status' = 'active' and m ->> 'role' in ('owner', 'admin', 'trainer')) = 4, 'overview: owner, admin and two active trainers');
select tests.ok(jsonb_array_length((:'ov'::jsonb) -> 'clients') = 0, 'overview: no clients yet (solo links are not the club''s)');
select tests.ok(not ((:'ov'::jsonb)::text like '%cl-a@test.local%') and not ((:'ov'::jsonb)::text like '%Клиент%'), 'overview: no client and no e-mail');
reset role;
select tests.login('00000000-0000-0000-0000-000000002622');
select tests.ok(public.get_club_overview('c0000000-0000-0000-0000-000000002621') ->> 'my_role' = 'admin', 'overview: the admin too');
reset role;
select tests.login('00000000-0000-0000-0000-000000002623');
select tests.fails_with($$select public.get_club_overview('c0000000-0000-0000-0000-000000002621')$$, '42501', 'a club trainer gets no overview');
reset role;
select tests.login('00000000-0000-0000-0000-000000002625');
select tests.fails_with($$select public.get_club_overview('c0000000-0000-0000-0000-000000002621')$$, '42501', 'another club gets no overview');
reset role;
set role anon;
select tests.fails($$select public.get_club_overview('c0000000-0000-0000-0000-000000002621')$$, 'anon gets no overview');
select tests.fails(format('select public.attach_link_to_club(%L, %L)', :'link_ta', 'c0000000-0000-0000-0000-000000002621'), 'anon cannot attach');
reset role;

-- ------------------------------------------------ attach a client: trainer proposes, the client agrees
select tests.login('00000000-0000-0000-0000-000000002627');
select tests.fails_with(format('select public.attach_link_to_club(%L, %L)', :'link_sb', 'c0000000-0000-0000-0000-000000002621'),
  '42501', 'a solo trainer cannot attach a client to a club they are not in');
reset role;
select tests.login('00000000-0000-0000-0000-000000002623');
select tests.fails_with(format('select public.attach_link_to_club(%L, %L)', :'link_ta', 'c0000000-0000-0000-0000-000000002622'),
  '42501', 'T cannot attach to another club');
select tests.fails_with(format('select public.attach_link_to_club(%L, %L)', :'link_lc', 'c0000000-0000-0000-0000-000000002621'),
  '42501', 'T cannot attach L''s client');
select tests.ok((public.attach_link_to_club(:'link_ta', 'c0000000-0000-0000-0000-000000002621')).club_proposed_id = 'c0000000-0000-0000-0000-000000002621',
  'T proposes to train A in the club');
select tests.ok((select club_id is null from public.trainer_clients where id = :'link_ta'), 'not the club''s yet');
select tests.fails(format($$update public.trainer_clients set club_id = 'c0000000-0000-0000-0000-000000002621' where id = %L$$, :'link_ta'),
  'a direct write of club_id is refused');
select tests.ok((select club_id is null from public.trainer_clients where id = :'link_ta'), 'still no club');
select tests.fails_with(format('select public.respond_club_link(%L, true)', :'link_ta'), '42501', 'the trainer cannot answer for the client');
reset role;
select tests.login('00000000-0000-0000-0000-000000002621');
select tests.fails_with(format('select public.attach_link_to_club(%L, %L)', :'link_ta', 'c0000000-0000-0000-0000-000000002621'),
  '42501', 'club staff cannot attach a trainer''s client');
select tests.ok((public.get_club_overview('c0000000-0000-0000-0000-000000002621') ->> 'pending_proposals')::int = 1, 'overview: one proposal waits (count only)');
select tests.ok(jsonb_array_length(public.get_club_overview('c0000000-0000-0000-0000-000000002621') -> 'clients') = 0, 'overview: the client is not shown before agreeing');
select tests.ok(not private.club_admin_sees_client('00000000-0000-0000-0000-000000002624'), 'club_admin_sees_client: not before agreeing');
reset role;

select tests.login('00000000-0000-0000-0000-000000002624');
select tests.ok(tests.count_rows(format($$select 1 from public.trainer_clients where id = %L and club_proposed_id is not null$$, :'link_ta')) = 1,
  'the client sees the proposal on their link');
select tests.ok(tests.count_rows($$select 1 from public.clubs where id = 'c0000000-0000-0000-0000-000000002621'$$) = 1, 'and the club name');
select tests.ok((public.respond_club_link(:'link_ta', true)).club_id = 'c0000000-0000-0000-0000-000000002621', 'the client agrees: a club client');
select tests.fails_with(format('select public.respond_club_link(%L, true)', :'link_ta'), '22023', 'nothing to answer any more');
reset role;

select tests.login('00000000-0000-0000-0000-000000002621');
select public.get_club_overview('c0000000-0000-0000-0000-000000002621') as ov \gset
select tests.ok((select count(*) from jsonb_array_elements((:'ov'::jsonb) -> 'clients') c
  where c ->> 'client_name' = 'Клиент А' and c ->> 'trainer_name' = 'Тренер Т' and c ->> 'status' = 'active') = 1, 'overview: A with trainer T');
select tests.ok(not ((:'ov'::jsonb)::text like '%cl-a@test.local%'), 'overview: still no client e-mail');
select tests.ok((:'ov'::jsonb ->> 'pending_proposals')::int = 0, 'overview: no proposal left');
select tests.ok(private.club_admin_sees_client('00000000-0000-0000-0000-000000002624'), 'club_admin_sees_client: the owner, after agreeing');
select tests.ok(tests.count_rows(format('select 1 from public.trainer_clients where id = %L', :'link_ta')) = 1, 'the owner sees the club link');
select tests.ok(not private.club_admin_sees_client('00000000-0000-0000-0000-000000002628'), 'club_admin_sees_client: never a solo client');
select tests.ok(tests.count_rows(format('select 1 from public.trainer_clients where id = %L', :'link_sb')) = 0, 'the club sees no solo link');
select tests.ok(tests.count_rows($$select 1 from public.profiles where id = '00000000-0000-0000-0000-000000002628'$$) = 0, 'the club sees no solo client');
reset role;
select tests.login('00000000-0000-0000-0000-000000002622');
select tests.ok(private.club_admin_sees_client('00000000-0000-0000-0000-000000002624'), 'club_admin_sees_client: the admin too');
reset role;
select tests.login('00000000-0000-0000-0000-000000002625');
select tests.ok(not private.club_admin_sees_client('00000000-0000-0000-0000-000000002624'), 'club_admin_sees_client: not another club');
select tests.ok(tests.count_rows(format('select 1 from public.trainer_clients where id = %L', :'link_ta')) = 0, 'another club sees no link');
reset role;
select tests.login('00000000-0000-0000-0000-000000002626');
select tests.ok(tests.count_rows(format('select 1 from public.trainer_clients where id = %L', :'link_ta')) = 0, 'another trainer sees no link');
reset role;

-- a client may decline; then the proposal is gone
select tests.login('00000000-0000-0000-0000-000000002629');
select public.attach_link_to_club(:'link_lc', 'c0000000-0000-0000-0000-000000002621');
reset role;
select tests.login('00000000-0000-0000-0000-00000000262a');
select tests.ok((public.respond_club_link(:'link_lc', false)).club_proposed_id is null, 'the client declines');
select tests.ok((select club_id is null from public.trainer_clients where id = :'link_lc'), 'declined: still a solo link');
reset role;

-- ------------------------------------------------ detach: client, staff; a stranger cannot
select tests.login('00000000-0000-0000-0000-000000002629');
select public.attach_link_to_club(:'link_lc', 'c0000000-0000-0000-0000-000000002621');
reset role;
select tests.login('00000000-0000-0000-0000-00000000262a');
select public.respond_club_link(:'link_lc', true);
select tests.ok((public.detach_link_from_club(:'link_lc')).club_id is null, 'the client leaves the club, keeps the trainer');
select tests.ok((select status = 'active' from public.trainer_clients where id = :'link_lc'), 'the link is still active');
reset role;
select tests.login('00000000-0000-0000-0000-000000002625');
select tests.fails_with(format('select public.detach_link_from_club(%L)', :'link_ta'), '42501', 'another club cannot detach');
reset role;
select tests.login('00000000-0000-0000-0000-000000002622');
select tests.ok((public.detach_link_from_club(:'link_ta')).club_id is null, 'club staff can detach a client');
reset role;

-- ------------------------------------------------ a trainer who leaves keeps the clients (owner's decision 1)
select tests.login('00000000-0000-0000-0000-000000002629');
select public.attach_link_to_club(:'link_lc', 'c0000000-0000-0000-0000-000000002621');
reset role;
select tests.login('00000000-0000-0000-0000-00000000262a');
select public.respond_club_link(:'link_lc', true);
reset role;
select tests.login('00000000-0000-0000-0000-000000002629');
select public.end_club_membership(id) from public.club_memberships where user_id = auth.uid() and club_id = 'c0000000-0000-0000-0000-000000002621';
select tests.ok((select club_id is null and status = 'active' from public.trainer_clients where id = :'link_lc'), 'L left: the client stays with L, not the club''s');
select tests.ok((public.request_to_join_club('c0000000-0000-0000-0000-000000002621')).status = 'requested', 'L may ask to join again');
reset role;

select tests.login('00000000-0000-0000-0000-000000002623');
select public.attach_link_to_club(:'link_ta', 'c0000000-0000-0000-0000-000000002621');
reset role;
select tests.login('00000000-0000-0000-0000-000000002624');
select public.respond_club_link(:'link_ta', true);
reset role;
select tests.login('00000000-0000-0000-0000-000000002623');
select public.attach_link_to_club(:'link_td', 'c0000000-0000-0000-0000-000000002621');
reset role;
select tests.login('00000000-0000-0000-0000-000000002621');
select public.end_club_membership(id) from public.club_memberships where user_id = '00000000-0000-0000-0000-000000002623';
select tests.ok(jsonb_array_length(public.get_club_overview('c0000000-0000-0000-0000-000000002621') -> 'clients') = 0, 'T removed: the club has no clients');
reset role;
select tests.ok((select club_id is null and status = 'active' from public.trainer_clients where id = :'link_ta'), 'T removed: A stays with T');
select tests.ok((select club_proposed_id is null from public.trainer_clients where id = :'link_td'), 'T removed: the open proposal for D is gone');
select tests.login('00000000-0000-0000-0000-000000002623');
select tests.fails_with(format('select public.attach_link_to_club(%L, %L)', :'link_ta', 'c0000000-0000-0000-0000-000000002621'),
  '42501', 'a removed trainer cannot attach any more');
reset role;

-- the owner re-invites the removed trainer
select tests.login('00000000-0000-0000-0000-000000002621');
select tests.ok((public.invite_club_member('c0000000-0000-0000-0000-000000002621', 'trainer', '00000000-0000-0000-0000-000000002623', null)).status = 'invited',
  'a removed trainer can be invited again');
reset role;

-- ------------------------------------------------ insert guard
select tests.login('00000000-0000-0000-0000-000000002626');
select tests.fails_with($$insert into public.trainer_clients (trainer_id, client_id, requested_by, club_proposed_id)
  values (auth.uid(), '00000000-0000-0000-0000-000000002628', auth.uid(), 'c0000000-0000-0000-0000-000000002622')$$,
  '42501', 'a new link cannot carry a club proposal');
reset role;
update public.clubs set verified_at = null where id = 'c0000000-0000-0000-0000-000000002622';
select tests.login('00000000-0000-0000-0000-000000002626');
select tests.fails($$insert into public.trainer_clients (trainer_id, client_id, requested_by, club_id)
  values (auth.uid(), '00000000-0000-0000-0000-000000002628', auth.uid(), 'c0000000-0000-0000-0000-000000002622')$$,
  'a trainer of an un-verified club cannot open a club link');
reset role;

\echo All club links assertions passed
