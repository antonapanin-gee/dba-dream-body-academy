-- Раунд 3, этап 3 — DBA-M19-2 «Клубный режим»: the club's staff, trainers and clients on Supabase.
--   * invite_club_member(club, role, user, e-mail): owner / admin invite VERIFIED trainers; only the
--     owner invites an admin, by the e-mail of a club account (owner's decision 2); a member who
--     left, was removed or declined can be invited again. request_to_join_club(club) for verified
--     trainers (also again after leaving). Both need a verified club.
--   * A client becomes the club's client only with their consent: the trainer (an active club
--     trainer) proposes — attach_link_to_club(link, club) sets trainer_clients.club_proposed_id —
--     and the client answers respond_club_link(link, accept). detach_link_from_club(link): the
--     trainer, the client or club staff; the link itself stays (the client keeps the trainer).
--   * A trainer who leaves or is removed keeps their clients: the club is cleared from their links
--     and open proposals (owner's decision 1, trigger on club_memberships).
--   * get_club_overview(club) for staff only: members (name, avatar, role, status) and the club's
--     clients (name, avatar, trainer, status) — no e-mail, no phone, nothing else of the profile;
--     open proposals only as a count (the client has not agreed yet).
--   * private.club_admin_sees_client(client) for the next M19 steps (packages, consents).
--   * trainer_clients.club_id / club_proposed_id change only inside these SECURITY DEFINER RPCs
--     (guard trigger); a new link may carry a club only if the club is verified.
--   Solo trainers and clients are untouched (test 260): nothing here reads a link with club_id null.
-- Forward-only, additive.

alter table public.trainer_clients
  add column club_proposed_id uuid references public.clubs (id) on delete set null,
  add column club_proposed_at timestamptz;
comment on column public.trainer_clients.club_proposed_id is
  'DBA-M19-2: the trainer proposes to train this client in the club; set by attach_link_to_club, answered by the client (respond_club_link).';

-- ---------------------------------------------------------------------------
-- Guard: the club of a link changes only through the RPCs below.
-- ---------------------------------------------------------------------------
create or replace function private.guard_trainer_client_club()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.club_proposed_id is not null then
      raise exception 'club_proposed_id is set by attach_link_to_club only' using errcode = '42501';
    end if;
    if new.club_id is not null and not private.is_verified_club(new.club_id) then
      raise exception 'the club is not verified' using errcode = '42501';
    end if;
    return new;
  end if;
  if (new.club_id is distinct from old.club_id or new.club_proposed_id is distinct from old.club_proposed_id)
     and coalesce(current_setting('dba.club_link_rpc', true), '') <> 'on'
     and current_user in ('authenticated', 'anon') then
    raise exception 'the club of a link changes only through the club RPCs' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger trainer_clients_club_guard
  before insert or update of club_id, club_proposed_id on public.trainer_clients
  for each row execute function private.guard_trainer_client_club();

-- ---------------------------------------------------------------------------
-- Helper: the caller is staff of a club the client trains in (after the client agreed).
-- ---------------------------------------------------------------------------
create or replace function private.club_admin_sees_client(p_client_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.trainer_clients tc
     where tc.client_id = p_client_id
       and tc.club_id is not null
       and tc.status in ('pending', 'active')
       and private.is_club_staff(tc.club_id));
$$;
revoke all on function private.club_admin_sees_client(uuid) from public, anon;
grant execute on function private.club_admin_sees_client(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Memberships
-- ---------------------------------------------------------------------------
create or replace function public.invite_club_member(p_club_id uuid, p_role text, p_user_id uuid default null, p_email text default null)
returns public.club_memberships
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_target uuid := p_user_id;
  m public.club_memberships;
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if p_role not in ('trainer', 'admin') then
    raise exception 'only trainers and admins are invited (clients join through their trainer)' using errcode = '22023';
  end if;
  if not exists (select 1 from public.clubs where id = p_club_id) then
    raise exception 'no such club' using errcode = '22023';
  end if;
  if p_role = 'admin' and not private.is_club_owner(p_club_id) then
    raise exception 'only the club owner invites admins' using errcode = '42501';
  end if;
  if p_role = 'trainer' and not private.is_club_staff(p_club_id) then
    raise exception 'only club staff invite trainers' using errcode = '42501';
  end if;
  if not private.is_verified_club(p_club_id) then
    raise exception 'the club is not verified yet' using errcode = '22023';
  end if;

  if p_role = 'admin' then
    select u.id into v_target
      from auth.users u join public.profiles p on p.id = u.id
     where lower(u.email) = lower(btrim(coalesce(p_email, ''))) and p.account_role = 'club';
    if v_target is null then
      raise exception 'no club account with this e-mail' using errcode = '22023';
    end if;
  elsif v_target is null or not private.is_verified_trainer(v_target) then
    raise exception 'only a verified trainer can be invited' using errcode = '22023';
  end if;
  if v_target = v_uid then
    raise exception 'you are already in the club' using errcode = '22023';
  end if;

  select * into m from public.club_memberships where club_id = p_club_id and user_id = v_target for update;
  if found then
    if m.status in ('active', 'invited', 'requested') then
      raise exception 'already a member, invited or asking to join' using errcode = '23505';
    end if;
    update public.club_memberships
       set role = p_role::public.club_member_role, status = 'invited', invited_by = v_uid,
           joined_at = null, ended_at = null
     where id = m.id
     returning * into m;
  else
    insert into public.club_memberships (club_id, user_id, role, status, invited_by)
    values (p_club_id, v_target, p_role::public.club_member_role, 'invited', v_uid)
    returning * into m;
  end if;
  return m;
end;
$$;

create or replace function public.request_to_join_club(p_club_id uuid)
returns public.club_memberships
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  m public.club_memberships;
begin
  if v_uid is null or not private.is_verified_trainer(v_uid) then
    raise exception 'only a verified trainer can ask to join a club' using errcode = '42501';
  end if;
  if not private.is_verified_club(p_club_id) then
    raise exception 'the club is not verified' using errcode = '22023';
  end if;
  select * into m from public.club_memberships where club_id = p_club_id and user_id = v_uid for update;
  if found then
    if m.status in ('active', 'invited', 'requested') then
      raise exception 'already a member, invited or asking to join' using errcode = '23505';
    end if;
    update public.club_memberships
       set role = 'trainer', status = 'requested', invited_by = null, joined_at = null, ended_at = null
     where id = m.id
     returning * into m;
  else
    insert into public.club_memberships (club_id, user_id, role, status)
    values (p_club_id, v_uid, 'trainer', 'requested')
    returning * into m;
  end if;
  return m;
end;
$$;

-- A trainer who leaves or is removed keeps the clients; the club is cleared from the links.
create or replace function private.clear_club_links_of_leaving_trainer()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.role = 'trainer' and old.status = 'active' and new.status <> 'active' then
    perform set_config('dba.club_link_rpc', 'on', true);
    update public.trainer_clients
       set club_id = case when club_id = new.club_id then null else club_id end,
           club_proposed_id = case when club_proposed_id = new.club_id then null else club_proposed_id end,
           club_proposed_at = case when club_proposed_id = new.club_id then null else club_proposed_at end
     where trainer_id = new.user_id
       and (club_id = new.club_id or club_proposed_id = new.club_id);
    perform set_config('dba.club_link_rpc', '', true);
  end if;
  return new;
end;
$$;

create trigger club_memberships_trainer_leaves
  after update of status on public.club_memberships
  for each row execute function private.clear_club_links_of_leaving_trainer();

-- ---------------------------------------------------------------------------
-- Club clients: propose (trainer) -> agree (client); detach (trainer, client, staff)
-- ---------------------------------------------------------------------------
create or replace function public.attach_link_to_club(p_link_id uuid, p_club_id uuid)
returns public.trainer_clients
language plpgsql
security definer
set search_path = ''
as $$
declare
  t public.trainer_clients;
begin
  select * into t from public.trainer_clients where id = p_link_id for update;
  if not found or t.trainer_id is distinct from auth.uid() then
    raise exception 'only the trainer of this client can propose the club' using errcode = '42501';
  end if;
  if not private.is_club_trainer(p_club_id, t.trainer_id) then
    raise exception 'you are not an active trainer of this club' using errcode = '42501';
  end if;
  if not private.is_verified_club(p_club_id) then
    raise exception 'the club is not verified' using errcode = '22023';
  end if;
  if t.status <> 'active' then
    raise exception 'the link is not active' using errcode = '22023';
  end if;
  if t.club_id is not null then
    raise exception 'the client already trains in a club' using errcode = '22023';
  end if;
  perform set_config('dba.club_link_rpc', 'on', true);
  update public.trainer_clients
     set club_proposed_id = p_club_id, club_proposed_at = now()
   where id = p_link_id
   returning * into t;
  perform set_config('dba.club_link_rpc', '', true);
  return t;
end;
$$;

create or replace function public.respond_club_link(p_link_id uuid, p_accept boolean)
returns public.trainer_clients
language plpgsql
security definer
set search_path = ''
as $$
declare
  t public.trainer_clients;
  v_club uuid;
begin
  select * into t from public.trainer_clients where id = p_link_id for update;
  if not found or t.client_id is distinct from auth.uid() then
    raise exception 'only the client answers' using errcode = '42501';
  end if;
  if t.club_proposed_id is null then
    raise exception 'there is no club proposal' using errcode = '22023';
  end if;
  v_club := t.club_proposed_id;
  if p_accept and not (t.status = 'active' and private.is_verified_club(v_club) and private.is_club_trainer(v_club, t.trainer_id)) then
    raise exception 'the proposal is no longer valid' using errcode = '22023';
  end if;
  perform set_config('dba.club_link_rpc', 'on', true);
  update public.trainer_clients
     set club_id = case when p_accept then v_club else club_id end,
         club_proposed_id = null, club_proposed_at = null
   where id = p_link_id
   returning * into t;
  perform set_config('dba.club_link_rpc', '', true);
  return t;
end;
$$;

create or replace function public.detach_link_from_club(p_link_id uuid)
returns public.trainer_clients
language plpgsql
security definer
set search_path = ''
as $$
declare
  t public.trainer_clients;
begin
  select * into t from public.trainer_clients where id = p_link_id for update;
  if not found or not (t.trainer_id = auth.uid() or t.client_id = auth.uid()
                       or (t.club_id is not null and private.is_club_staff(t.club_id))) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  perform set_config('dba.club_link_rpc', 'on', true);
  update public.trainer_clients
     set club_id = null, club_proposed_id = null, club_proposed_at = null
   where id = p_link_id
   returning * into t;
  perform set_config('dba.club_link_rpc', '', true);
  return t;
end;
$$;

-- ---------------------------------------------------------------------------
-- The club screen for staff
-- ---------------------------------------------------------------------------
create or replace function public.get_club_overview(p_club_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_role text;
begin
  select m.role::text into v_role
    from public.club_memberships m
   where m.club_id = p_club_id and m.user_id = auth.uid() and m.status = 'active' and m.role in ('owner', 'admin');
  if v_role is null then
    raise exception 'club staff only' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'club', (select jsonb_build_object('id', c.id, 'name', c.name, 'city', c.city, 'district', c.district,
                                       'verified_at', c.verified_at, 'is_active', c.is_active)
               from public.clubs c where c.id = p_club_id),
    'my_role', v_role,
    'members', coalesce((
      select jsonb_agg(jsonb_build_object(
               'membership_id', m.id, 'user_id', m.user_id, 'full_name', p.full_name, 'avatar_url', p.avatar_url,
               'role', m.role, 'status', m.status, 'created_at', m.created_at, 'joined_at', m.joined_at, 'ended_at', m.ended_at)
             order by m.role, m.status, p.full_name)
        from public.club_memberships m join public.profiles p on p.id = m.user_id
       where m.club_id = p_club_id), '[]'::jsonb),
    'clients', coalesce((
      select jsonb_agg(jsonb_build_object(
               'link_id', tc.id, 'client_id', tc.client_id, 'client_name', pc.full_name, 'client_avatar', pc.avatar_url,
               'trainer_id', tc.trainer_id, 'trainer_name', pt.full_name, 'status', tc.status, 'started_at', tc.started_at)
             order by pt.full_name, pc.full_name)
        from public.trainer_clients tc
        join public.profiles pc on pc.id = tc.client_id
        join public.profiles pt on pt.id = tc.trainer_id
       where tc.club_id = p_club_id and tc.status in ('pending', 'active')), '[]'::jsonb),
    'pending_proposals', (select count(*) from public.trainer_clients tc
                           where tc.club_proposed_id = p_club_id and tc.status = 'active')
  );
end;
$$;

revoke all on function public.invite_club_member(uuid, text, uuid, text) from public, anon;
revoke all on function public.request_to_join_club(uuid) from public, anon;
revoke all on function public.attach_link_to_club(uuid, uuid) from public, anon;
revoke all on function public.respond_club_link(uuid, boolean) from public, anon;
revoke all on function public.detach_link_from_club(uuid) from public, anon;
revoke all on function public.get_club_overview(uuid) from public, anon;
grant execute on function public.invite_club_member(uuid, text, uuid, text) to authenticated;
grant execute on function public.request_to_join_club(uuid) to authenticated;
grant execute on function public.attach_link_to_club(uuid, uuid) to authenticated;
grant execute on function public.respond_club_link(uuid, boolean) to authenticated;
grant execute on function public.detach_link_from_club(uuid) to authenticated;
grant execute on function public.get_club_overview(uuid) to authenticated;
revoke all on function private.guard_trainer_client_club() from public, anon, authenticated;
revoke all on function private.clear_club_links_of_leaving_trainer() from public, anon, authenticated;
