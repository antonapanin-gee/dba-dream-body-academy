-- Раунд 5 (owner-approved 2026-12-21, В1–В11 by default), DBA-M16, v1.25.0: «Мои пакеты» и «Мои
-- тренировки» в базе (were localStorage of the prototype).
--   * save_workout_template(p_id, p_title, p_exercises): «Мои тренировки» — create or replace a workout
--     (title + ordered exercises) in one call. SECURITY INVOKER: the workout_templates RLS (the owner
--     only, trainers only) and the exercises RLS (global or own exercises) apply; 22023 for an empty
--     title / no exercises, 42501 for someone else's workout or a hidden exercise. The constructor's draft
--     (is_draft) and archived workouts are not «Мои тренировки»: they cannot be saved here or put in a package.
--   * package_templates + package_template_workouts: the trainer's package templates — title, number of
--     sessions (defaults to the number of workouts), term in days (optional), note, active switch, and
--     the ordered workouts (one may repeat; only the trainer's own workout_templates). Only the owner
--     reads them (not the client, not the club); writes only through the SECURITY DEFINER RPCs
--     save_package_template / set_package_template_active / duplicate_package_template. Deleting a
--     workout takes it out of the packages. No delete of a template (owner's В11: «Не активен»).
--   * Assigning a template to a client is v1.26.0 (client_packages keeps the per-client copy).
-- Forward-only, additive.

-- ---------------------------------------------------------------------------
-- «Мои тренировки»
-- ---------------------------------------------------------------------------
create or replace function public.save_workout_template(p_id uuid, p_title text, p_exercises jsonb)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_id    uuid;
  v_title text := regexp_replace(btrim(coalesce(p_title, '')), '\s+', ' ', 'g');
  v_ids   uuid[];
begin
  if (select auth.uid()) is null or private.current_account_role() is distinct from 'trainer' then
    raise exception 'trainers only' using errcode = '42501';
  end if;
  if char_length(v_title) not between 1 and 120 then
    raise exception 'title must be 1..120 characters' using errcode = '22023';
  end if;
  if p_exercises is null or jsonb_typeof(p_exercises) <> 'array' or jsonb_array_length(p_exercises) not between 1 and 50 then
    raise exception 'a workout needs 1..50 exercises' using errcode = '22023';
  end if;
  select array_agg(distinct (e ->> 'exercise_id')::uuid) into v_ids from jsonb_array_elements(p_exercises) e;
  -- under the exercises RLS only global and the caller's own exercises are visible
  if array_position(v_ids, null) is not null
     or (select count(*) from public.exercises x where x.id = any (v_ids)) <> cardinality(v_ids) then
    raise exception 'an exercise is not in your catalogue' using errcode = '42501';
  end if;

  if p_id is null then
    insert into public.workout_templates (title) values (v_title) returning id into v_id;
  else
    update public.workout_templates set title = v_title, updated_at = now()
     where id = p_id and not is_draft and not is_archived returning id into v_id;
    if v_id is null then
      raise exception 'not your workout' using errcode = '42501';
    end if;
    delete from public.workout_template_exercises where template_id = v_id;
  end if;

  insert into public.workout_template_exercises
    (template_id, exercise_id, position, target_sets, target_reps, target_weight_kg, rest_seconds, notes, recommendation, video_url)
  select v_id, (e ->> 'exercise_id')::uuid, n::smallint,
         coalesce((e ->> 'target_sets')::smallint, 3), (e ->> 'target_reps')::smallint, (e ->> 'target_weight_kg')::numeric,
         (e ->> 'rest_seconds')::integer, nullif(btrim(coalesce(e ->> 'notes', '')), ''),
         nullif(btrim(coalesce(e ->> 'recommendation', '')), ''), nullif(btrim(coalesce(e ->> 'video_url', '')), '')
    from jsonb_array_elements(p_exercises) with ordinality as t(e, n);
  return v_id;
end;
$$;
revoke all on function public.save_workout_template(uuid, text, jsonb) from public, anon;
grant execute on function public.save_workout_template(uuid, text, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- «Мои пакеты»
-- ---------------------------------------------------------------------------
create table public.package_templates (
  id             uuid primary key default gen_random_uuid(),
  trainer_id     uuid not null references public.profiles (id) on delete cascade,
  title          text not null check (char_length(btrim(title)) between 1 and 120),
  sessions_total integer not null check (sessions_total between 1 and 500),
  valid_days     integer check (valid_days between 1 and 730),
  note           text check (char_length(note) <= 500),
  is_active      boolean not null default true,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
comment on table public.package_templates is
  'Round 5, DBA-M16 (v1.25.0): the trainer''s package templates «Мои пакеты»; the client gets a copy in client_packages (v1.26.0).';
create index package_templates_trainer_idx on public.package_templates (trainer_id, updated_at desc);
create trigger package_templates_updated_at before update on public.package_templates
  for each row execute function private.set_updated_at();

create table public.package_template_workouts (
  template_id         uuid not null references public.package_templates (id) on delete cascade,
  position            smallint not null check (position between 1 and 200),
  workout_template_id uuid not null references public.workout_templates (id) on delete cascade,
  primary key (template_id, position)
);
create index package_template_workouts_workout_idx on public.package_template_workouts (workout_template_id);

alter table public.package_templates enable row level security;
alter table public.package_template_workouts enable row level security;
revoke all on public.package_templates, public.package_template_workouts from public, anon, authenticated;
grant select on public.package_templates, public.package_template_workouts to authenticated;
grant select, insert, update, delete on public.package_templates, public.package_template_workouts to service_role;
create policy package_templates_select_own on public.package_templates
  for select to authenticated using (trainer_id = (select auth.uid()));
create policy package_template_workouts_select_own on public.package_template_workouts
  for select to authenticated
  using (exists (select 1 from public.package_templates t where t.id = template_id and t.trainer_id = (select auth.uid())));

create or replace function public.save_package_template(
  p_id uuid, p_title text, p_sessions_total integer, p_valid_days integer, p_note text, p_workout_ids uuid[]
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid   uuid := auth.uid();
  v_id    uuid;
  v_title text := regexp_replace(btrim(coalesce(p_title, '')), '\s+', ' ', 'g');
  v_note  text := nullif(btrim(coalesce(p_note, '')), '');
  v_total integer := coalesce(p_sessions_total, cardinality(p_workout_ids));
begin
  if v_uid is null or private.current_account_role() is distinct from 'trainer' then
    raise exception 'trainers only' using errcode = '42501';
  end if;
  if p_workout_ids is null or cardinality(p_workout_ids) not between 1 and 200 or array_position(p_workout_ids, null) is not null then
    raise exception 'a package needs 1..200 workouts' using errcode = '22023';
  end if;
  if (select count(*) from public.workout_templates w
       where w.id in (select distinct unnest(p_workout_ids)) and w.owner_id = v_uid and not w.is_draft and not w.is_archived)
     <> (select count(distinct x) from unnest(p_workout_ids) x) then
    raise exception 'a workout is not yours' using errcode = '42501';
  end if;
  if char_length(v_title) not between 1 and 120 then
    raise exception 'title must be 1..120 characters' using errcode = '22023';
  end if;
  if v_total not between 1 and 500 then
    raise exception 'sessions must be 1..500' using errcode = '22023';
  end if;
  if p_valid_days is not null and p_valid_days not between 1 and 730 then
    raise exception 'the term must be 1..730 days' using errcode = '22023';
  end if;
  if v_note is not null and char_length(v_note) > 500 then
    raise exception 'note is too long' using errcode = '22023';
  end if;

  if p_id is null then
    insert into public.package_templates (trainer_id, title, sessions_total, valid_days, note)
    values (v_uid, v_title, v_total, p_valid_days, v_note) returning id into v_id;
  else
    update public.package_templates
       set title = v_title, sessions_total = v_total, valid_days = p_valid_days, note = v_note
     where id = p_id and trainer_id = v_uid returning id into v_id;
    if v_id is null then
      raise exception 'not your package' using errcode = '42501';
    end if;
    delete from public.package_template_workouts where template_id = v_id;
  end if;
  insert into public.package_template_workouts (template_id, position, workout_template_id)
  select v_id, n::smallint, w from unnest(p_workout_ids) with ordinality as t(w, n);
  return v_id;
end;
$$;

create or replace function public.set_package_template_active(p_id uuid, p_active boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v boolean;
begin
  if p_active is null then
    raise exception 'p_active is required' using errcode = '22023';
  end if;
  update public.package_templates set is_active = p_active
   where id = p_id and trainer_id = auth.uid() returning is_active into v;
  if v is null then
    raise exception 'not your package' using errcode = '42501';
  end if;
  return v;
end;
$$;

create or replace function public.duplicate_package_template(p_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_src  public.package_templates;
  v_id   uuid;
  v_name text;
  v_k    integer := 1;
begin
  select * into v_src from public.package_templates where id = p_id and trainer_id = auth.uid();
  if v_src.id is null then
    raise exception 'not your package' using errcode = '42501';
  end if;
  loop
    v_name := left(v_src.title, 120 - char_length(case when v_k = 1 then ' (копия)' else ' (копия ' || v_k || ')' end))
              || case when v_k = 1 then ' (копия)' else ' (копия ' || v_k || ')' end;
    exit when not exists (select 1 from public.package_templates where trainer_id = v_src.trainer_id and title = v_name);
    v_k := v_k + 1;
  end loop;
  insert into public.package_templates (trainer_id, title, sessions_total, valid_days, note)
  values (v_src.trainer_id, v_name, v_src.sessions_total, v_src.valid_days, v_src.note) returning id into v_id;
  insert into public.package_template_workouts (template_id, position, workout_template_id)
  select v_id, position, workout_template_id from public.package_template_workouts where template_id = p_id;
  return v_id;
end;
$$;

revoke all on function public.save_package_template(uuid, text, integer, integer, text, uuid[]) from public, anon;
revoke all on function public.set_package_template_active(uuid, boolean) from public, anon;
revoke all on function public.duplicate_package_template(uuid) from public, anon;
grant execute on function public.save_package_template(uuid, text, integer, integer, text, uuid[]) to authenticated;
grant execute on function public.set_package_template_active(uuid, boolean) to authenticated;
grant execute on function public.duplicate_package_template(uuid) to authenticated;
