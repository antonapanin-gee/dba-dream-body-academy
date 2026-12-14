-- DBA-M04 client invitations. The raw invitation token is never stored.

create extension if not exists citext with schema extensions;

create table public.client_invitations (
  id                 uuid primary key default gen_random_uuid(),
  invited_by         uuid not null references public.profiles (id) on delete cascade,
  email              extensions.citext not null,
  trainer_client_id  uuid references public.trainer_clients (id) on delete set null,
  token_hash         text not null unique,
  status             text not null default 'pending'
                     check (status in ('pending', 'accepted', 'expired', 'revoked')),
  delivery_status    text not null default 'pending'
                     check (delivery_status in ('pending', 'sent', 'failed')),
  delivery_error_code text,
  invited_at         timestamptz not null default now(),
  last_invited_at    timestamptz not null default now(),
  invite_count       integer not null default 1 check (invite_count > 0),
  expires_at         timestamptz not null,
  accepted_at        timestamptz,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  constraint client_invitations_email_chk check (
    email::text = lower(email::text)
    and email::text ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
  ),
  constraint client_invitations_token_hash_chk check (token_hash ~ '^[0-9a-f]{64}$'),
  constraint client_invitations_expiry_chk check (expires_at > invited_at),
  constraint client_invitations_accepted_chk check (
    (status = 'accepted' and accepted_at is not null)
    or (status <> 'accepted' and accepted_at is null)
  ),
  constraint client_invitations_delivery_chk check (
    (delivery_status = 'failed' and delivery_error_code is not null)
    or (delivery_status in ('pending', 'sent') and delivery_error_code is null)
  ),
  constraint client_invitations_delivery_code_chk check (
    delivery_error_code is null or delivery_error_code ~ '^[a-zA-Z0-9_-]{1,48}$'
  )
);

create unique index client_invitations_pending_pair_uidx
  on public.client_invitations (invited_by, email)
  where status = 'pending';
create index client_invitations_trainer_email_idx
  on public.client_invitations (invited_by, email);
create index client_invitations_status_expiry_idx
  on public.client_invitations (status, expires_at)
  where status = 'pending';

create trigger client_invitations_updated_at
  before update on public.client_invitations
  for each row execute function private.set_updated_at();

alter table public.client_invitations enable row level security;
revoke all on public.client_invitations from anon, authenticated;
grant select (
  id, invited_by, email, trainer_client_id, status, invited_at,
  delivery_status, delivery_error_code, last_invited_at, invite_count,
  expires_at, accepted_at, created_at, updated_at
) on public.client_invitations to authenticated;
grant insert (invited_by, email, token_hash, expires_at)
  on public.client_invitations to authenticated;
grant update (email, token_hash, expires_at)
  on public.client_invitations to authenticated;
grant all on public.client_invitations to service_role;

create policy client_invitations_select_inviter
  on public.client_invitations
  for select to authenticated
  using (
    invited_by = (select auth.uid())
    and private.current_account_role() = 'trainer'
  );

create policy client_invitations_insert_inviter
  on public.client_invitations
  for insert to authenticated
  with check (
    invited_by = (select auth.uid())
    and private.current_account_role() = 'trainer'
  );

create policy client_invitations_update_inviter
  on public.client_invitations
  for update to authenticated
  using (
    invited_by = (select auth.uid())
    and private.current_account_role() = 'trainer'
  )
  with check (
    invited_by = (select auth.uid())
    and private.current_account_role() = 'trainer'
  );

-- The Edge Functions handle normal issuance and acceptance. These service-role
-- RPCs maintain invitation state and never return the stored token hash to users.
create or replace function public.issue_client_invitation(
  p_invited_by uuid,
  p_email extensions.citext,
  p_token_hash text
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
  if p_email::text <> lower(p_email::text)
     or p_email::text !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
     or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid invitation data' using errcode = '22023';
  end if;

  update public.client_invitations
     set status = 'expired'
   where invited_by = p_invited_by
     and email = p_email
     and status = 'pending'
     and expires_at <= now();

  insert into public.client_invitations (invited_by, email, token_hash, expires_at)
  values (p_invited_by, p_email, p_token_hash, now() + interval '7 days')
  on conflict (invited_by, email) where status = 'pending'
  do update set token_hash = excluded.token_hash,
                last_invited_at = now(),
                invite_count = public.client_invitations.invite_count + 1,
                expires_at = now() + interval '7 days',
                delivery_status = 'pending',
                delivery_error_code = null
  returning * into v_invitation;

  return v_invitation;
end;
$$;

create or replace function public.record_client_invitation_delivery(
  p_invitation_id uuid,
  p_status text,
  p_error_code text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  if p_status not in ('sent', 'failed')
     or (p_status = 'failed' and (p_error_code is null or p_error_code !~ '^[a-zA-Z0-9_-]{1,48}$'))
     or (p_status = 'sent' and p_error_code is not null) then
    raise exception 'invalid delivery status' using errcode = '22023';
  end if;

  update public.client_invitations
     set delivery_status = p_status,
         delivery_error_code = p_error_code
   where id = p_invitation_id;
  if not found then
    raise exception 'invitation not found' using errcode = 'P0002';
  end if;
end;
$$;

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
    'expires_at', v_invitation.expires_at
  );
end;
$$;

create or replace function public.find_auth_user_for_invitation(p_email extensions.citext)
returns table (user_id uuid, email_confirmed_at timestamptz, account_role public.account_role)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;

  return query
    select u.id, u.email_confirmed_at, p.account_role
      from auth.users u
      join public.profiles p on p.id = u.id
     where lower(u.email) = lower(p_email::text)
     limit 1;
end;
$$;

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

revoke all on function public.issue_client_invitation(uuid, extensions.citext, text) from public, anon, authenticated;
revoke all on function public.record_client_invitation_delivery(uuid, text, text) from public, anon, authenticated;
revoke all on function public.inspect_client_invitation(text) from public, anon, authenticated;
revoke all on function public.find_auth_user_for_invitation(extensions.citext) from public, anon, authenticated;
revoke all on function public.accept_client_invitation(text, uuid, extensions.citext) from public, anon, authenticated;
grant execute on function public.issue_client_invitation(uuid, extensions.citext, text) to service_role;
grant execute on function public.record_client_invitation_delivery(uuid, text, text) to service_role;
grant execute on function public.inspect_client_invitation(text) to service_role;
grant execute on function public.find_auth_user_for_invitation(extensions.citext) to service_role;
grant execute on function public.accept_client_invitation(text, uuid, extensions.citext) to service_role;
