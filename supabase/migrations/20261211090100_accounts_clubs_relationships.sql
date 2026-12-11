-- DBA-M01 auth/accounts, DBA-M02 profiles/onboarding, DBA-M03 clubs/memberships,
-- DBA-M04 trainer-client relationships.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table public.profiles (
  id                      uuid primary key references auth.users (id) on delete cascade,
  account_role            public.account_role not null default 'client',
  full_name               text not null default '' check (char_length(full_name) <= 120),
  avatar_url              text check (char_length(avatar_url) <= 1024),
  bio                     text check (char_length(bio) <= 2000),
  phone                   text check (char_length(phone) <= 32),
  locale                  text not null default 'ru' check (locale ~ '^[a-z]{2}(-[A-Z]{2})?$'),
  timezone                text not null default 'UTC' check (char_length(timezone) between 1 and 64),
  onboarding_completed_at timestamptz,
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now()
);
comment on table public.profiles is 'One row per auth.users row; created by trigger on signup (DBA-M01/M02).';
create index profiles_account_role_idx on public.profiles (account_role);

create table public.client_intakes (
  client_id         uuid primary key references public.profiles (id) on delete cascade,
  birth_date        date check (birth_date > date '1900-01-01'),
  sex               text check (sex in ('male', 'female', 'other')),
  height_cm         numeric(5,1) check (height_cm between 50 and 260),
  weight_kg         numeric(5,1) check (weight_kg between 20 and 400),
  target_weight_kg  numeric(5,1) check (target_weight_kg between 20 and 400),
  goal              text check (char_length(goal) <= 500),
  activity_level    text check (activity_level in ('sedentary', 'light', 'moderate', 'high', 'very_high')),
  dietary_notes     text check (char_length(dietary_notes) <= 2000),
  injuries          text check (char_length(injuries) <= 2000),
  experience        text check (char_length(experience) <= 1000),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
comment on table public.client_intakes is 'Client onboarding questionnaire (DBA-M02). Visible to the client and their active trainers.';

create table public.clubs (
  id            uuid primary key default gen_random_uuid(),
  name          text not null check (char_length(btrim(name)) between 2 and 120),
  slug          text unique check (slug ~ '^[a-z0-9][a-z0-9-]{2,63}$'),
  description   text check (char_length(description) <= 4000),
  country       text check (char_length(country) <= 80),
  region        text check (char_length(region) <= 80),
  city          text check (char_length(city) <= 80),
  district      text check (char_length(district) <= 80),
  address       text check (char_length(address) <= 300),
  contact_email text check (contact_email ~* '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
  contact_phone text check (char_length(contact_phone) <= 32),
  is_active     boolean not null default true,
  created_by    uuid not null default auth.uid() references public.profiles (id) on delete restrict,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index clubs_location_idx on public.clubs (country, city);
create index clubs_created_by_idx on public.clubs (created_by);

create table public.club_memberships (
  id          uuid primary key default gen_random_uuid(),
  club_id     uuid not null references public.clubs (id) on delete cascade,
  user_id     uuid not null references public.profiles (id) on delete cascade,
  role        public.club_member_role not null,
  status      public.membership_status not null default 'invited',
  invited_by  uuid references public.profiles (id) on delete set null,
  joined_at   timestamptz,
  ended_at    timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint club_memberships_unique unique (club_id, user_id),
  constraint club_memberships_joined_chk check (status <> 'active' or joined_at is not null)
);
create index club_memberships_user_idx on public.club_memberships (user_id, status);
create index club_memberships_club_idx on public.club_memberships (club_id, role, status);

create table public.trainer_clients (
  id            uuid primary key default gen_random_uuid(),
  trainer_id    uuid not null references public.profiles (id) on delete cascade,
  client_id     uuid not null references public.profiles (id) on delete cascade,
  club_id       uuid references public.clubs (id) on delete set null,
  status        public.relationship_status not null default 'pending',
  requested_by  uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  started_at    timestamptz,
  ended_at      timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint trainer_clients_distinct_chk check (trainer_id <> client_id),
  constraint trainer_clients_started_chk check (status <> 'active' or started_at is not null),
  constraint trainer_clients_ended_chk check (ended_at is null or started_at is null or ended_at >= started_at)
);
create unique index trainer_clients_open_pair_uidx
  on public.trainer_clients (trainer_id, client_id)
  where status in ('pending', 'active');
create index trainer_clients_client_idx on public.trainer_clients (client_id, status);
create index trainer_clients_trainer_idx on public.trainer_clients (trainer_id, status);
create index trainer_clients_club_idx on public.trainer_clients (club_id) where club_id is not null;

create trigger profiles_updated_at before update on public.profiles
  for each row execute function private.set_updated_at();
create trigger client_intakes_updated_at before update on public.client_intakes
  for each row execute function private.set_updated_at();
create trigger clubs_updated_at before update on public.clubs
  for each row execute function private.set_updated_at();
create trigger club_memberships_updated_at before update on public.club_memberships
  for each row execute function private.set_updated_at();
create trigger trainer_clients_updated_at before update on public.trainer_clients
  for each row execute function private.set_updated_at();

-- ---------------------------------------------------------------------------
-- RLS helper functions (SECURITY DEFINER to avoid recursive RLS evaluation;
-- they only ever answer questions about auth.uid()).
-- ---------------------------------------------------------------------------
create or replace function private.current_account_role()
returns public.account_role
language sql stable security definer set search_path = ''
as $$
  select p.account_role from public.profiles p where p.id = auth.uid();
$$;

create or replace function private.is_club_admin(p_club_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.club_memberships m
    where m.club_id = p_club_id and m.user_id = auth.uid()
      and m.status = 'active' and m.role in ('owner', 'admin'));
$$;

create or replace function private.is_club_owner(p_club_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.club_memberships m
    where m.club_id = p_club_id and m.user_id = auth.uid()
      and m.status = 'active' and m.role = 'owner');
$$;

create or replace function private.is_club_member(p_club_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.club_memberships m
    where m.club_id = p_club_id and m.user_id = auth.uid() and m.status = 'active');
$$;

-- Caller is an ACTIVE trainer of p_client_id.
create or replace function private.is_trainer_of(p_client_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.trainer_clients tc
    where tc.trainer_id = auth.uid() and tc.client_id = p_client_id and tc.status = 'active');
$$;

-- Caller is an ACTIVE client of p_trainer_id.
create or replace function private.is_client_of(p_trainer_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.trainer_clients tc
    where tc.client_id = auth.uid() and tc.trainer_id = p_trainer_id and tc.status = 'active');
$$;

-- Caller may message p_other: an active trainer-client relationship in either
-- direction, or a club admin/owner <-> active member of the same club.
create or replace function private.can_message(p_other uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select p_other is not null and p_other <> auth.uid() and (
    exists (
      select 1 from public.trainer_clients tc
      where tc.status = 'active'
        and ((tc.trainer_id = auth.uid() and tc.client_id = p_other)
          or (tc.client_id = auth.uid() and tc.trainer_id = p_other)))
    or exists (
      select 1
      from public.club_memberships me
      join public.club_memberships them on them.club_id = me.club_id
      where me.user_id = auth.uid() and them.user_id = p_other
        and me.status = 'active' and them.status = 'active'
        and (me.role in ('owner', 'admin') or them.role in ('owner', 'admin'))));
$$;

-- Profile visibility: self, any trainer (public directory), anyone with an
-- open (pending/active) trainer-client link, club admins of a club the target
-- belongs to (any status), admins of clubs the caller belongs to, and active
-- colleagues per can_message().
create or replace function private.can_view_profile(p_target uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select p_target = auth.uid()
    or exists (select 1 from public.profiles p where p.id = p_target and p.account_role = 'trainer')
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

grant execute on all functions in schema private to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Auth trigger: provision a profile for every new auth user.
-- The account role is taken from sign-up metadata ("account_role"); it is a
-- self-declared role, NOT a privilege. Club powers come from club_memberships.
-- ---------------------------------------------------------------------------
create or replace function private.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role public.account_role := 'client';
  v_meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
begin
  if v_meta ->> 'account_role' in ('trainer', 'client', 'club') then
    v_role := (v_meta ->> 'account_role')::public.account_role;
  end if;

  insert into public.profiles (id, account_role, full_name, locale)
  values (
    new.id,
    v_role,
    left(coalesce(nullif(btrim(v_meta ->> 'full_name'), ''), nullif(btrim(v_meta ->> 'name'), ''), ''), 120),
    case when v_meta ->> 'locale' ~ '^[a-z]{2}(-[A-Z]{2})?$' then v_meta ->> 'locale' else 'ru' end
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function private.handle_new_user();

-- Account role can only be changed by the user before onboarding is complete.
create or replace function private.guard_profile_update()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if private.is_end_user() then
    if new.account_role is distinct from old.account_role and old.onboarding_completed_at is not null then
      raise exception 'account_role cannot be changed after onboarding' using errcode = '42501';
    end if;
    if old.onboarding_completed_at is not null and new.onboarding_completed_at is null then
      raise exception 'onboarding_completed_at cannot be cleared' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

create trigger profiles_guard_update before update on public.profiles
  for each row execute function private.guard_profile_update();

-- ---------------------------------------------------------------------------
-- Integrity triggers for clubs, memberships and trainer-client links
-- ---------------------------------------------------------------------------
create or replace function private.handle_new_club()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.club_memberships (club_id, user_id, role, status, invited_by, joined_at)
  values (new.id, new.created_by, 'owner', 'active', new.created_by, now());
  return new;
end;
$$;

create trigger clubs_add_owner after insert on public.clubs
  for each row execute function private.handle_new_club();

create or replace function private.validate_club_membership()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role public.account_role;
begin
  select account_role into v_role from public.profiles where id = new.user_id;
  if v_role is null then
    raise exception 'profile % not found', new.user_id;
  end if;
  if new.role in ('owner', 'admin') and v_role <> 'club' then
    raise exception 'club owner/admin must have account_role club' using errcode = '23514';
  elsif new.role = 'trainer' and v_role <> 'trainer' then
    raise exception 'trainer membership requires account_role trainer' using errcode = '23514';
  elsif new.role = 'client' and v_role <> 'client' then
    raise exception 'client membership requires account_role client' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger club_memberships_validate before insert or update of role, user_id on public.club_memberships
  for each row execute function private.validate_club_membership();

create or replace function private.validate_trainer_client()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.profiles where id = new.trainer_id and account_role = 'trainer') then
    raise exception 'trainer_id must reference a trainer profile' using errcode = '23514';
  end if;
  if not exists (select 1 from public.profiles where id = new.client_id and account_role = 'client') then
    raise exception 'client_id must reference a client profile' using errcode = '23514';
  end if;
  if new.club_id is not null and not exists (
    select 1 from public.club_memberships
    where club_id = new.club_id and user_id = new.trainer_id and role = 'trainer' and status = 'active'
  ) then
    raise exception 'trainer is not an active member of the club' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger trainer_clients_validate before insert or update of trainer_id, client_id, club_id on public.trainer_clients
  for each row execute function private.validate_trainer_client();

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.client_intakes enable row level security;
alter table public.clubs enable row level security;
alter table public.club_memberships enable row level security;
alter table public.trainer_clients enable row level security;

-- Least privilege: nothing for anon; explicit grants for authenticated.
revoke all on public.profiles, public.client_intakes, public.clubs,
  public.club_memberships, public.trainer_clients from anon, authenticated;

grant select on public.profiles to authenticated;
grant update (account_role, full_name, avatar_url, bio, phone, locale, timezone, onboarding_completed_at)
  on public.profiles to authenticated;

grant select, insert, update, delete on public.client_intakes to authenticated;

grant select, delete on public.clubs to authenticated;
grant insert (id, name, slug, description, country, region, city, district, address, contact_email, contact_phone)
  on public.clubs to authenticated;
grant update (name, slug, description, country, region, city, district, address, contact_email, contact_phone, is_active)
  on public.clubs to authenticated;

grant select on public.club_memberships to authenticated;
grant insert (id, club_id, user_id, role, status, invited_by) on public.club_memberships to authenticated;

grant select on public.trainer_clients to authenticated;
grant insert (id, trainer_id, client_id, club_id, status, requested_by) on public.trainer_clients to authenticated;

-- profiles
create policy profiles_select on public.profiles
  for select to authenticated
  using (private.can_view_profile(id));

create policy profiles_update_own on public.profiles
  for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

-- client_intakes
create policy client_intakes_select on public.client_intakes
  for select to authenticated
  using (client_id = (select auth.uid()) or private.is_trainer_of(client_id));

create policy client_intakes_insert_own on public.client_intakes
  for insert to authenticated
  with check (client_id = (select auth.uid()) and private.current_account_role() = 'client');

create policy client_intakes_update_own on public.client_intakes
  for update to authenticated
  using (client_id = (select auth.uid()))
  with check (client_id = (select auth.uid()));

create policy client_intakes_delete_own on public.client_intakes
  for delete to authenticated
  using (client_id = (select auth.uid()));

-- clubs (active clubs form a directory visible to every signed-in user)
create policy clubs_select on public.clubs
  for select to authenticated
  using (is_active or private.is_club_member(id) or created_by = (select auth.uid()));

create policy clubs_insert on public.clubs
  for insert to authenticated
  with check (created_by = (select auth.uid()) and private.current_account_role() = 'club');

create policy clubs_update_admin on public.clubs
  for update to authenticated
  using (private.is_club_admin(id))
  with check (private.is_club_admin(id));

create policy clubs_delete_owner on public.clubs
  for delete to authenticated
  using (private.is_club_owner(id));

-- club_memberships
create policy club_memberships_select on public.club_memberships
  for select to authenticated
  using (
    user_id = (select auth.uid())
    or private.is_club_admin(club_id)
    or (status = 'active' and role in ('owner', 'admin', 'trainer'))
  );

-- Admin invites (owner may also invite admins) or user requests to join.
create policy club_memberships_insert on public.club_memberships
  for insert to authenticated
  with check (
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
      and exists (select 1 from public.clubs c where c.id = club_id and c.is_active)
    )
  );
-- No UPDATE/DELETE policies: state changes go through the RPCs below.

-- trainer_clients
create policy trainer_clients_select on public.trainer_clients
  for select to authenticated
  using (
    trainer_id = (select auth.uid())
    or client_id = (select auth.uid())
    or (club_id is not null and private.is_club_admin(club_id))
  );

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
  );
-- No UPDATE/DELETE policies: transitions go through the RPCs below.

-- ---------------------------------------------------------------------------
-- RPCs (state transitions)
-- ---------------------------------------------------------------------------
create or replace function public.respond_club_membership(p_membership_id uuid, p_accept boolean)
returns public.club_memberships
language plpgsql
security definer
set search_path = ''
as $$
declare
  m public.club_memberships;
begin
  select * into m from public.club_memberships where id = p_membership_id for update;
  if not found then
    raise exception 'membership not found' using errcode = 'P0002';
  end if;

  if m.status = 'invited' and m.user_id = auth.uid() then
    null; -- invitee answers
  elsif m.status = 'requested' and private.is_club_admin(m.club_id) then
    null; -- club admin answers a join request
  else
    raise exception 'not allowed to respond to this membership' using errcode = '42501';
  end if;

  update public.club_memberships
     set status = case when p_accept then 'active' else 'declined' end::public.membership_status,
         joined_at = case when p_accept then now() else joined_at end
   where id = p_membership_id
   returning * into m;
  return m;
end;
$$;

create or replace function public.end_club_membership(p_membership_id uuid)
returns public.club_memberships
language plpgsql
security definer
set search_path = ''
as $$
declare
  m public.club_memberships;
  v_new public.membership_status;
begin
  select * into m from public.club_memberships where id = p_membership_id for update;
  if not found then
    raise exception 'membership not found' using errcode = 'P0002';
  end if;
  if m.role = 'owner' then
    raise exception 'the club owner cannot leave or be removed' using errcode = '42501';
  end if;

  if m.user_id = auth.uid() then
    v_new := 'left';
  elsif private.is_club_admin(m.club_id) and (m.role <> 'admin' or private.is_club_owner(m.club_id)) then
    v_new := 'removed';
  else
    raise exception 'not allowed to end this membership' using errcode = '42501';
  end if;

  update public.club_memberships
     set status = v_new, ended_at = now()
   where id = p_membership_id
   returning * into m;
  return m;
end;
$$;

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

  update public.trainer_clients
     set status = case when p_accept then 'active' else 'declined' end::public.relationship_status,
         started_at = case when p_accept then now() else started_at end
   where id = p_link_id
   returning * into t;
  return t;
end;
$$;

create or replace function public.end_trainer_client(p_link_id uuid)
returns public.trainer_clients
language plpgsql
security definer
set search_path = ''
as $$
declare
  t public.trainer_clients;
begin
  select * into t from public.trainer_clients where id = p_link_id for update;
  if not found then
    raise exception 'relationship not found' using errcode = 'P0002';
  end if;
  if not (t.trainer_id = auth.uid() or t.client_id = auth.uid()
          or (t.club_id is not null and private.is_club_admin(t.club_id))) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if t.status not in ('pending', 'active') then
    raise exception 'relationship already closed' using errcode = '22023';
  end if;

  update public.trainer_clients
     set status = case when t.status = 'active' then 'ended' else 'declined' end::public.relationship_status,
         ended_at = case when t.status = 'active' then now() else ended_at end
   where id = p_link_id
   returning * into t;
  return t;
end;
$$;

revoke execute on function public.respond_club_membership(uuid, boolean),
  public.end_club_membership(uuid),
  public.respond_trainer_client(uuid, boolean),
  public.end_trainer_client(uuid)
  from public, anon;
grant execute on function public.respond_club_membership(uuid, boolean),
  public.end_club_membership(uuid),
  public.respond_trainer_client(uuid, boolean),
  public.end_trainer_client(uuid)
  to authenticated, service_role;
