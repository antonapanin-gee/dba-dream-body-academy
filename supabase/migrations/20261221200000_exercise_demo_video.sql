-- Раунд 4, этап 2, пункт 3 (owner-approved 2026-12-21), v1.22.0: «Видео-пример» — how the exercise is
-- done, as a link (no files are stored; owner question 4 on the trainer's own uploads is open).
--   * workout_template_exercises.video_url and session_exercises.video_url: an https link of at most 500
--     characters, null = none. create_session_from_template copies it into the assigned snapshot;
--     update_assigned_session / create_my_session (private.write_session_exercises) take it per exercise
--     ({ ..., "video_url": "https://…" }; blank = none; anything else = 22023).
--   * exercises.video_url (already in the schema, https only) gets the same 500-character cap
--     (NOT VALID: existing rows are not re-checked); the trainer sets it on an own exercise
--     (exercises_update_own — RLS unchanged). The app shows the workout's link, else the catalogue's.
-- Who reads it is unchanged: the session's client and active trainer (session_exercises RLS); the
-- client cannot change an assigned workout (can_edit_session). Existing table grants cover the columns.
-- Forward-only, additive.

alter table public.workout_template_exercises
  add column video_url text constraint workout_template_exercises_video_url_chk
    check (video_url ~* '^https://[^[:space:]]+$' and char_length(video_url) <= 500);
alter table public.session_exercises
  add column video_url text constraint session_exercises_video_url_chk
    check (video_url ~* '^https://[^[:space:]]+$' and char_length(video_url) <= 500);
alter table public.exercises
  add constraint exercises_video_url_len_chk check (char_length(video_url) <= 500) not valid;
comment on column public.session_exercises.video_url is
  'Round 4 item 3 (v1.22.0): the trainer''s «Видео-пример» link for this exercise (YouTube, Vimeo, Rutube, Google Drive or a direct https link).';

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
    insert into public.session_exercises (session_id, exercise_id, name, position, notes, recommendation, video_url)
    values (v_session, r.exercise_id, r.exercise_name, r.position, r.notes, r.recommendation, r.video_url)
    returning id into v_se;

    insert into public.session_sets (session_exercise_id, set_number, target_reps, target_weight_kg, duration_seconds)
    select v_se, g, r.target_reps, r.target_weight_kg, null
      from generate_series(1, r.target_sets) as g;
  end loop;

  return v_session;
end;
$$;


create or replace function private.write_session_exercises(p_session_id uuid, p_exercises jsonb, p_kept text[] default '{}')
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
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
  v_video  text;
  v_se     uuid;
  v_kept   text[] := coalesce(p_kept, '{}');
begin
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
    v_video := nullif(btrim(coalesce(v_item ->> 'video_url', '')), '');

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
    if v_video is not null and (v_video !~* '^https://[^[:space:]]+$' or char_length(v_video) > 500) then
      raise exception 'exercise %: the video link must be an https address of at most 500 characters', v_pos using errcode = '22023';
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

    insert into public.session_exercises (session_id, exercise_id, name, position, notes, recommendation, video_url)
    values (p_session_id, v_ex_id, left(v_name, 120), v_pos, v_notes, v_rec, v_video)
    returning id into v_se;

    insert into public.session_sets (session_exercise_id, set_number, target_reps, target_weight_kg)
    select v_se, g, v_reps, v_weight from generate_series(1, v_sets) as g;
  end loop;

  return v_n;
end;
$$;


-- The client may write their own workouts' rows (can_edit_session) but never the link of a workout a
-- trainer assigned: only the trainer sets it there (also through update_assigned_session).
create or replace function private.session_exercise_video_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or new.video_url is not distinct from (case when tg_op = 'UPDATE' then old.video_url end) then
    return new;
  end if;
  if exists (select 1 from public.workout_sessions s
              where s.id = new.session_id and s.source = 'trainer' and s.client_id = auth.uid()) then
    raise exception 'only the trainer sets the video link of an assigned workout' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function private.session_exercise_video_guard() from public, anon, authenticated;
create trigger session_exercises_video_guard
  before insert or update of video_url on public.session_exercises
  for each row execute function private.session_exercise_video_guard();
