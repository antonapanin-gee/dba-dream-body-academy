-- Раунд 3, этап 2 — DBA-M16 «Оплаты и пакеты»: a trainer's training package for a client.
--
--   * client_packages: title, sessions_total / sessions_used (remaining = total - used),
--     starts_on / ends_on, the payment mark (paid_at / paid_marked_by — set by the TRAINER;
--     no payment provider yet), note, status active / closed. At most one ACTIVE package per
--     trainer and client; closed packages stay as history.
--   * Sessions are used automatically: a TRAINER workout (source = 'trainer') of that client
--     that becomes completed while the package is active, not used up and in its dates takes
--     one session and remembers it (workout_sessions.package_id). Un-completing gives it back.
--     The trainer corrects the count by hand for sessions done outside the app.
--   * Writes only through SECURITY DEFINER RPCs (create / update / set_package_paid /
--     adjust_package_sessions / close); the trainer and the client read their own rows.
--     A new package needs a verified trainer with an ACTIVE link to the client.
--   * «Пакет заканчивается» is computed by the app (js/supabase/packages.js) from
--     remaining sessions and the end date.
-- Forward-only, additive. UI behind flag `payments`.

create table public.client_packages (
  id             uuid primary key default gen_random_uuid(),
  trainer_id     uuid not null references public.profiles (id) on delete cascade,
  client_id      uuid not null references public.profiles (id) on delete cascade,
  title          text not null check (char_length(btrim(title)) between 1 and 120),
  sessions_total integer not null check (sessions_total between 1 and 500),
  sessions_used  integer not null default 0 check (sessions_used >= 0),
  starts_on      date not null default current_date,
  ends_on        date,
  paid_at        timestamptz,
  paid_marked_by uuid references public.profiles (id) on delete set null,
  note           text check (char_length(note) <= 500),
  status         text not null default 'active' check (status in ('active', 'closed')),
  closed_at      timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint client_packages_used_chk check (sessions_used <= sessions_total),
  constraint client_packages_dates_chk check (ends_on is null or ends_on >= starts_on),
  constraint client_packages_closed_chk check ((status = 'closed') = (closed_at is not null))
);
comment on table public.client_packages is
  'Round 3 stage 2, DBA-M16: training package of a trainer for a client (remaining sessions, end date, payment mark).';
create unique index client_packages_one_active_uidx
  on public.client_packages (trainer_id, client_id) where status = 'active';
create index client_packages_client_idx on public.client_packages (client_id, created_at desc);
create trigger client_packages_updated_at before update on public.client_packages
  for each row execute function private.set_updated_at();

alter table public.client_packages enable row level security;
revoke all on public.client_packages from public, anon, authenticated;
grant select on public.client_packages to authenticated;
grant select, insert, update, delete on public.client_packages to service_role;
create policy client_packages_select on public.client_packages
  for select to authenticated
  -- the client keeps his packages; the trainer sees them only while the link is active
  using (client_id = (select auth.uid())
         or (trainer_id = (select auth.uid()) and private.is_trainer_of(client_id)));

-- ---------------------------------------------------------------------------
-- Workouts use up sessions. package_id is never taken from the app: the trigger keeps the
-- old value and decides itself on a status change.
-- ---------------------------------------------------------------------------
alter table public.workout_sessions
  add column package_id uuid references public.client_packages (id) on delete set null;
comment on column public.workout_sessions.package_id is
  'Round 3 stage 2, DBA-M16: the package this completed trainer workout used a session of (trigger-managed).';

create or replace function private.workout_session_package()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_package uuid;
  v_day date;
begin
  if tg_op = 'INSERT' then
    new.package_id := null;
    return new;
  end if;
  new.package_id := old.package_id;

  -- completed -> not completed: give the session back
  if old.status = 'completed' and new.status <> 'completed' and old.package_id is not null then
    update public.client_packages
       set sessions_used = greatest(sessions_used - 1, 0)
     where id = old.package_id and status = 'active';
    new.package_id := null;
    return new;
  end if;

  -- -> completed: a trainer workout takes one session of the active package
  if new.status = 'completed' and old.status <> 'completed' and new.package_id is null
     and new.source = 'trainer' and new.trainer_id is not null then
    v_day := coalesce(new.completed_at, now())::date;
    update public.client_packages
       set sessions_used = sessions_used + 1
     where id = (
       select p.id from public.client_packages p
        where p.trainer_id = new.trainer_id and p.client_id = new.client_id
          and p.status = 'active' and p.sessions_used < p.sessions_total
          and p.starts_on <= v_day and (p.ends_on is null or p.ends_on >= v_day)
        for update)
    returning id into v_package;
    new.package_id := v_package;
  end if;
  return new;
end;
$$;

create trigger workout_sessions_package before insert or update on public.workout_sessions
  for each row execute function private.workout_session_package();

-- ---------------------------------------------------------------------------
-- RPCs (the trainer of the package).
-- ---------------------------------------------------------------------------
create or replace function private.check_package_fields(p_title text, p_total integer, p_starts date, p_ends date, p_note text)
returns void
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_title is null or char_length(btrim(p_title)) not between 1 and 120 then
    raise exception 'package title is required (1-120 characters)' using errcode = '22023';
  end if;
  if p_total is null or p_total not between 1 and 500 then
    raise exception 'sessions must be 1-500' using errcode = '22023';
  end if;
  if p_ends is not null and p_starts is not null and p_ends < p_starts then
    raise exception 'the end date is before the start' using errcode = '22023';
  end if;
  if p_note is not null and char_length(p_note) > 500 then
    raise exception 'note is too long' using errcode = '22023';
  end if;
end;
$$;

-- The caller's package (trainer), locked; raises 42501 otherwise.
create or replace function private.my_package_for_update(p_id uuid)
returns public.client_packages
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.client_packages;
begin
  select * into v from public.client_packages where id = p_id for update;
  if not found or v.trainer_id is distinct from auth.uid() then
    raise exception 'not your package' using errcode = '42501';
  end if;
  return v;
end;
$$;

create or replace function public.create_client_package(
  p_client_id uuid,
  p_title text,
  p_sessions_total integer,
  p_starts_on date default null,
  p_ends_on date default null,
  p_paid boolean default false,
  p_note text default null
)
returns public.client_packages
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.client_packages;
  v_starts date := coalesce(p_starts_on, current_date);
begin
  if not private.is_verified_trainer(auth.uid()) or not private.is_trainer_of(p_client_id) then
    raise exception 'only the verified trainer of an active client' using errcode = '42501';
  end if;
  perform private.check_package_fields(p_title, p_sessions_total, v_starts, p_ends_on, p_note);
  if exists (select 1 from public.client_packages
              where trainer_id = auth.uid() and client_id = p_client_id and status = 'active') then
    raise exception 'active_package_exists' using errcode = 'P0001';
  end if;
  insert into public.client_packages (trainer_id, client_id, title, sessions_total, starts_on, ends_on,
                                      paid_at, paid_marked_by, note)
  values (auth.uid(), p_client_id, btrim(p_title), p_sessions_total, v_starts, p_ends_on,
          case when p_paid then now() end, case when p_paid then auth.uid() end,
          nullif(btrim(coalesce(p_note, '')), ''))
  returning * into v;
  return v;
end;
$$;

create or replace function public.update_client_package(
  p_id uuid,
  p_title text,
  p_sessions_total integer,
  p_ends_on date,
  p_note text
)
returns public.client_packages
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.client_packages := private.my_package_for_update(p_id);
begin
  if v.status <> 'active' then
    raise exception 'the package is closed' using errcode = '22023';
  end if;
  perform private.check_package_fields(p_title, p_sessions_total, v.starts_on, p_ends_on, p_note);
  if p_sessions_total < v.sessions_used then
    raise exception 'the total is below the sessions already used' using errcode = '22023';
  end if;
  update public.client_packages
     set title = btrim(p_title), sessions_total = p_sessions_total, ends_on = p_ends_on,
         note = nullif(btrim(coalesce(p_note, '')), '')
   where id = p_id
  returning * into v;
  return v;
end;
$$;

create or replace function public.set_package_paid(p_id uuid, p_paid boolean)
returns public.client_packages
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.client_packages := private.my_package_for_update(p_id);
begin
  if p_paid is null then
    raise exception 'p_paid is required' using errcode = '22023';
  end if;
  update public.client_packages
     set paid_at = case when p_paid then coalesce(paid_at, now()) end,
         paid_marked_by = case when p_paid then auth.uid() end
   where id = p_id
  returning * into v;
  return v;
end;
$$;

create or replace function public.adjust_package_sessions(p_id uuid, p_delta integer)
returns public.client_packages
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.client_packages := private.my_package_for_update(p_id);
begin
  if v.status <> 'active' then
    raise exception 'the package is closed' using errcode = '22023';
  end if;
  if p_delta is null or v.sessions_used + p_delta < 0 or v.sessions_used + p_delta > v.sessions_total then
    raise exception 'used sessions must stay between 0 and the total' using errcode = '22023';
  end if;
  update public.client_packages set sessions_used = sessions_used + p_delta where id = p_id
  returning * into v;
  return v;
end;
$$;

create or replace function public.close_client_package(p_id uuid)
returns public.client_packages
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.client_packages := private.my_package_for_update(p_id);
begin
  if v.status = 'closed' then
    return v;
  end if;
  update public.client_packages set status = 'closed', closed_at = now() where id = p_id
  returning * into v;
  return v;
end;
$$;

revoke all on function private.check_package_fields(text, integer, date, date, text) from public, anon, authenticated;
revoke all on function private.my_package_for_update(uuid) from public, anon, authenticated;
revoke all on function public.create_client_package(uuid, text, integer, date, date, boolean, text) from public, anon;
revoke all on function public.update_client_package(uuid, text, integer, date, text) from public, anon;
revoke all on function public.set_package_paid(uuid, boolean) from public, anon;
revoke all on function public.adjust_package_sessions(uuid, integer) from public, anon;
revoke all on function public.close_client_package(uuid) from public, anon;
-- the two private helpers run only inside the SECURITY DEFINER RPCs above: no grants
grant execute on function public.create_client_package(uuid, text, integer, date, date, boolean, text) to authenticated;
grant execute on function public.update_client_package(uuid, text, integer, date, text) to authenticated;
grant execute on function public.set_package_paid(uuid, boolean) to authenticated;
grant execute on function public.adjust_package_sessions(uuid, integer) to authenticated;
grant execute on function public.close_client_package(uuid) to authenticated;
