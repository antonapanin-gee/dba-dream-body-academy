-- DBA-M05/M06 правка 3(в) (owner-approved 2026-12-18): a per-exercise
-- «Рекомендация» from the trainer, shown to the client on the exercise screen —
-- in addition to the workout's general note and the exercise's «Отдых / заметка».
--
--   * workout_template_exercises.recommendation and session_exercises.recommendation
--     (text, at most 1000 characters, null = none);
--   * create_session_from_template copies it into the assigned snapshot;
--   * update_assigned_session (task 3) accepts it per exercise
--     ({ ..., "recommendation": "…" }); every other rule is unchanged.
-- Existing grants already cover the new columns (table-level insert/update for
-- the owners, RLS unchanged). Forward-only.

alter table public.workout_template_exercises
  add column recommendation text check (char_length(recommendation) <= 1000);
alter table public.session_exercises
  add column recommendation text check (char_length(recommendation) <= 1000);
comment on column public.session_exercises.recommendation is
  'DBA-M06: the trainer''s advice for this exercise (technique, tempo, what to watch), shown on the client''s exercise screen.';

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
    insert into public.session_exercises (session_id, exercise_id, name, position, notes, recommendation)
    values (v_session, r.exercise_id, r.exercise_name, r.position, r.notes, r.recommendation)
    returning id into v_se;

    insert into public.session_sets (session_exercise_id, set_number, target_reps, target_weight_kg, duration_seconds)
    select v_se, g, r.target_reps, r.target_weight_kg, null
      from generate_series(1, r.target_sets) as g;
  end loop;

  return v_session;
end;
$$;

create or replace function public.update_assigned_session(
  p_session_id   uuid,
  p_title        text,
  p_scheduled_on date,
  p_exercises    jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid    uuid := auth.uid();
  v_s      record;
  v_title  text := regexp_replace(btrim(coalesce(p_title, '')), '\s+', ' ', 'g');
  v_n      integer;
  v_item   jsonb;
  v_pos    integer := 0;
  v_ex_id  uuid;
  v_name   text;
  v_sets   integer;
  v_reps   integer;
  v_weight numeric;
  v_notes  text;
  v_rec    text;
  v_se     uuid;
  v_kept   text[];
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  select id, client_id, status into v_s
    from public.workout_sessions where id = p_session_id
    for update;
  if v_s.id is null or not private.is_trainer_of(v_s.client_id) then
    raise exception 'only the client''s active trainer can edit this workout' using errcode = '42501';
  end if;
  if v_s.status <> 'planned' then
    raise exception 'the client has already started or finished this workout' using errcode = '55000';
  end if;
  if exists (select 1 from public.session_sets st
               join public.session_exercises se on se.id = st.session_exercise_id
              where se.session_id = p_session_id and st.is_completed) then
    raise exception 'the client has already started or finished this workout' using errcode = '55000';
  end if;

  if char_length(v_title) not between 1 and 120 then
    raise exception 'title must be 1..120 characters' using errcode = '22023';
  end if;
  if p_exercises is null or jsonb_typeof(p_exercises) <> 'array' then
    raise exception 'exercises must be an array' using errcode = '22023';
  end if;
  v_n := jsonb_array_length(p_exercises);
  if v_n = 0 then
    raise exception 'no exercises' using errcode = '22023';
  end if;
  if v_n > 50 then
    raise exception 'at most 50 exercises' using errcode = '22023';
  end if;

  update public.workout_sessions
     set title = v_title, scheduled_on = p_scheduled_on
   where id = p_session_id;

  -- Old snapshot rows go (sets cascade); the new list is written below.
  -- Keep the names of rows whose catalogue exercise is gone, for the check.
  select coalesce(array_agg(lower(btrim(name))), '{}') into v_kept
    from public.session_exercises
   where session_id = p_session_id and exercise_id is null;
  delete from public.session_exercises where session_id = p_session_id;

  for v_item in select value from jsonb_array_elements(p_exercises)
  loop
    v_pos := v_pos + 1;
    if jsonb_typeof(v_item) <> 'object' then
      raise exception 'exercise % must be an object', v_pos using errcode = '22023';
    end if;
    begin
      v_ex_id  := nullif(v_item ->> 'exercise_id', '')::uuid;
      v_sets   := coalesce((v_item ->> 'sets')::integer, 3);
      v_reps   := (v_item ->> 'reps')::integer;
      v_weight := (v_item ->> 'weight_kg')::numeric;
    exception when others then
      raise exception 'exercise %: bad number or id', v_pos using errcode = '22023';
    end;
    v_notes := nullif(btrim(coalesce(v_item ->> 'notes', '')), '');
    v_rec   := nullif(btrim(coalesce(v_item ->> 'recommendation', '')), '');

    if v_sets not between 1 and 50 then
      raise exception 'exercise %: sets must be 1..50', v_pos using errcode = '22023';
    end if;
    if v_reps is not null and v_reps not between 1 and 1000 then
      raise exception 'exercise %: reps must be 1..1000', v_pos using errcode = '22023';
    end if;
    if v_weight is not null and (v_weight < 0 or v_weight > 1000) then
      raise exception 'exercise %: weight must be 0..1000 kg', v_pos using errcode = '22023';
    end if;
    if v_notes is not null and char_length(v_notes) > 1000 then
      raise exception 'exercise %: notes must be at most 1000 characters', v_pos using errcode = '22023';
    end if;
    if v_rec is not null and char_length(v_rec) > 1000 then
      raise exception 'exercise %: recommendation must be at most 1000 characters', v_pos using errcode = '22023';
    end if;

    if v_ex_id is not null then
      select e.name into v_name from public.exercises e where e.id = v_ex_id;
      if v_name is null then
        raise exception 'exercise % not found', v_pos using errcode = 'P0002';
      end if;
    else
      v_name := btrim(coalesce(v_item ->> 'name', ''));
      if v_name = '' or not (lower(v_name) = any (v_kept)) then
        raise exception 'exercise % must come from the catalogue', v_pos using errcode = 'P0002';
      end if;
    end if;

    insert into public.session_exercises (session_id, exercise_id, name, position, notes, recommendation)
    values (p_session_id, v_ex_id, left(v_name, 120), v_pos, v_notes, v_rec)
    returning id into v_se;

    insert into public.session_sets (session_exercise_id, set_number, target_reps, target_weight_kg)
    select v_se, g, v_reps, v_weight from generate_series(1, v_sets) as g;
  end loop;

  return jsonb_build_object('session_id', p_session_id, 'title', v_title, 'exercises', v_n);
end;
$$;

revoke all on function public.update_assigned_session(uuid, text, date, jsonb) from public, anon;
grant execute on function public.update_assigned_session(uuid, text, date, jsonb) to authenticated, service_role;
