-- Client-invitation RLS, token lifecycle, and relationship acceptance.
\set ON_ERROR_STOP 1
set client_min_messages = warning;
grant usage on schema tests to service_role;
grant execute on function tests.ok(boolean, text) to service_role;
-- Round 3 stage 1 (migration 20261220090000): inviting needs a VERIFIED trainer, and a v2
-- invitation is accepted only by an account with a confirmed e-mail — as on the live project.
update public.profiles set trainer_verified_at = now()
 where id in ('00000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000005');
update auth.users set email_confirmed_at = now()
 where id in ('00000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000004');

-- A trainer can read and manage only their invitation metadata; token hashes
-- are not selectable and state transitions remain server-only.
select tests.login('00000000-0000-0000-0000-000000000002');
select tests.ok(
  tests.count_rows('select id from public.client_invitations') = 0,
  'trainer initially sees no invitations'
);
select tests.fails('select token_hash from public.client_invitations', 'trainer cannot read token hashes');
select tests.fails('select token_ciphertext from public.client_invitations', 'trainer cannot read encrypted tokens');
insert into public.client_invitations (invited_by, email, token_hash, expires_at)
  values ('00000000-0000-0000-0000-000000000002', 'manual@test.local', repeat('e', 64), now() + interval '7 days');
select tests.fails(
  $$update public.client_invitations set status = 'accepted' where email = 'manual@test.local'$$,
  'trainer cannot transition invitation state directly'
);
select tests.fails(
  $$select public.issue_client_invitation(
    '00000000-0000-0000-0000-000000000002', 'client2@test.local',
    repeat('a', 64), repeat('f', 96), repeat('0', 24)
  )$$,
  'authenticated trainer cannot invoke the service-role issue RPC'
);
reset role;

select tests.login('00000000-0000-0000-0000-000000000005');
select tests.fails(
  $$insert into public.client_invitations (invited_by, email, token_hash, expires_at)
    values ('00000000-0000-0000-0000-000000000002', 'other@test.local', repeat('f', 64), now() + interval '7 days')$$,
  'a trainer cannot write another trainer''s invitation'
);
reset role;

-- Edge Functions issue and rotate a single pending invitation per trainer/email.
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
set role service_role;
select public.issue_client_invitation(
  '00000000-0000-0000-0000-000000000002', 'client2@test.local',
  repeat('a', 64), repeat('f', 96), repeat('0', 24)
);
select public.record_client_invitation_delivery(
  (select id from public.client_invitations
   where invited_by = '00000000-0000-0000-0000-000000000002'
     and email = 'client2@test.local' and status = 'pending'),
  'failed',
  'smtp_unavailable'
);
select tests.fails(
  $$select public.issue_client_invitation(
    '00000000-0000-0000-0000-000000000002', 'client2@test.local',
    repeat('b', 64), repeat('e', 96), repeat('1', 24)
  )$$,
  'resend is blocked during the 24-hour cooldown'
);
select tests.ok(
  (select invite_count = 1 and token_hash = repeat('a', 64)
   from public.client_invitations
   where invited_by = '00000000-0000-0000-0000-000000000002'
     and email = 'client2@test.local' and status = 'pending'),
  'a blocked resend does not rotate the token or increment the count'
);
update public.client_invitations
   set last_invited_at = now() - interval '25 hours'
 where invited_by = '00000000-0000-0000-0000-000000000002'
   and email = 'client2@test.local'
   and status = 'pending';
select last_invited_at as previous_invited_at
  from public.client_invitations
 where invited_by = '00000000-0000-0000-0000-000000000002'
   and email = 'client2@test.local'
   and status = 'pending'
\gset
select public.issue_client_invitation(
  '00000000-0000-0000-0000-000000000002', 'client2@test.local',
  repeat('b', 64), repeat('e', 96), repeat('1', 24)
);
select tests.ok(
  (select count(*) from public.client_invitations
   where invited_by = '00000000-0000-0000-0000-000000000002'
     and email = 'client2@test.local' and status = 'pending') = 1,
  're-issuing reuses the pending invitation'
);
select tests.ok(
  (select invite_count = 2 and token_hash = repeat('b', 64)
   from public.client_invitations
   where invited_by = '00000000-0000-0000-0000-000000000002'
     and email = 'client2@test.local' and status = 'pending'),
  're-issuing rotates the token and increments its count'
);
select tests.ok(
  (select token_ciphertext = repeat('e', 96) and token_iv = repeat('1', 24)
   from public.client_invitations
   where invited_by = '00000000-0000-0000-0000-000000000002'
     and email = 'client2@test.local' and status = 'pending'),
  're-issuing stores only the encrypted token material'
);
select tests.ok(
  (select last_invited_at > :'previous_invited_at'::timestamptz
   from public.client_invitations
   where invited_by = '00000000-0000-0000-0000-000000000002'
     and email = 'client2@test.local' and status = 'pending'),
  're-issuing updates the last invited timestamp'
);
select tests.ok(
  (select delivery_status = 'pending' and delivery_error_code is null
   from public.client_invitations
   where invited_by = '00000000-0000-0000-0000-000000000002'
     and email = 'client2@test.local' and status = 'pending'),
  'a new send attempt clears the previous delivery result'
);
select public.record_client_invitation_delivery(
  (select id from public.client_invitations
   where invited_by = '00000000-0000-0000-0000-000000000002'
     and email = 'client2@test.local' and status = 'pending'),
  'failed',
  'smtp_unavailable'
);
select tests.ok(
  (select delivery_status = 'failed' and delivery_error_code = 'smtp_unavailable'
   from public.client_invitations
   where invited_by = '00000000-0000-0000-0000-000000000002'
     and email = 'client2@test.local' and status = 'pending'),
  'provider failure code is stored without the provider response'
);
select tests.ok(
  (select count(*) = 0 from public.trainer_clients
   where trainer_id = '00000000-0000-0000-0000-000000000002'
     and client_id = '00000000-0000-0000-0000-000000000004'),
  're-issuing does not create a trainer-client relationship'
);
select tests.ok(
  (select expires_at between now() + interval '6 days 23 hours'
                          and now() + interval '7 days 1 minute'
   from public.client_invitations
   where invited_by = '00000000-0000-0000-0000-000000000002'
     and email = 'client2@test.local' and status = 'pending'),
  'invitations expire after seven days'
);
select tests.ok(
  not (public.inspect_client_invitation(repeat('b', 64)) ? 'token_hash'),
  'inspection never returns the token hash'
);
reset role;

-- Only the inviting trainer can see metadata rows.
select tests.login('00000000-0000-0000-0000-000000000005');
select tests.ok(
  tests.count_rows('select id from public.client_invitations') = 0,
  'another trainer cannot see this invitation'
);
reset role;
select tests.login('00000000-0000-0000-0000-000000000002');
select tests.ok(
  tests.count_rows('select id from public.client_invitations') = 2,
  'inviting trainer can read their invitation metadata'
);
select tests.ok(
  (select link_available from public.client_invitations
   where invited_by = '00000000-0000-0000-0000-000000000002'
     and email = 'client2@test.local' and status = 'pending'),
  'trainer can see whether the pending invitation link is available'
);
reset role;

-- A valid token links the client and is idempotent on subsequent opens.
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
set role service_role;
select tests.ok(
  public.accept_client_invitation(
    repeat('b', 64), '00000000-0000-0000-0000-000000000004', 'client2@test.local'
  )->>'status' = 'accepted',
  'client accepts a valid invitation'
);
select tests.ok(
  (select status = 'active' from public.trainer_clients
   where trainer_id = '00000000-0000-0000-0000-000000000002'
     and client_id = '00000000-0000-0000-0000-000000000004'),
  'acceptance activates the trainer-client relationship'
);
select tests.ok(
  (select status = 'accepted' and accepted_at is not null and trainer_client_id is not null
          and token_ciphertext is null and token_iv is null and not link_available
   from public.client_invitations where token_hash = repeat('b', 64)),
  'acceptance records its state and relationship and clears encrypted token material'
);
select tests.ok(
  public.accept_client_invitation(
    repeat('b', 64), '00000000-0000-0000-0000-000000000004', 'client2@test.local'
  )->>'status' = 'accepted'
  and (select count(*) = 1 from public.trainer_clients
       where trainer_id = '00000000-0000-0000-0000-000000000002'
         and client_id = '00000000-0000-0000-0000-000000000004'),
  'opening an accepted invitation does not create another relationship'
);
delete from public.trainer_clients
 where trainer_id = '00000000-0000-0000-0000-000000000002'
   and client_id = '00000000-0000-0000-0000-000000000004';
select tests.ok(
  (select status = 'accepted' and trainer_client_id is null
   from public.client_invitations where token_hash = repeat('b', 64)),
  'deleting a relationship preserves the accepted invitation history'
);
reset role;

-- Expired and unknown tokens are not accepted.
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
set role service_role;
insert into public.client_invitations (
  invited_by, email, token_hash, status, invited_at, last_invited_at, expires_at
) values (
  '00000000-0000-0000-0000-000000000002',
  'expired@test.local',
  repeat('c', 64),
  'pending',
  now() - interval '8 days',
  now() - interval '8 days',
  now() - interval '1 day'
);
select tests.ok(
  public.inspect_client_invitation(repeat('c', 64))->>'status' = 'expired',
  'expired token is marked expired during inspection'
);
select tests.ok(
  public.accept_client_invitation(
    repeat('c', 64), '00000000-0000-0000-0000-000000000004', 'expired@test.local'
  )->>'status' = 'expired',
  'expired token cannot be accepted'
);
select tests.ok(
  public.inspect_client_invitation(repeat('d', 64))->>'status' = 'invalid',
  'unknown token is invalid'
);
reset role;
