-- Trainer's own exercises with default sets/reps/notes, and building a workout
-- from the draft («Черновик упражнений» → «Собрать тренировку»). Additive.
-- Own exercises already exist in the schema (exercises.owner_id = the user, RLS:
-- readable by the owner and, as before, by the owner's active clients so assigned
-- workouts resolve; never by other trainers or anonymous users).

alter table public.exercises
  add column default_sets  smallint check (default_sets between 1 and 50),
  add column default_reps  smallint check (default_reps between 1 and 1000),
  add column default_notes text check (char_length(default_notes) <= 1000);

comment on column public.exercises.default_sets is 'Own exercises: sets used when the exercise is added to a workout.';
comment on column public.exercises.default_reps is 'Own exercises: reps used when the exercise is added to a workout.';
comment on column public.exercises.default_notes is 'Own exercises: notes copied into a workout when the exercise is added.';

-- An exercise used in a workout still cannot be deleted on its own, but the check
-- now runs at commit (deferred NO ACTION instead of RESTRICT), so deleting a
-- trainer account removes their workouts and own exercises together.
alter table public.workout_template_exercises
  drop constraint workout_template_exercises_exercise_id_fkey,
  add constraint workout_template_exercises_exercise_id_fkey
    foreign key (exercise_id) references public.exercises (id) on delete no action deferrable initially deferred;

-- Creates an exercise in the caller's personal catalogue. Trainer accounts only;
-- validates the values and refuses a duplicate name (case-insensitive, trimmed).
-- SECURITY INVOKER: the insert goes through the exercises RLS policies.
create or replace function public.create_own_exercise(
  p_name text, p_sets integer default null, p_reps integer default null, p_notes text default null)
returns public.exercises
language plpgsql security invoker set search_path = ''
as $$
declare
  v_uid   uuid := auth.uid();
  v_name  text := regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g');
  v_notes text := nullif(btrim(coalesce(p_notes, '')), '');
  v_row   public.exercises;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if private.current_account_role() is distinct from 'trainer' then
    raise exception 'only trainer accounts can create exercises' using errcode = '42501';
  end if;
  if char_length(v_name) not between 2 and 120 then
    raise exception 'name must be 2..120 characters' using errcode = '22023';
  end if;
  if p_sets is not null and p_sets not between 1 and 50 then
    raise exception 'sets must be 1..50' using errcode = '22023';
  end if;
  if p_reps is not null and p_reps not between 1 and 1000 then
    raise exception 'reps must be 1..1000' using errcode = '22023';
  end if;
  if char_length(v_notes) > 1000 then
    raise exception 'notes must be at most 1000 characters' using errcode = '22023';
  end if;
  if exists (select 1 from public.exercises e where e.owner_id = v_uid and lower(btrim(e.name)) = lower(v_name)) then
    raise exception 'duplicate own exercise' using errcode = '23505';
  end if;

  insert into public.exercises (owner_id, name, default_sets, default_reps, default_notes)
  values (v_uid, v_name, p_sets, p_reps, v_notes)
  returning * into v_row;
  return v_row;
end $$;

revoke all on function public.create_own_exercise(text, integer, integer, text) from public, anon;
grant execute on function public.create_own_exercise(text, integer, integer, text) to authenticated, service_role;

-- Same as before, but an exercise's default sets/reps/notes (own exercises) are
-- copied into the draft row.
create or replace function public.add_exercise_to_draft_workout(p_exercise_id uuid)
returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare
  v_uid  uuid := auth.uid();
  v_tpl  uuid;
  v_item uuid;
  v_pos  smallint;
  v_ex   public.exercises;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if private.current_account_role() is distinct from 'trainer' then
    raise exception 'only trainer accounts can build workouts' using errcode = '42501';
  end if;
  select * into v_ex from public.exercises e where e.id = p_exercise_id and not e.is_archived;
  if v_ex.id is null then
    raise exception 'exercise not found' using errcode = 'P0002';
  end if;

  -- Lock the draft so concurrent clicks cannot add the same exercise twice.
  select t.id into v_tpl from public.workout_templates t
  where t.owner_id = v_uid and t.is_draft for update;
  if v_tpl is null then
    insert into public.workout_templates (owner_id, title, is_draft)
    values (v_uid, 'Черновик тренировки', true)
    on conflict (owner_id) where is_draft do nothing
    returning id into v_tpl;
    if v_tpl is null then
      select t.id into v_tpl from public.workout_templates t
      where t.owner_id = v_uid and t.is_draft for update;
    end if;
  end if;

  select x.id into v_item from public.workout_template_exercises x
  where x.template_id = v_tpl and x.exercise_id = p_exercise_id
  order by x.position limit 1;
  if v_item is not null then
    return jsonb_build_object('template_id', v_tpl, 'item_id', v_item, 'added', false);
  end if;

  select coalesce(max(x.position), 0) + 1 into v_pos
  from public.workout_template_exercises x where x.template_id = v_tpl;
  insert into public.workout_template_exercises (template_id, exercise_id, position, target_sets, target_reps, notes)
  values (v_tpl, p_exercise_id, v_pos, coalesce(v_ex.default_sets, 3), v_ex.default_reps, v_ex.default_notes)
  returning id into v_item;
  update public.workout_templates set updated_at = now() where id = v_tpl;
  return jsonb_build_object('template_id', v_tpl, 'item_id', v_item, 'added', true);
end $$;

-- «Собрать тренировку»: turns the caller's draft into a normal saved workout with
-- the given title. The draft is consumed, so the trainer starts a new, empty draft
-- with the next «+». Refuses an empty or missing draft.
create or replace function public.build_workout_from_draft(p_title text default null)
returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare
  v_uid   uuid := auth.uid();
  v_tpl   uuid;
  v_n     integer;
  v_title text := regexp_replace(btrim(coalesce(p_title, '')), '\s+', ' ', 'g');
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if private.current_account_role() is distinct from 'trainer' then
    raise exception 'only trainer accounts can build workouts' using errcode = '42501';
  end if;
  if v_title = '' then
    v_title := 'Тренировка ' || to_char(now() at time zone 'Europe/Moscow', 'DD.MM.YYYY');
  end if;
  if char_length(v_title) > 120 then
    raise exception 'title must be at most 120 characters' using errcode = '22023';
  end if;

  select t.id into v_tpl from public.workout_templates t
  where t.owner_id = v_uid and t.is_draft for update;
  select count(*) into v_n from public.workout_template_exercises x where x.template_id = v_tpl;
  if v_tpl is null or v_n = 0 then
    raise exception 'draft is empty' using errcode = 'P0002';
  end if;

  update public.workout_templates set is_draft = false, title = v_title, updated_at = now() where id = v_tpl;
  return jsonb_build_object('template_id', v_tpl, 'title', v_title, 'exercises', v_n);
end $$;

revoke all on function public.build_workout_from_draft(text) from public, anon;
grant execute on function public.build_workout_from_draft(text) to authenticated, service_role;
