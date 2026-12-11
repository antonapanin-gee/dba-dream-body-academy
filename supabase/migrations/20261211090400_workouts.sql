-- DBA-M05 workout programs/templates and DBA-M06 workout logs.

create type public.workout_session_status as enum ('planned', 'in_progress', 'completed', 'skipped', 'cancelled');

-- Exercise catalogue. owner_id NULL = global catalogue (seeded).
create table public.exercises (
  id            uuid primary key default gen_random_uuid(),
  owner_id      uuid references public.profiles (id) on delete cascade default auth.uid(),
  name          text not null check (char_length(btrim(name)) between 1 and 120),
  muscle_group  text check (char_length(muscle_group) <= 60),
  equipment     text check (char_length(equipment) <= 60),
  description   text check (char_length(description) <= 4000),
  video_url     text check (video_url ~* '^https://'),
  is_archived   boolean not null default false,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create unique index exercises_owner_name_uidx
  on public.exercises (coalesce(owner_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(name));

-- Reusable workouts built by a trainer ("constructor" in the current UI).
create table public.workout_templates (
  id           uuid primary key default gen_random_uuid(),
  owner_id     uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  title        text not null check (char_length(btrim(title)) between 1 and 120),
  description  text check (char_length(description) <= 4000),
  is_archived  boolean not null default false,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index workout_templates_owner_idx on public.workout_templates (owner_id);

create table public.workout_template_exercises (
  id                       uuid primary key default gen_random_uuid(),
  template_id              uuid not null references public.workout_templates (id) on delete cascade,
  exercise_id              uuid not null references public.exercises (id) on delete restrict,
  position                 smallint not null check (position >= 1),
  target_sets              smallint not null default 3 check (target_sets between 1 and 50),
  target_reps              smallint check (target_reps between 1 and 1000),
  target_duration_seconds  integer check (target_duration_seconds between 1 and 86400),
  target_weight_kg         numeric(6,2) check (target_weight_kg between 0 and 1000),
  rest_seconds             integer check (rest_seconds between 0 and 3600),
  notes                    text check (char_length(notes) <= 1000),
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now(),
  constraint workout_template_exercises_position_uq unique (template_id, position) deferrable initially deferred
);
create index workout_template_exercises_exercise_idx on public.workout_template_exercises (exercise_id);

-- A program assigned by a trainer to a client over a date range.
create table public.workout_plans (
  id          uuid primary key default gen_random_uuid(),
  client_id   uuid not null references public.profiles (id) on delete cascade,
  trainer_id  uuid references public.profiles (id) on delete set null,
  title       text not null check (char_length(btrim(title)) between 1 and 120),
  notes       text check (char_length(notes) <= 4000),
  status      public.plan_status not null default 'draft',
  starts_on   date not null,
  ends_on     date,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint workout_plans_dates_chk check (ends_on is null or ends_on >= starts_on)
);
create index workout_plans_client_idx on public.workout_plans (client_id, starts_on desc);
create index workout_plans_trainer_idx on public.workout_plans (trainer_id);

-- A single (planned or performed) workout of a client = the workout log.
create table public.workout_sessions (
  id                uuid primary key default gen_random_uuid(),
  client_id         uuid not null references public.profiles (id) on delete cascade,
  trainer_id        uuid references public.profiles (id) on delete set null,
  plan_id           uuid references public.workout_plans (id) on delete set null,
  template_id       uuid references public.workout_templates (id) on delete set null,
  title             text not null check (char_length(btrim(title)) between 1 and 120),
  scheduled_on      date,
  status            public.workout_session_status not null default 'planned',
  started_at        timestamptz,
  completed_at      timestamptz,
  perceived_effort  smallint check (perceived_effort between 1 and 10),
  client_notes      text check (char_length(client_notes) <= 4000),
  trainer_notes     text check (char_length(trainer_notes) <= 4000),
  created_by        uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint workout_sessions_completed_chk check (status <> 'completed' or completed_at is not null),
  constraint workout_sessions_order_chk check (completed_at is null or started_at is null or completed_at >= started_at)
);
create index workout_sessions_client_idx on public.workout_sessions (client_id, scheduled_on desc);
create index workout_sessions_trainer_idx on public.workout_sessions (trainer_id, scheduled_on desc);
create index workout_sessions_plan_idx on public.workout_sessions (plan_id) where plan_id is not null;
create index workout_sessions_template_idx on public.workout_sessions (template_id) where template_id is not null;

create table public.session_exercises (
  id            uuid primary key default gen_random_uuid(),
  session_id    uuid not null references public.workout_sessions (id) on delete cascade,
  exercise_id   uuid references public.exercises (id) on delete set null,
  name          text not null check (char_length(btrim(name)) between 1 and 120), -- snapshot
  position      smallint not null check (position >= 1),
  notes         text check (char_length(notes) <= 1000),
  is_completed  boolean not null default false,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint session_exercises_position_uq unique (session_id, position) deferrable initially deferred
);
create index session_exercises_exercise_idx on public.session_exercises (exercise_id) where exercise_id is not null;

create table public.session_sets (
  id                    uuid primary key default gen_random_uuid(),
  session_exercise_id   uuid not null references public.session_exercises (id) on delete cascade,
  set_number            smallint not null check (set_number between 1 and 100),
  target_reps           smallint check (target_reps between 1 and 1000),
  target_weight_kg      numeric(6,2) check (target_weight_kg between 0 and 1000),
  reps                  smallint check (reps between 0 and 1000),
  weight_kg             numeric(6,2) check (weight_kg between 0 and 1000),
  duration_seconds      integer check (duration_seconds between 0 and 86400),
  rpe                   numeric(3,1) check (rpe between 1 and 10 and rpe * 2 = trunc(rpe * 2)),
  notes                 text check (char_length(notes) <= 500),
  is_completed          boolean not null default false,
  completed_at          timestamptz,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  constraint session_sets_number_uq unique (session_exercise_id, set_number) deferrable initially deferred
);

create trigger exercises_updated_at before update on public.exercises
  for each row execute function private.set_updated_at();
create trigger workout_templates_updated_at before update on public.workout_templates
  for each row execute function private.set_updated_at();
create trigger workout_template_exercises_updated_at before update on public.workout_template_exercises
  for each row execute function private.set_updated_at();
create trigger workout_plans_updated_at before update on public.workout_plans
  for each row execute function private.set_updated_at();
create trigger workout_sessions_updated_at before update on public.workout_sessions
  for each row execute function private.set_updated_at();
create trigger session_exercises_updated_at before update on public.session_exercises
  for each row execute function private.set_updated_at();
create trigger session_sets_updated_at before update on public.session_sets
  for each row execute function private.set_updated_at();

-- Completion state bookkeeping.
create or replace function private.workout_session_status_times()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status = 'in_progress' and new.started_at is null then
    new.started_at := now();
  elsif new.status = 'completed' then
    new.started_at := coalesce(new.started_at, new.completed_at, now());
    new.completed_at := coalesce(new.completed_at, now());
  elsif new.status in ('planned', 'skipped', 'cancelled') then
    new.completed_at := null;
  end if;
  return new;
end;
$$;

create trigger workout_sessions_status_times before insert or update of status on public.workout_sessions
  for each row execute function private.workout_session_status_times();

create or replace function private.session_set_completed_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.is_completed and new.completed_at is null then
    new.completed_at := now();
  elsif not new.is_completed then
    new.completed_at := null;
  end if;
  return new;
end;
$$;

create trigger session_sets_completed_at before insert or update of is_completed on public.session_sets
  for each row execute function private.session_set_completed_at();

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create or replace function private.owns_template(p_template_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.workout_templates t where t.id = p_template_id and t.owner_id = auth.uid());
$$;

-- Client of the session or an ACTIVE trainer of that client.
create or replace function private.can_access_session(p_session_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.workout_sessions s
    where s.id = p_session_id and (s.client_id = auth.uid() or private.is_trainer_of(s.client_id)));
$$;

create or replace function private.can_access_session_exercise(p_session_exercise_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.session_exercises se
    join public.workout_sessions s on s.id = se.session_id
    where se.id = p_session_exercise_id and (s.client_id = auth.uid() or private.is_trainer_of(s.client_id)));
$$;

-- Session links (plan/template) must be consistent with the session's client.
create or replace function private.validate_workout_session()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.plan_id is not null and not exists (
    select 1 from public.workout_plans where id = new.plan_id and client_id = new.client_id
  ) then
    raise exception 'plan_id belongs to another client' using errcode = '23503';
  end if;
  if private.is_end_user() and new.trainer_id is not null
     and new.trainer_id is distinct from (case when tg_op = 'UPDATE' then old.trainer_id end)
     and not exists (
       select 1 from public.trainer_clients
       where trainer_id = new.trainer_id and client_id = new.client_id and status = 'active')
  then
    raise exception 'trainer_id must be an active trainer of the client' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger workout_sessions_validate before insert or update of plan_id, trainer_id, client_id on public.workout_sessions
  for each row execute function private.validate_workout_session();

grant execute on all functions in schema private to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table public.exercises enable row level security;
alter table public.workout_templates enable row level security;
alter table public.workout_template_exercises enable row level security;
alter table public.workout_plans enable row level security;
alter table public.workout_sessions enable row level security;
alter table public.session_exercises enable row level security;
alter table public.session_sets enable row level security;

revoke all on public.exercises, public.workout_templates, public.workout_template_exercises,
  public.workout_plans, public.workout_sessions, public.session_exercises, public.session_sets
  from anon, authenticated;
grant select, insert, update, delete on public.exercises, public.workout_templates,
  public.workout_template_exercises, public.workout_plans, public.workout_sessions,
  public.session_exercises, public.session_sets to authenticated;

-- exercises
create policy exercises_select on public.exercises
  for select to authenticated
  using (owner_id is null or owner_id = (select auth.uid()) or private.is_client_of(owner_id));
create policy exercises_insert_own on public.exercises
  for insert to authenticated with check (owner_id = (select auth.uid()));
create policy exercises_update_own on public.exercises
  for update to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy exercises_delete_own on public.exercises
  for delete to authenticated using (owner_id = (select auth.uid()));

-- workout_templates: private to the trainer who owns them
create policy workout_templates_select_own on public.workout_templates
  for select to authenticated using (owner_id = (select auth.uid()));
create policy workout_templates_insert_own on public.workout_templates
  for insert to authenticated
  with check (owner_id = (select auth.uid()) and private.current_account_role() = 'trainer');
create policy workout_templates_update_own on public.workout_templates
  for update to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy workout_templates_delete_own on public.workout_templates
  for delete to authenticated using (owner_id = (select auth.uid()));

create policy workout_template_exercises_select on public.workout_template_exercises
  for select to authenticated using (private.owns_template(template_id));
create policy workout_template_exercises_insert on public.workout_template_exercises
  for insert to authenticated with check (private.owns_template(template_id));
create policy workout_template_exercises_update on public.workout_template_exercises
  for update to authenticated
  using (private.owns_template(template_id)) with check (private.owns_template(template_id));
create policy workout_template_exercises_delete on public.workout_template_exercises
  for delete to authenticated using (private.owns_template(template_id));

-- workout_plans: authored by the active trainer; client reads non-draft plans
create policy workout_plans_select on public.workout_plans
  for select to authenticated
  using ((client_id = (select auth.uid()) and status <> 'draft') or private.is_trainer_of(client_id));
create policy workout_plans_insert on public.workout_plans
  for insert to authenticated
  with check (trainer_id = (select auth.uid()) and private.is_trainer_of(client_id));
create policy workout_plans_update on public.workout_plans
  for update to authenticated
  using (trainer_id = (select auth.uid()) and private.is_trainer_of(client_id))
  with check (trainer_id = (select auth.uid()) and private.is_trainer_of(client_id));
create policy workout_plans_delete on public.workout_plans
  for delete to authenticated
  using (trainer_id = (select auth.uid()) and private.is_trainer_of(client_id) and status = 'draft');

-- workout_sessions: the client and their ACTIVE trainers. Club admins and
-- former trainers have no access to workout logs.
create policy workout_sessions_select on public.workout_sessions
  for select to authenticated
  using (client_id = (select auth.uid()) or private.is_trainer_of(client_id));
create policy workout_sessions_insert on public.workout_sessions
  for insert to authenticated
  with check (
    (client_id = (select auth.uid()) and private.current_account_role() = 'client')
    or (private.is_trainer_of(client_id) and trainer_id = (select auth.uid()))
  );
create policy workout_sessions_update on public.workout_sessions
  for update to authenticated
  using (client_id = (select auth.uid()) or private.is_trainer_of(client_id))
  with check (client_id = (select auth.uid()) or private.is_trainer_of(client_id));
create policy workout_sessions_delete on public.workout_sessions
  for delete to authenticated
  using (
    status in ('planned', 'cancelled')
    and (created_by = (select auth.uid()) or private.is_trainer_of(client_id))
  );

create policy session_exercises_select on public.session_exercises
  for select to authenticated using (private.can_access_session(session_id));
create policy session_exercises_insert on public.session_exercises
  for insert to authenticated with check (private.can_access_session(session_id));
create policy session_exercises_update on public.session_exercises
  for update to authenticated
  using (private.can_access_session(session_id)) with check (private.can_access_session(session_id));
create policy session_exercises_delete on public.session_exercises
  for delete to authenticated using (private.can_access_session(session_id));

create policy session_sets_select on public.session_sets
  for select to authenticated using (private.can_access_session_exercise(session_exercise_id));
create policy session_sets_insert on public.session_sets
  for insert to authenticated with check (private.can_access_session_exercise(session_exercise_id));
create policy session_sets_update on public.session_sets
  for update to authenticated
  using (private.can_access_session_exercise(session_exercise_id))
  with check (private.can_access_session_exercise(session_exercise_id));
create policy session_sets_delete on public.session_sets
  for delete to authenticated using (private.can_access_session_exercise(session_exercise_id));

-- ---------------------------------------------------------------------------
-- RPC: instantiate a planned session for a client from a template.
-- SECURITY INVOKER so all RLS rules above apply to the caller.
-- ---------------------------------------------------------------------------
create or replace function public.create_session_from_template(
  p_template_id uuid,
  p_client_id uuid,
  p_scheduled_on date default current_date,
  p_plan_id uuid default null
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_session uuid;
  v_title text;
  r record;
  v_se uuid;
begin
  select title into v_title from public.workout_templates where id = p_template_id;
  if v_title is null then
    raise exception 'template not found' using errcode = 'P0002';
  end if;

  insert into public.workout_sessions (client_id, trainer_id, plan_id, template_id, title, scheduled_on)
  values (p_client_id, auth.uid(), p_plan_id, p_template_id, v_title, p_scheduled_on)
  returning id into v_session;

  for r in
    select te.*, e.name as exercise_name
      from public.workout_template_exercises te
      join public.exercises e on e.id = te.exercise_id
     where te.template_id = p_template_id
     order by te.position
  loop
    insert into public.session_exercises (session_id, exercise_id, name, position, notes)
    values (v_session, r.exercise_id, r.exercise_name, r.position, r.notes)
    returning id into v_se;

    insert into public.session_sets (session_exercise_id, set_number, target_reps, target_weight_kg, duration_seconds)
    select v_se, g, r.target_reps, r.target_weight_kg, null
      from generate_series(1, r.target_sets) as g;
  end loop;

  return v_session;
end;
$$;

revoke execute on function public.create_session_from_template(uuid, uuid, date, uuid) from public, anon;
grant execute on function public.create_session_from_template(uuid, uuid, date, uuid) to authenticated, service_role;
