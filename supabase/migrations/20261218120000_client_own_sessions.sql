-- DBA-M06/M05/M04/M08 правка 2 (owner-approved 2026-12-18): the client's OWN workouts.
--   * workout_sessions.source: 'trainer' (assigned by the trainer) or 'client' (the client
--     built it). Set by a trigger from who inserts it — the client cannot fake it — and
--     never changed afterwards. Backfill: rows the client created themselves -> 'client'.
--     create_my_session leaves trainer_id empty.
--   * (б) the trainer READS the client's own workouts («создал сам») but cannot change
--     them: private.can_edit_session() = the client, or an active trainer only for
--     source = 'trainer'. It guards the write policies of workout_sessions,
--     session_exercises and session_sets (reading is unchanged: the trainer sees all).
--   * create_my_session(p_title, p_scheduled_on, p_exercises): a client creates a
--     workout on a date (also «Повторить» — the app pre-fills the constructor).
--   * update_assigned_session: the trainer edits only 'trainer' workouts; the client
--     edits only their own 'client' workouts; both only while planned without ticks.
--   * get_trainee_progress: 'source' in upcoming / recent, 'completed_self' per week (г:
--     one shared progress — all of the client's workouts count, as before).
-- Exercise rows are written by one helper, private.write_session_exercises, shared by
-- create_my_session and update_assigned_session (same checks and messages as before).

-- ---------------------------------------------------------------------------
-- 1. source
alter table public.workout_sessions
  add column source text not null default 'trainer' check (source in ('trainer', 'client'));
comment on column public.workout_sessions.source is
  'DBA-M06 (правка 2): who made the workout — trainer (assigned) or client (own). Set on insert by a trigger, immutable.';

update public.workout_sessions set source = 'client'
 where created_by is not null and created_by = client_id;

create or replace function private.workout_session_source()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    -- Without a user (service role, seed) the given value stays.
    if auth.uid() is not null then
      new.source := case when auth.uid() = new.client_id then 'client' else 'trainer' end;
    end if;
  elsif new.source is distinct from old.source then
    raise exception 'the source of a workout cannot be changed' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function private.workout_session_source() from public, anon, authenticated;

create trigger workout_sessions_source
  before insert or update of source on public.workout_sessions
  for each row execute function private.workout_session_source();

-- ---------------------------------------------------------------------------
-- 2. who may change a workout: the client always (own); an active trainer only
--    the workouts they (or another trainer) assigned.
create or replace function private.can_edit_session(p_session_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.workout_sessions s
     where s.id = p_session_id
       and (s.client_id = auth.uid() or (s.source = 'trainer' and private.is_trainer_of(s.client_id))));
$$;

create or replace function private.can_edit_session_exercise(p_session_exercise_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.session_exercises se
      join public.workout_sessions s on s.id = se.session_id
     where se.id = p_session_exercise_id
       and (s.client_id = auth.uid() or (s.source = 'trainer' and private.is_trainer_of(s.client_id))));
$$;
grant execute on function private.can_edit_session(uuid), private.can_edit_session_exercise(uuid)
  to authenticated, service_role;

drop policy workout_sessions_update on public.workout_sessions;
create policy workout_sessions_update on public.workout_sessions
  for update to authenticated
  using (client_id = (select auth.uid()) or (source = 'trainer' and private.is_trainer_of(client_id)))
  with check (client_id = (select auth.uid()) or (source = 'trainer' and private.is_trainer_of(client_id)));
drop policy workout_sessions_delete on public.workout_sessions;
create policy workout_sessions_delete on public.workout_sessions
  for delete to authenticated
  using (
    status in ('planned', 'cancelled')
    and (client_id = (select auth.uid()) and source = 'client'
         or (source = 'trainer' and (created_by = (select auth.uid()) or private.is_trainer_of(client_id))))
  );

drop policy session_exercises_insert on public.session_exercises;
drop policy session_exercises_update on public.session_exercises;
drop policy session_exercises_delete on public.session_exercises;
create policy session_exercises_insert on public.session_exercises
  for insert to authenticated with check (private.can_edit_session(session_id));
create policy session_exercises_update on public.session_exercises
  for update to authenticated
  using (private.can_edit_session(session_id)) with check (private.can_edit_session(session_id));
create policy session_exercises_delete on public.session_exercises
  for delete to authenticated using (private.can_edit_session(session_id));

drop policy session_sets_insert on public.session_sets;
drop policy session_sets_update on public.session_sets;
drop policy session_sets_delete on public.session_sets;
create policy session_sets_insert on public.session_sets
  for insert to authenticated with check (private.can_edit_session_exercise(session_exercise_id));
create policy session_sets_update on public.session_sets
  for update to authenticated
  using (private.can_edit_session_exercise(session_exercise_id))
  with check (private.can_edit_session_exercise(session_exercise_id));
create policy session_sets_delete on public.session_sets
  for delete to authenticated using (private.can_edit_session_exercise(session_exercise_id));

-- ---------------------------------------------------------------------------
-- 3. exercise rows of a workout (shared by create_my_session / update_assigned_session)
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

  return v_n;
end;
$$;
grant execute on function private.write_session_exercises(uuid, jsonb, text[]) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. the client creates their own workout on a date
create or replace function public.create_my_session(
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
  v_title text := regexp_replace(btrim(coalesce(p_title, '')), '\s+', ' ', 'g');
  v_id    uuid;
  v_n     integer;
begin
  if v_uid is null or private.current_account_role() is distinct from 'client' then
    raise exception 'only a client can create their own workout' using errcode = '42501';
  end if;
  if char_length(v_title) not between 1 and 120 then
    raise exception 'title must be 1..120 characters' using errcode = '22023';
  end if;
  insert into public.workout_sessions (client_id, trainer_id, title, scheduled_on, status)
  values (v_uid, null, v_title, p_scheduled_on, 'planned')
  returning id into v_id;
  v_n := private.write_session_exercises(v_id, p_exercises);
  return jsonb_build_object('session_id', v_id, 'title', v_title, 'exercises', v_n);
end;
$$;
revoke all on function public.create_my_session(text, date, jsonb) from public, anon;
grant execute on function public.create_my_session(text, date, jsonb) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. edit a planned workout: the trainer — workouts they assigned; the client — own ones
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

  select id, client_id, status, source into v_s
    from public.workout_sessions where id = p_session_id
    for update;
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

-- ---------------------------------------------------------------------------
-- 6. progress: source of every listed workout, own workouts per week
create or replace function public.get_trainee_progress(p_client_id uuid)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_week0 date := date_trunc('week', current_date)::date;
  v_weight jsonb;
  v_upcoming jsonb;
  v_recent jsonb;
  v_weeks jsonb;
  v_working jsonb;
  v_default_exercise uuid;
  v_streak integer := 0;
  v_week date;
  v_last_activity timestamptz;
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  if not (p_client_id = auth.uid() or private.is_trainer_of(p_client_id)) then
    raise exception 'only the client or their active trainer can see the progress'
      using errcode = '42501';
  end if;

  -- Weight history: the newest 12 points, oldest first.
  select coalesce(jsonb_agg(jsonb_build_object(
           'measured_at', t.measured_at, 'weight_kg', t.weight_kg)
           order by t.measured_at), '[]'::jsonb)
    into v_weight
    from (select measured_at, weight_kg from public.body_measurements
           where client_id = p_client_id
           order by measured_at desc limit 12) t;

  -- Upcoming: planned / in progress, nearest first (unscheduled last).
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', t.id, 'title', t.title, 'scheduled_on', t.scheduled_on,
           'status', t.status, 'source', t.source) order by t.ord), '[]'::jsonb)
    into v_upcoming
    from (select id, title, scheduled_on, status, source,
                 row_number() over (order by scheduled_on asc nulls last, created_at) as ord
            from public.workout_sessions
           where client_id = p_client_id
             and status in ('planned', 'in_progress')
             and (scheduled_on is null or scheduled_on >= current_date - 1)
           order by scheduled_on asc nulls last, created_at
           limit 20) t;

  -- Recently finished: completed / skipped, newest first.
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', t.id, 'title', t.title, 'scheduled_on', t.scheduled_on,
           'completed_at', t.completed_at, 'status', t.status,
           'perceived_effort', t.perceived_effort, 'source', t.source) order by t.ord), '[]'::jsonb)
    into v_recent
    from (select id, title, scheduled_on, completed_at, status, perceived_effort, source,
                 row_number() over (order by coalesce(completed_at, scheduled_on::timestamp, created_at) desc) as ord
            from public.workout_sessions
           where client_id = p_client_id
             and status in ('completed', 'skipped')
           order by coalesce(completed_at, scheduled_on::timestamp, created_at) desc
           limit 10) t;

  -- The 12-week strip + tonnage (zero weeks included).
  select coalesce(jsonb_agg(jsonb_build_object(
           'week_start', w.week_start,
           'scheduled', w.scheduled,
           'completed', w.completed,
           'completed_self', w.completed_self,
           'tonnage_kg', w.tonnage_kg,
           'is_current', w.week_start = v_week0)
           order by w.week_start), '[]'::jsonb)
    into v_weeks
    from (
      select (v_week0 - (11 - g.i) * 7) as week_start,
             (select count(*) from public.workout_sessions s
               where s.client_id = p_client_id and s.status <> 'cancelled'
                 and date_trunc('week', coalesce(s.scheduled_on, s.completed_at::date))::date = (v_week0 - (11 - g.i) * 7)) as scheduled,
             (select count(*) from public.workout_sessions s
               where s.client_id = p_client_id and s.status = 'completed'
                 and date_trunc('week', coalesce(s.scheduled_on, s.completed_at::date))::date = (v_week0 - (11 - g.i) * 7)) as completed,
             (select count(*) from public.workout_sessions s
               where s.client_id = p_client_id and s.status = 'completed' and s.source = 'client'
                 and date_trunc('week', coalesce(s.scheduled_on, s.completed_at::date))::date = (v_week0 - (11 - g.i) * 7)) as completed_self,
             (select coalesce(sum(ss.reps * ss.weight_kg), 0)
                from public.workout_sessions s
                join public.session_exercises se on se.session_id = s.id
                join public.session_sets ss on ss.session_exercise_id = se.id
               where s.client_id = p_client_id and s.status = 'completed'
                 and ss.is_completed and ss.reps is not null and ss.weight_kg is not null
                 and date_trunc('week', coalesce(s.scheduled_on, s.completed_at::date))::date = (v_week0 - (11 - g.i) * 7)) as tonnage_kg
        from generate_series(0, 11) as g(i)
    ) w;

  -- Working weights: top-5 exercises by completed-session count.
  select coalesce(jsonb_agg(jsonb_build_object(
           'exercise_id', t.exercise_id, 'name', t.name, 'points', t.points)
           order by t.sessions desc, t.name), '[]'::jsonb),
         (array_agg(t.exercise_id order by t.sessions desc, t.name))[1]
    into v_working, v_default_exercise
    from (
      select e.exercise_id, e.name, e.sessions,
             (select coalesce(jsonb_agg(jsonb_build_object(
                       'session_id', p.session_id, 'on', p.on_date,
                       'max_weight_kg', p.max_weight) order by p.on_date), '[]'::jsonb)
                from (select se2.session_id,
                             coalesce(s2.scheduled_on, s2.completed_at::date) as on_date,
                             max(ss2.weight_kg) as max_weight
                        from public.session_exercises se2
                        join public.workout_sessions s2 on s2.id = se2.session_id
                        join public.session_sets ss2 on ss2.session_exercise_id = se2.id
                       where se2.exercise_id = e.exercise_id
                         and s2.client_id = p_client_id and s2.status = 'completed'
                         and ss2.is_completed and ss2.weight_kg is not null
                       group by se2.session_id, coalesce(s2.scheduled_on, s2.completed_at::date)
                       order by coalesce(s2.scheduled_on, s2.completed_at::date) desc
                       limit 8) p) as points
        from (select se.exercise_id, se.name, count(distinct se.session_id) as sessions
                from public.session_exercises se
                join public.workout_sessions s on s.id = se.session_id
               where s.client_id = p_client_id and s.status = 'completed'
                 and se.exercise_id is not null
               group by se.exercise_id, se.name
               order by count(distinct se.session_id) desc, se.name
               limit 5) e
    ) t;

  -- Soft streak: consecutive completed weeks, from the current week — or
  -- from the previous one while the current week has no completion yet.
  v_week := v_week0;
  if not exists (select 1 from public.workout_sessions s
                  where s.client_id = p_client_id and s.status = 'completed'
                    and date_trunc('week', coalesce(s.scheduled_on, s.completed_at::date))::date = v_week) then
    v_week := v_week - 7;
  end if;
  while exists (select 1 from public.workout_sessions s
                 where s.client_id = p_client_id and s.status = 'completed'
                   and date_trunc('week', coalesce(s.scheduled_on, s.completed_at::date))::date = v_week) loop
    v_streak := v_streak + 1;
    v_week := v_week - 7;
  end loop;

  select max(coalesce(completed_at, started_at)) into v_last_activity
    from public.workout_sessions
   where client_id = p_client_id and status in ('completed', 'in_progress');

  return jsonb_build_object(
    'client_id', p_client_id,
    'weight', v_weight,
    'upcoming', v_upcoming,
    'recent', v_recent,
    'weeks', v_weeks,
    'working_weights', jsonb_build_object(
      'default_exercise_id', v_default_exercise,
      'exercises', coalesce(v_working, '[]'::jsonb)),
    'streak_weeks', v_streak,
    'last_activity_at', v_last_activity);
end;
$$;
