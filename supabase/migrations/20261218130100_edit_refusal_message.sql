-- DBA-M06 правка 2 fix (found by the live check of PR #52, 2026-12-18): a trainer who
-- calls update_assigned_session on a client's OWN workout was refused with the generic
-- «only the client's active trainer can edit this workout» instead of «the client
-- created this workout — only they can edit it». Cause: the row was read with
-- SELECT … FOR UPDATE, and under RLS that skips rows the caller may not update (the
-- trainer may not update a source = client workout), so the function saw no row.
-- Fix: read without a lock, check who may edit, then lock. Same checks, same codes.
-- Forward-only: replaces the function from 20261218120000.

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
  v_uid   uuid := auth.uid();
  v_s     record;
  v_title text := regexp_replace(btrim(coalesce(p_title, '')), '\s+', ' ', 'g');
  v_n     integer;
  v_kept  text[];
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  -- Read first WITHOUT a lock: under RLS a SELECT … FOR UPDATE skips rows the caller may
  -- not update, so a trainer would get the generic refusal instead of «the client created
  -- this workout». The lock is taken once the caller is known to be allowed.
  select id, client_id, status, source into v_s
    from public.workout_sessions where id = p_session_id;
  if v_s.id is null then
    raise exception 'only the client''s active trainer can edit this workout' using errcode = '42501';
  end if;
  if v_s.source = 'client' then
    if v_s.client_id <> v_uid then
      raise exception 'the client created this workout — only they can edit it' using errcode = '42501';
    end if;
  elsif not private.is_trainer_of(v_s.client_id) then
    raise exception 'only the client''s active trainer can edit this workout' using errcode = '42501';
  end if;
  perform 1 from public.workout_sessions where id = p_session_id for update;
  if v_s.status <> 'planned' then
    raise exception 'the workout has already been started or finished' using errcode = '55000';
  end if;
  if exists (select 1 from public.session_sets st
               join public.session_exercises se on se.id = st.session_exercise_id
              where se.session_id = p_session_id and st.is_completed) then
    raise exception 'the workout has already been started or finished' using errcode = '55000';
  end if;
  if char_length(v_title) not between 1 and 120 then
    raise exception 'title must be 1..120 characters' using errcode = '22023';
  end if;
  if p_exercises is null or jsonb_typeof(p_exercises) <> 'array' or jsonb_array_length(p_exercises) = 0 then
    raise exception 'no exercises' using errcode = '22023';
  end if;

  update public.workout_sessions
     set title = v_title, scheduled_on = p_scheduled_on
   where id = p_session_id;

  -- Old snapshot rows go (sets cascade); keep the names of rows whose catalogue
  -- exercise is gone, so an unchanged row may be saved again.
  select coalesce(array_agg(lower(btrim(name))), '{}') into v_kept
    from public.session_exercises
   where session_id = p_session_id and exercise_id is null;
  delete from public.session_exercises where session_id = p_session_id;
  v_n := private.write_session_exercises(p_session_id, p_exercises, v_kept);

  return jsonb_build_object('session_id', p_session_id, 'title', v_title, 'exercises', v_n);
end;
$$;
