-- Раунд 3, этап 1 (security review 2026-12-20), DBA-M01/M04: trainer verification and
-- invitation tokens v2.
--
--   * Trainer verification. account_role = 'trainer' is self-declared at sign-up; it is no
--     longer enough to invite clients or to be listed in the trainer directory.
--     profiles.trainer_verified_at / trainer_verified_by are set ONLY by a platform admin
--     (private.platform_admins, filled by the owner in the SQL editor) through
--     set_trainer_verified(); authenticated users have no UPDATE grant on these columns.
--     Changing account_role drops the verification. Trainers that exist when this migration
--     runs are verified now (they were approved in practice: nothing that works today breaks).
--   * Gates: issue_client_invitation (send-invite), direct client_invitations writes, new
--     trainer_clients link requests (either side) and a trainer accepting a client's request need a
--     verified trainer (links that exist stay as they are); private.can_view_profile lists only verified trainers to everyone
--     (a client linked to a trainer still sees him through the relationship).
--   * Invitation tokens v2: client_invitations.token_version — 1 = issued before this release
--     (sealed with the key derived from the service-role key; accept-invite keeps the old
--     flow for them until they expire, at most 7 days), 2 = sealed with INVITATION_TOKEN_KEY,
--     accepted only by an account whose e-mail is confirmed (a leaked link alone is useless).
--     Re-sending a v1 invitation rotates the token and makes it v2.
--     verification_sent_at throttles the confirmation e-mail accept-invite sends when a v2
--     link is opened without a session (one per 5 minutes per invitation).
-- Forward-only, additive.

-- ---------------------------------------------------------------------------
-- Platform admins (no API access to the table; the owner adds rows in the SQL editor).
-- ---------------------------------------------------------------------------
create table private.platform_admins (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
comment on table private.platform_admins is
  'Round 3 stage 1: accounts allowed to verify trainers. Add: insert into private.platform_admins (user_id) select id from auth.users where email = ''…'';';
alter table private.platform_admins enable row level security;
revoke all on private.platform_admins from public, anon, authenticated;

create or replace function private.is_platform_admin()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from private.platform_admins a where a.user_id = auth.uid());
$$;

-- ---------------------------------------------------------------------------
-- Verification columns.
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column trainer_verified_at timestamptz,
  add column trainer_verified_by uuid references public.profiles (id) on delete set null;
comment on column public.profiles.trainer_verified_at is
  'Round 3 stage 1: set by a platform admin (set_trainer_verified); null = the trainer cannot invite and is not in the directory.';

-- Existing trainers keep working.
update public.profiles set trainer_verified_at = now()
 where account_role = 'trainer' and trainer_verified_at is null;

create or replace function private.is_verified_trainer(p_user_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.profiles p
     where p.id = p_user_id and p.account_role = 'trainer' and p.trainer_verified_at is not null);
$$;

-- A role change needs a new verification.
create or replace function private.reset_trainer_verification()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.account_role is distinct from old.account_role then
    new.trainer_verified_at := null;
    new.trainer_verified_by := null;
  end if;
  return new;
end;
$$;

create trigger profiles_reset_trainer_verification before update of account_role on public.profiles
  for each row execute function private.reset_trainer_verification();

-- ---------------------------------------------------------------------------
-- Directory: every signed-in user sees VERIFIED trainers; the other branches are unchanged
-- (20261211090100_accounts_clubs_relationships.sql).
-- ---------------------------------------------------------------------------
create or replace function private.can_view_profile(p_target uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select p_target = auth.uid()
    or exists (select 1 from public.profiles p
                where p.id = p_target and p.account_role = 'trainer' and p.trainer_verified_at is not null)
    or exists (
      select 1 from public.trainer_clients tc
      where tc.status in ('pending', 'active')
        and ((tc.trainer_id = auth.uid() and tc.client_id = p_target)
          or (tc.client_id = auth.uid() and tc.trainer_id = p_target)))
    or exists (
      select 1
      from public.club_memberships me
      join public.club_memberships them on them.club_id = me.club_id
      where me.user_id = auth.uid() and them.user_id = p_target
        and ((me.status = 'active' and me.role in ('owner', 'admin'))
          or (them.status = 'active' and them.role in ('owner', 'admin'))))
    or private.can_message(p_target);
$$;

-- ---------------------------------------------------------------------------
-- Admin RPCs.
-- ---------------------------------------------------------------------------
create or replace function public.is_platform_admin()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select private.is_platform_admin();
$$;

create or replace function public.list_trainer_verifications()
returns table (trainer_id uuid, full_name text, email text, created_at timestamptz,
               verified_at timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not private.is_platform_admin() then
    raise exception 'platform admin only' using errcode = '42501';
  end if;
  return query
    select p.id, p.full_name, u.email::text, p.created_at, p.trainer_verified_at
      from public.profiles p
      join auth.users u on u.id = p.id
     where p.account_role = 'trainer'
     order by (p.trainer_verified_at is not null), p.created_at desc;
end;
$$;

create or replace function public.set_trainer_verified(p_trainer_id uuid, p_verified boolean)
returns timestamptz
language plpgsql security definer set search_path = ''
as $$
declare
  v_at timestamptz;
begin
  if not private.is_platform_admin() then
    raise exception 'platform admin only' using errcode = '42501';
  end if;
  if p_verified is null then
    raise exception 'p_verified is required' using errcode = '22023';
  end if;
  update public.profiles
     set trainer_verified_at = case when p_verified then coalesce(trainer_verified_at, now()) end,
         trainer_verified_by = case when p_verified then auth.uid() end
   where id = p_trainer_id and account_role = 'trainer'
  returning trainer_verified_at into v_at;
  if not found then
    raise exception 'not a trainer account' using errcode = '22023';
  end if;
  return v_at;
end;
$$;

-- For send-invite (service role): a clear refusal before any token is made.
create or replace function public.is_trainer_verified(p_trainer_id uuid)
returns boolean
language plpgsql stable security definer set search_path = ''
as $$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  return private.is_verified_trainer(p_trainer_id);
end;
$$;

revoke all on function public.is_platform_admin() from public, anon;
revoke all on function public.list_trainer_verifications() from public, anon;
revoke all on function public.set_trainer_verified(uuid, boolean) from public, anon;
revoke all on function public.is_trainer_verified(uuid) from public, anon, authenticated;
grant execute on function public.is_platform_admin() to authenticated;
grant execute on function public.list_trainer_verifications() to authenticated;
grant execute on function public.set_trainer_verified(uuid, boolean) to authenticated;
grant execute on function public.is_trainer_verified(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- Invitations: token version, verification e-mail throttle, verified-trainer gates.
-- ---------------------------------------------------------------------------
alter table public.client_invitations
  add column token_version smallint not null default 1 check (token_version in (1, 2)),
  add column verification_sent_at timestamptz;
-- Rows that exist now are v1; every row created from now on is v2.
alter table public.client_invitations alter column token_version set default 2;
comment on column public.client_invitations.token_version is
  'Round 3 stage 1: 1 = legacy (service-role-derived key, old acceptance); 2 = INVITATION_TOKEN_KEY + confirmed e-mail.';

drop policy client_invitations_insert_inviter on public.client_invitations;
drop policy client_invitations_update_inviter on public.client_invitations;
create policy client_invitations_insert_inviter
  on public.client_invitations
  for insert to authenticated
  with check (invited_by = (select auth.uid()) and private.is_verified_trainer((select auth.uid())));
create policy client_invitations_update_inviter
  on public.client_invitations
  for update to authenticated
  using (invited_by = (select auth.uid()) and private.is_verified_trainer((select auth.uid())))
  with check (invited_by = (select auth.uid()) and private.is_verified_trainer((select auth.uid())));

-- issue_client_invitation: body of 20261213110000 + verified trainer + token_version = 2.
create or replace function public.issue_client_invitation(
  p_invited_by uuid,
  p_email extensions.citext,
  p_token_hash text,
  p_token_ciphertext text,
  p_token_iv text
)
returns public.client_invitations
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_invitation public.client_invitations;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.profiles
    where id = p_invited_by and account_role = 'trainer'
  ) then
    raise exception 'inviter must be a trainer' using errcode = '42501';
  end if;
  if not private.is_verified_trainer(p_invited_by) then
    raise exception 'trainer_not_verified' using errcode = '42501';
  end if;
  if p_email is null
     or p_token_hash is null
     or p_token_ciphertext is null
     or p_token_iv is null
     or p_email::text <> lower(p_email::text)
     or p_email::text !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
     or p_token_hash !~ '^[0-9a-f]{64}$'
     or p_token_ciphertext !~ '^[0-9a-f]{96}$'
     or p_token_iv !~ '^[0-9a-f]{24}$' then
    raise exception 'invalid invitation data' using errcode = '22023';
  end if;

  update public.client_invitations
     set status = 'expired'
   where invited_by = p_invited_by
     and email = p_email
     and status = 'pending'
     and expires_at <= now();

  insert into public.client_invitations (
    invited_by, email, token_hash, token_ciphertext, token_iv, expires_at, token_version
  )
  values (
    p_invited_by, p_email, p_token_hash, p_token_ciphertext, p_token_iv,
    now() + interval '7 days', 2
  )
  on conflict (invited_by, email) where status = 'pending'
  do update set token_hash = excluded.token_hash,
                token_ciphertext = excluded.token_ciphertext,
                token_iv = excluded.token_iv,
                token_version = 2,
                verification_sent_at = null,
                last_invited_at = now(),
                invite_count = public.client_invitations.invite_count + 1,
                expires_at = now() + interval '7 days',
                delivery_status = 'pending',
                delivery_error_code = null
  where public.client_invitations.last_invited_at <= now() - interval '24 hours'
  returning * into v_invitation;

  if not found then
    raise exception 'resend_cooldown' using errcode = 'P0001';
  end if;
  return v_invitation;
end;
$$;

-- inspect_client_invitation: body of 20261213100000 + token_version.
create or replace function public.inspect_client_invitation(p_token_hash text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_invitation public.client_invitations;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_token_hash !~ '^[0-9a-f]{64}$' then
    return jsonb_build_object('status', 'invalid');
  end if;

  select * into v_invitation
    from public.client_invitations
   where token_hash = p_token_hash
   for update;
  if not found then
    return jsonb_build_object('status', 'invalid');
  end if;
  if v_invitation.status = 'pending' and v_invitation.expires_at <= now() then
    update public.client_invitations
       set status = 'expired'
     where id = v_invitation.id
     returning * into v_invitation;
  end if;

  return jsonb_build_object(
    'status', v_invitation.status,
    'email', v_invitation.email,
    'expires_at', v_invitation.expires_at,
    'token_version', v_invitation.token_version
  );
end;
$$;

-- accept_client_invitation: body of 20261213100000 + a v2 invitation needs an account whose
-- e-mail is confirmed (the Edge Function checks the same; this is the database's own check).
create or replace function public.accept_client_invitation(
  p_token_hash text,
  p_client_id uuid,
  p_client_email extensions.citext
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_invitation public.client_invitations;
  v_link public.trainer_clients;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;

  select * into v_invitation
    from public.client_invitations
   where token_hash = p_token_hash
   for update;
  if not found then
    return jsonb_build_object('status', 'invalid');
  end if;

  if v_invitation.status = 'accepted' then
    select * into v_link from public.trainer_clients
     where id = v_invitation.trainer_client_id;
    if found and v_link.client_id = p_client_id then
      return jsonb_build_object('status', 'accepted', 'trainer_client_id', v_link.id);
    end if;
    return jsonb_build_object('status', 'invalid');
  end if;
  if v_invitation.status <> 'pending' then
    return jsonb_build_object('status', v_invitation.status);
  end if;
  if v_invitation.expires_at <= now() then
    update public.client_invitations
       set status = 'expired'
     where id = v_invitation.id;
    return jsonb_build_object('status', 'expired');
  end if;
  if lower(v_invitation.email::text) <> lower(p_client_email::text)
     or not exists (
       select 1 from auth.users
        where id = p_client_id
          and lower(email) = lower(v_invitation.email::text)
          and (v_invitation.token_version < 2 or email_confirmed_at is not null)
     )
     or not exists (
       select 1 from public.profiles
        where id = p_client_id and account_role = 'client'
     ) then
    return jsonb_build_object('status', 'invalid');
  end if;

  select * into v_link
    from public.trainer_clients
   where trainer_id = v_invitation.invited_by
     and client_id = p_client_id
     and status in ('pending', 'active')
   for update;

  if found then
    if v_link.status = 'pending' then
      update public.trainer_clients
         set status = 'active',
             started_at = coalesce(started_at, now()),
             ended_at = null
       where id = v_link.id
       returning * into v_link;
    end if;
  else
    insert into public.trainer_clients (
      trainer_id, client_id, status, requested_by, started_at
    )
    values (
      v_invitation.invited_by, p_client_id, 'active',
      v_invitation.invited_by, now()
    )
    returning * into v_link;
  end if;

  update public.client_invitations
     set status = 'accepted',
         accepted_at = now(),
         trainer_client_id = v_link.id
   where id = v_invitation.id;

  return jsonb_build_object('status', 'accepted', 'trainer_client_id', v_link.id);
end;
$$;

-- One confirmation e-mail per 5 minutes per pending, unexpired invitation.
create or replace function public.claim_invitation_verification_email(p_token_hash text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  update public.client_invitations
     set verification_sent_at = now()
   where token_hash = p_token_hash
     and status = 'pending'
     and expires_at > now()
     and (verification_sent_at is null or verification_sent_at <= now() - interval '5 minutes');
  return found;
end;
$$;

revoke all on function public.claim_invitation_verification_email(text) from public, anon, authenticated;
grant execute on function public.claim_invitation_verification_email(text) to service_role;

-- ---------------------------------------------------------------------------
-- In-app link requests: the trainer of a NEW link must be verified, whoever asks (otherwise an
-- unverified trainer could skip send-invite); a trainer accepts a client's request only while
-- verified. Existing links and declining are not affected. Body of 20261211090100 + the check.
-- ---------------------------------------------------------------------------
drop policy trainer_clients_insert on public.trainer_clients;
create policy trainer_clients_insert on public.trainer_clients
  for insert to authenticated
  with check (
    status = 'pending'
    and requested_by = (select auth.uid())
    and (
      trainer_id = (select auth.uid())
      or client_id = (select auth.uid())
      or (club_id is not null and private.is_club_admin(club_id))
    )
    and private.is_verified_trainer(trainer_id)
  );

create or replace function public.respond_trainer_client(p_link_id uuid, p_accept boolean)
returns public.trainer_clients
language plpgsql
security definer
set search_path = ''
as $$
declare
  t public.trainer_clients;
  v_responder uuid;
begin
  select * into t from public.trainer_clients where id = p_link_id for update;
  if not found then
    raise exception 'relationship not found' using errcode = 'P0002';
  end if;
  if t.status <> 'pending' then
    raise exception 'relationship is not pending' using errcode = '22023';
  end if;

  -- The counterparty answers: the client if a trainer/club admin asked,
  -- the trainer if the client asked.
  v_responder := case when t.requested_by = t.client_id then t.trainer_id else t.client_id end;
  if v_responder <> auth.uid() then
    raise exception 'only the invited party can respond' using errcode = '42501';
  end if;
  if p_accept and v_responder = t.trainer_id and not private.is_verified_trainer(t.trainer_id) then
    raise exception 'trainer_not_verified' using errcode = '42501';
  end if;

  update public.trainer_clients
     set status = case when p_accept then 'active' else 'declined' end::public.relationship_status,
         started_at = case when p_accept then now() else started_at end
   where id = p_link_id
   returning * into t;
  return t;
end;
$$;
