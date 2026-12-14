-- Stage 2: keep invitation links recoverable by the server, without exposing
-- their tokens to trainers or sending another email when a link is copied.
alter table public.client_invitations
  add column token_ciphertext text,
  add column token_iv text,
  add column link_available boolean generated always as (
    token_ciphertext is not null and token_iv is not null
  ) stored,
  add constraint client_invitations_token_ciphertext_chk check (
    token_ciphertext is null or token_ciphertext ~ '^[0-9a-f]{96}$'
  ),
  add constraint client_invitations_token_iv_chk check (
    token_iv is null or token_iv ~ '^[0-9a-f]{24}$'
  ),
  add constraint client_invitations_token_material_chk check (
    (token_ciphertext is null and token_iv is null)
    or (token_ciphertext is not null and token_iv is not null)
  );

grant select (link_available) on public.client_invitations to authenticated;

create or replace function private.clear_client_invitation_token()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status <> 'pending' then
    new.token_ciphertext := null;
    new.token_iv := null;
  end if;
  return new;
end;
$$;

create trigger client_invitations_clear_token
  before update on public.client_invitations
  for each row execute function private.clear_client_invitation_token();

drop function public.issue_client_invitation(uuid, extensions.citext, text);

create function public.issue_client_invitation(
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
    invited_by, email, token_hash, token_ciphertext, token_iv, expires_at
  )
  values (
    p_invited_by, p_email, p_token_hash, p_token_ciphertext, p_token_iv,
    now() + interval '7 days'
  )
  on conflict (invited_by, email) where status = 'pending'
  do update set token_hash = excluded.token_hash,
                token_ciphertext = excluded.token_ciphertext,
                token_iv = excluded.token_iv,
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

revoke all on function public.issue_client_invitation(
  uuid, extensions.citext, text, text, text
) from public, anon, authenticated;
grant execute on function public.issue_client_invitation(
  uuid, extensions.citext, text, text, text
) to service_role;
