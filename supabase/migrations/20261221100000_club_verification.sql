-- Раунд 3, этап 3 — DBA-M19-1 «Клубный режим»: a club is verified by a platform admin.
--   * clubs.verified_at / verified_by — set ONLY through set_club_verified() by a platform admin
--     (private.platform_admins, stage 1); authenticated users have no grant on these columns.
--   * Until verified, a club is not in the club directory (its members and creator still see it),
--     cannot invite trainers / clients / admins, nobody can ask to join it, and it cannot request
--     client links on its behalf. Withdrawing the verification hides the club again; the rows its
--     members already have stay as they are.
--   * Helpers for the next M19 migrations: private.is_verified_club(club),
--     private.is_club_staff(club) (active owner / admin), private.is_club_trainer(club, trainer)
--     (active trainer membership and a verified trainer account).
--   * Clubs that exist when this runs stay unverified (none in production; the 010 fixture is
--     verified in the test). Solo trainers and clients are not affected (test 260).
-- Forward-only, additive.

alter table public.clubs
  add column verified_at timestamptz,
  add column verified_by uuid references public.profiles (id) on delete set null;
comment on column public.clubs.verified_at is
  'DBA-M19-1: set by a platform admin (set_club_verified); null = the club is not listed and cannot invite.';

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create or replace function private.is_verified_club(p_club_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.clubs c where c.id = p_club_id and c.is_active and c.verified_at is not null);
$$;

-- The caller is an ACTIVE owner or admin of the club (verified or not: staff manage their club).
create or replace function private.is_club_staff(p_club_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select private.is_club_admin(p_club_id);
$$;

-- p_trainer_id is an ACTIVE trainer of the club and a verified trainer account.
create or replace function private.is_club_trainer(p_club_id uuid, p_trainer_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.club_memberships m
     where m.club_id = p_club_id and m.user_id = p_trainer_id and m.status = 'active' and m.role = 'trainer')
    and private.is_verified_trainer(p_trainer_id);
$$;

revoke all on function private.is_verified_club(uuid) from public, anon;
revoke all on function private.is_club_staff(uuid) from public, anon;
revoke all on function private.is_club_trainer(uuid, uuid) from public, anon;
grant execute on function private.is_verified_club(uuid) to authenticated, service_role;
grant execute on function private.is_club_staff(uuid) to authenticated, service_role;
grant execute on function private.is_club_trainer(uuid, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Platform admin RPCs (the same #/admin screen as trainers)
-- ---------------------------------------------------------------------------
create or replace function public.list_club_verifications()
returns table (club_id uuid, name text, city text, owner_id uuid, owner_name text, owner_email text,
               created_at timestamptz, verified_at timestamptz, is_active boolean)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not private.is_platform_admin() then
    raise exception 'platform admin only' using errcode = '42501';
  end if;
  return query
    select c.id, c.name, c.city, c.created_by, p.full_name, u.email::text, c.created_at, c.verified_at, c.is_active
      from public.clubs c
      left join public.profiles p on p.id = c.created_by
      left join auth.users u on u.id = c.created_by
     order by (c.verified_at is not null), c.created_at desc;
end;
$$;

create or replace function public.set_club_verified(p_club_id uuid, p_verified boolean)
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
  update public.clubs
     set verified_at = case when p_verified then coalesce(verified_at, now()) end,
         verified_by = case when p_verified then auth.uid() end
   where id = p_club_id
  returning verified_at into v_at;
  if not found then
    raise exception 'no such club' using errcode = '22023';
  end if;
  return v_at;
end;
$$;

revoke all on function public.list_club_verifications() from public, anon;
revoke all on function public.set_club_verified(uuid, boolean) from public, anon;
grant execute on function public.list_club_verifications() to authenticated;
grant execute on function public.set_club_verified(uuid, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- The directory lists verified clubs only (members, the creator and platform admins see the rest).
-- Body of 20261211090100 + the verification.
-- ---------------------------------------------------------------------------
drop policy clubs_select on public.clubs;
create policy clubs_select on public.clubs
  for select to authenticated
  using (
    (is_active and verified_at is not null)
    or private.is_club_member(id)
    or created_by = (select auth.uid())
    or private.is_platform_admin()
  );

-- Invitations and join requests need a verified club. Body of 20261211090100 + the check.
drop policy club_memberships_insert on public.club_memberships;
create policy club_memberships_insert on public.club_memberships
  for insert to authenticated
  with check (
    private.is_verified_club(club_id)
    and (
      (
        status = 'invited'
        and invited_by = (select auth.uid())
        and user_id <> (select auth.uid())
        and (
          (role in ('trainer', 'client') and private.is_club_admin(club_id))
          or (role = 'admin' and private.is_club_owner(club_id))
        )
      )
      or (
        status = 'requested'
        and user_id = (select auth.uid())
        and invited_by is null
        and role in ('trainer', 'client')
      )
    )
  );

-- A link request made by club staff on the club's behalf needs a verified club.
-- Body of 20261220090000 + the check.
drop policy trainer_clients_insert on public.trainer_clients;
create policy trainer_clients_insert on public.trainer_clients
  for insert to authenticated
  with check (
    status = 'pending'
    and requested_by = (select auth.uid())
    and (
      trainer_id = (select auth.uid())
      or client_id = (select auth.uid())
      or (club_id is not null and private.is_club_admin(club_id) and private.is_verified_club(club_id))
    )
    and private.is_verified_trainer(trainer_id)
  );
