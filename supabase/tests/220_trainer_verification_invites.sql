-- Раунд 3, этап 1 (security review 2026-12-20): trainer verification, invitation tokens v2
-- (migration 20261220090000).
-- Fixtures: 2201 = a new (unverified) trainer; 2202 = a client he links to; 2203 = a platform
-- admin (club account); 2204 = an unrelated client; 2205 = a verified trainer before onboarding.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000002201', 'verify-trainer@test.local',  '{"account_role":"trainer","full_name":"Новый Тренер"}'),
  ('00000000-0000-0000-0000-000000002202', 'verify-client@test.local',   '{"account_role":"client","full_name":"Клиент Проверки"}'),
  ('00000000-0000-0000-0000-000000002203', 'verify-admin@test.local',    '{"account_role":"club","full_name":"Админ Платформы"}'),
  ('00000000-0000-0000-0000-000000002204', 'verify-stranger@test.local', '{"account_role":"client","full_name":"Посторонний"}'),
  ('00000000-0000-0000-0000-000000002205', 'verify-switch@test.local',   '{"account_role":"trainer","full_name":"Меняет Роль"}');
insert into private.platform_admins (user_id) values ('00000000-0000-0000-0000-000000002203');

-- ------------------------------------------------ a new trainer starts unverified
select tests.ok((select trainer_verified_at is null from public.profiles where id = '00000000-0000-0000-0000-000000002201'),
  'a trainer who signs up is NOT verified');
select tests.login('00000000-0000-0000-0000-000000002201');
select tests.ok(not public.is_platform_admin(), 'a trainer is not a platform admin');
select tests.fails($$update public.profiles set trainer_verified_at = now() where id = auth.uid()$$,
  'a trainer cannot verify himself');
select tests.fails($$select public.set_trainer_verified('00000000-0000-0000-0000-000000002201', true)$$,
  'a trainer cannot call the admin RPC');
select tests.fails($$select * from public.list_trainer_verifications()$$,
  'a trainer cannot list trainer verifications');
select tests.ok(tests.count_rows($$select 1 from public.profiles where id = auth.uid()$$) = 1,
  'an unverified trainer still sees his own profile');
-- direct invitation rows are a verified-trainer action too
select tests.fails($$insert into public.client_invitations (invited_by, email, token_hash, expires_at)
  values (auth.uid(), 'direct@test.local', repeat('c', 64), now() + interval '7 days')$$,
  'an unverified trainer cannot write invitation rows directly');
-- an in-app link request is a verified-trainer action too (no way around send-invite)
select tests.fails($$insert into public.trainer_clients (trainer_id, client_id, requested_by) values
  ('00000000-0000-0000-0000-000000002201', '00000000-0000-0000-0000-000000002202', '00000000-0000-0000-0000-000000002201')$$,
  'an unverified trainer cannot request a link to a client');
reset role;
select tests.login('00000000-0000-0000-0000-000000002204');
select tests.fails($$insert into public.trainer_clients (trainer_id, client_id, requested_by) values
  ('00000000-0000-0000-0000-000000002201', '00000000-0000-0000-0000-000000002204', '00000000-0000-0000-0000-000000002204')$$,
  'a client cannot request an unverified trainer');
reset role;
-- a link made before (as the owner): the client keeps seeing the trainer through it
insert into public.trainer_clients (trainer_id, client_id, requested_by) values
  ('00000000-0000-0000-0000-000000002201', '00000000-0000-0000-0000-000000002202', '00000000-0000-0000-0000-000000002201');

-- ------------------------------------------------ directory: only verified trainers
select tests.login('00000000-0000-0000-0000-000000002204');
select tests.ok(tests.count_rows($$select 1 from public.profiles where id = '00000000-0000-0000-0000-000000002201'$$) = 0,
  'an unverified trainer is not in the trainer directory');
reset role;
select tests.login('00000000-0000-0000-0000-000000002202');
select tests.ok(tests.count_rows($$select 1 from public.profiles where id = '00000000-0000-0000-0000-000000002201'$$) = 1,
  'a client with a link to the trainer still sees him');
reset role;

-- ------------------------------------------------ send-invite: issue RPC refuses an unverified trainer
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
set role service_role;
select tests.fails($$select public.issue_client_invitation(
    '00000000-0000-0000-0000-000000002201', 'unverified-invite@test.local',
    repeat('1', 64), repeat('2', 96), repeat('3', 24))$$,
  'issue_client_invitation refuses an unverified trainer');
select tests.ok(public.is_trainer_verified('00000000-0000-0000-0000-000000002201') = false,
  'service role: is_trainer_verified() = false before approval');
reset role;
set role anon;
select tests.fails($$select public.is_trainer_verified('00000000-0000-0000-0000-000000002201')$$,
  'anon cannot ask about verification');
reset role;

-- ------------------------------------------------ the platform admin approves
select tests.login('00000000-0000-0000-0000-000000002203');
select tests.ok(public.is_platform_admin(), 'the platform admin is recognised');
select tests.ok((select count(*) from public.list_trainer_verifications()
                  where trainer_id = '00000000-0000-0000-0000-000000002201' and verified_at is null
                    and email = 'verify-trainer@test.local' and full_name = 'Новый Тренер') = 1,
  'the admin sees the pending trainer with name and e-mail');
select tests.fails($$select public.set_trainer_verified('00000000-0000-0000-0000-000000002202', true)$$,
  'a client account cannot be verified as a trainer');
select public.set_trainer_verified('00000000-0000-0000-0000-000000002201', true);
select tests.ok((select trainer_verified_at is not null and trainer_verified_by = '00000000-0000-0000-0000-000000002203'
                   from public.profiles where id = '00000000-0000-0000-0000-000000002201'),
  'approval stores who and when');
reset role;

select tests.login('00000000-0000-0000-0000-000000002204');
select tests.ok(tests.count_rows($$select 1 from public.profiles where id = '00000000-0000-0000-0000-000000002201'$$) = 1,
  'a verified trainer is in the directory');
insert into public.trainer_clients (trainer_id, client_id, requested_by) values
  ('00000000-0000-0000-0000-000000002201', '00000000-0000-0000-0000-000000002204', '00000000-0000-0000-0000-000000002204');
select tests.ok(tests.count_rows($$select 1 from public.trainer_clients
  where trainer_id = '00000000-0000-0000-0000-000000002201' and client_id = auth.uid() and status = 'pending'$$) = 1,
  'a client can request a verified trainer');
reset role;

-- ------------------------------------------------ v2 invitation tokens
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
set role service_role;
select (public.issue_client_invitation(
    '00000000-0000-0000-0000-000000002201', 'verified-invite@test.local',
    repeat('4', 64), repeat('5', 96), repeat('6', 24))).id as inv \gset
select tests.ok((select token_version = 2 from public.client_invitations where id = :'inv'),
  'a new invitation is token version 2 (INVITATION_TOKEN_KEY, e-mail-verified acceptance)');
select tests.ok(public.inspect_client_invitation(repeat('4', 64)) ->> 'token_version' = '2',
  'inspect returns the token version for accept-invite');
-- legacy row (issued before this release) keeps version 1 until it is re-sent
update public.client_invitations set token_version = 1, last_invited_at = now() - interval '25 hours' where id = :'inv';
select tests.ok(public.inspect_client_invitation(repeat('4', 64)) ->> 'token_version' = '1',
  'a legacy invitation reports version 1');
select public.issue_client_invitation(
    '00000000-0000-0000-0000-000000002201', 'verified-invite@test.local',
    repeat('7', 64), repeat('8', 96), repeat('9', 24));
select tests.ok((select token_version = 2 and token_hash = repeat('7', 64) from public.client_invitations where id = :'inv'),
  're-sending a legacy invitation rotates the token and upgrades it to version 2');

-- the verification e-mail for a link opened without a session: at most one per 5 minutes
select tests.ok(public.claim_invitation_verification_email(repeat('7', 64)), 'first verification e-mail is allowed');
select tests.ok(not public.claim_invitation_verification_email(repeat('7', 64)), 'a second one within 5 minutes is not');
select tests.ok(not public.claim_invitation_verification_email(repeat('0', 64)), 'an unknown token gets no e-mail');
update public.client_invitations set verification_sent_at = now() - interval '6 minutes' where id = :'inv';
select tests.ok(public.claim_invitation_verification_email(repeat('7', 64)), 'after 5 minutes it is allowed again');
update public.client_invitations
   set invited_at = now() - interval '8 days', expires_at = now() - interval '1 minute', verification_sent_at = null
 where id = :'inv';
select tests.ok(not public.claim_invitation_verification_email(repeat('7', 64)), 'an expired invitation gets no e-mail');

-- a v2 invitation: only an account whose e-mail is CONFIRMED can accept it (a leaked link
-- plus a freshly made, unconfirmed account for that address is not enough)
select public.issue_client_invitation(
    '00000000-0000-0000-0000-000000002201', 'verify-client@test.local',
    repeat('d', 64), repeat('e', 96), repeat('f', 24));
select tests.ok(public.accept_client_invitation(repeat('d', 64), '00000000-0000-0000-0000-000000002202',
                  'verify-client@test.local') ->> 'status' = 'invalid',
  'v2: an account with an unconfirmed e-mail cannot accept');
reset role;
update auth.users set email_confirmed_at = now() where id = '00000000-0000-0000-0000-000000002202';
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
set role service_role;
select tests.ok(public.accept_client_invitation(repeat('d', 64), '00000000-0000-0000-0000-000000002202',
                  'verify-client@test.local') ->> 'status' = 'accepted',
  'v2: the same account accepts once its e-mail is confirmed');
select tests.ok(public.accept_client_invitation(repeat('d', 64), '00000000-0000-0000-0000-000000002204',
                  'verify-client@test.local') ->> 'status' = 'invalid',
  'v2: an accepted link is used up — another account gets nothing');
select tests.ok(not public.claim_invitation_verification_email(repeat('d', 64)),
  'an accepted invitation sends no more confirmation e-mails');
reset role;
select tests.login('00000000-0000-0000-0000-000000002201');
select tests.fails($$select public.claim_invitation_verification_email(repeat('7', 64))$$,
  'only the service role claims verification e-mails');
select tests.fails($$select verification_sent_at from public.client_invitations$$,
  'the trainer cannot read verification timestamps');
reset role;

-- ------------------------------------------------ role change drops the verification
update public.profiles set trainer_verified_at = now() where id = '00000000-0000-0000-0000-000000002205';
select tests.login('00000000-0000-0000-0000-000000002205');
update public.profiles set account_role = 'client' where id = auth.uid();
update public.profiles set account_role = 'trainer' where id = auth.uid();
reset role;
select tests.ok((select trainer_verified_at is null from public.profiles where id = '00000000-0000-0000-0000-000000002205'),
  'switching the role away from trainer and back needs a new verification');
insert into public.trainer_clients (id, trainer_id, client_id, requested_by) values
  ('00000000-0000-0000-0000-0000000022c5', '00000000-0000-0000-0000-000000002205',
   '00000000-0000-0000-0000-000000002204', '00000000-0000-0000-0000-000000002204');
select tests.login('00000000-0000-0000-0000-000000002205');
select tests.fails($$select public.respond_trainer_client('00000000-0000-0000-0000-0000000022c5', true)$$,
  'an unverified trainer cannot accept a client''s request');
select tests.ok((public.respond_trainer_client('00000000-0000-0000-0000-0000000022c5', false)).status = 'declined',
  'an unverified trainer can still decline it');
reset role;

-- ------------------------------------------------ the admin can withdraw it
select tests.login('00000000-0000-0000-0000-000000002203');
select public.set_trainer_verified('00000000-0000-0000-0000-000000002201', false);
reset role;
select tests.ok((select trainer_verified_at is null and trainer_verified_by is null
                   from public.profiles where id = '00000000-0000-0000-0000-000000002201'),
  'withdrawing the verification clears it');
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
set role service_role;
select tests.fails($$select public.issue_client_invitation(
    '00000000-0000-0000-0000-000000002201', 'after-withdraw@test.local',
    repeat('a', 64), repeat('b', 96), repeat('c', 24))$$,
  'after withdrawal the trainer cannot invite again');
reset role;
\echo All trainer verification / invitation v2 assertions passed
