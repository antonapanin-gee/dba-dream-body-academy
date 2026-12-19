-- Раунд 2, правка 5 (owner-approved 2026-12-19), DBA-M06: «Мои тренировки» marks a planned
-- workout whose date has passed as «просрочена» — so `upcoming` keeps planned / in-progress
-- workouts of the last 30 days too (before: from yesterday on; older ones vanished from both
-- lists), nearest first, up to 30 rows. [ASSUMPTION] a planned workout older than 30 days is
-- abandoned and no longer listed. Same signature and access rule; the other sections are those
-- of 20261219100000. Forward-only.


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

  -- Upcoming: planned / in progress, nearest first (unscheduled last); overdue ones of the last
  -- 30 days included (правка 5: the list marks them «просрочена»).
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', t.id, 'title', t.title, 'scheduled_on', t.scheduled_on,
           'status', t.status, 'source', t.source) order by t.ord), '[]'::jsonb)
    into v_upcoming
    from (select id, title, scheduled_on, status, source,
                 row_number() over (order by scheduled_on asc nulls last, created_at) as ord
            from public.workout_sessions
           where client_id = p_client_id
             and status in ('planned', 'in_progress')
             and (scheduled_on is null or scheduled_on >= current_date - 30)
           order by scheduled_on asc nulls last, created_at
           limit 30) t;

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

  -- The week strip + tonnage (раунд 2, правка 2): the CURRENT week in the middle — 5 weeks back,
  -- the current one, 5 weeks ahead (future weeks show what is planned). Zero weeks included.
  select coalesce(jsonb_agg(jsonb_build_object(
           'week_start', w.week_start,
           'scheduled', w.scheduled,
           'completed', w.completed,
           'completed_self', w.completed_self,
           'tonnage_kg', w.tonnage_kg,
           'is_current', w.week_start = v_week0,
           'is_future', w.week_start > v_week0)
           order by w.week_start), '[]'::jsonb)
    into v_weeks
    from (
      select (v_week0 + g.i * 7) as week_start,
             (select count(*) from public.workout_sessions s
               where s.client_id = p_client_id and s.status <> 'cancelled'
                 and date_trunc('week', coalesce(s.scheduled_on, s.completed_at::date))::date = (v_week0 + g.i * 7)) as scheduled,
             (select count(*) from public.workout_sessions s
               where s.client_id = p_client_id and s.status = 'completed'
                 and date_trunc('week', coalesce(s.scheduled_on, s.completed_at::date))::date = (v_week0 + g.i * 7)) as completed,
             (select count(*) from public.workout_sessions s
               where s.client_id = p_client_id and s.status = 'completed' and s.source = 'client'
                 and date_trunc('week', coalesce(s.scheduled_on, s.completed_at::date))::date = (v_week0 + g.i * 7)) as completed_self,
             (select coalesce(sum(ss.reps * ss.weight_kg), 0)
                from public.workout_sessions s
                join public.session_exercises se on se.session_id = s.id
                join public.session_sets ss on ss.session_exercise_id = se.id
               where s.client_id = p_client_id and s.status = 'completed'
                 and ss.is_completed and ss.reps is not null and ss.weight_kg is not null
                 and date_trunc('week', coalesce(s.scheduled_on, s.completed_at::date))::date = (v_week0 + g.i * 7)) as tonnage_kg
        from generate_series(-5, 5) as g(i)
    ) w;

  -- Working weights (раунд 2, правка 1): EVERY exercise the client actually performed — at least
  -- one completed set in a completed workout — freshest first. Per exercise: the last execution
  -- (completed sets × top weight), the trainer's plan (the latest trainer-assigned workout with
  -- this exercise up to that date: sets × target weight), the last 3 executions and up to 12
  -- chart points (oldest first; `points` keeps its old shape, `default_exercise_id` stays).
  with execs as (
    select se.exercise_id, se.session_id,
           coalesce(s.scheduled_on, s.completed_at::date) as on_date, s.completed_at,
           count(*) filter (where ss.is_completed) as sets_done,
           max(ss.weight_kg) filter (where ss.is_completed) as top_weight,
           (array_agg(ss.reps order by ss.weight_kg desc nulls last, ss.set_number)
              filter (where ss.is_completed))[1] as top_reps
      from public.session_exercises se
      join public.workout_sessions s on s.id = se.session_id
      join public.session_sets ss on ss.session_exercise_id = se.id
     where s.client_id = p_client_id and s.status = 'completed' and se.exercise_id is not null
     group by se.exercise_id, se.session_id, coalesce(s.scheduled_on, s.completed_at::date), s.completed_at
    having count(*) filter (where ss.is_completed) > 0
  ), ranked as (
    select x.*, row_number() over (partition by x.exercise_id
                                   order by x.on_date desc, x.completed_at desc nulls last) as rn
      from execs x
  ), ex as (
    select r.exercise_id, max(r.on_date) as last_on, count(*) as sessions
      from ranked r
     group by r.exercise_id
     order by max(r.on_date) desc
     limit 60
  ), items as (
    select ex.exercise_id, ex.last_on, ex.sessions,
           (select se.name from public.session_exercises se
             where se.session_id = l.session_id and se.exercise_id = ex.exercise_id
             order by se.position limit 1) as name,
           jsonb_build_object('session_id', l.session_id, 'on', l.on_date, 'sets', l.sets_done,
                              'weight_kg', l.top_weight, 'reps', l.top_reps) as last,
           (select jsonb_build_object('session_id', p.id, 'on', p.on_date, 'sets', p.sets,
                                      'weight_kg', p.weight_kg, 'reps', p.reps)
              from (select ps.id, coalesce(ps.scheduled_on, ps.completed_at::date, ps.created_at::date) as on_date,
                           count(pst.id) as sets, max(pst.target_weight_kg) as weight_kg, max(pst.target_reps) as reps,
                           ps.created_at
                      from public.workout_sessions ps
                      join public.session_exercises pse on pse.session_id = ps.id and pse.exercise_id = ex.exercise_id
                      left join public.session_sets pst on pst.session_exercise_id = pse.id
                     where ps.client_id = p_client_id and ps.source = 'trainer' and ps.status <> 'cancelled'
                       and coalesce(ps.scheduled_on, ps.completed_at::date, ps.created_at::date) <= ex.last_on
                     group by ps.id
                     order by 2 desc, ps.created_at desc
                     limit 1) p
             where p.sets > 0 or p.weight_kg is not null) as plan,
           (select coalesce(jsonb_agg(jsonb_build_object('session_id', h.session_id, 'on', h.on_date,
                                                         'sets', h.sets_done, 'weight_kg', h.top_weight)
                                      order by h.rn), '[]'::jsonb)
              from ranked h where h.exercise_id = ex.exercise_id and h.rn <= 3) as history,
           (select coalesce(jsonb_agg(jsonb_build_object('session_id', q.session_id, 'on', q.on_date,
                                                         'max_weight_kg', q.top_weight)
                                      order by q.rn desc), '[]'::jsonb)
              from ranked q where q.exercise_id = ex.exercise_id and q.rn <= 12 and q.top_weight is not null) as points
      from ex
      join ranked l on l.exercise_id = ex.exercise_id and l.rn = 1
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'exercise_id', i.exercise_id, 'name', i.name, 'last_on', i.last_on, 'sessions', i.sessions,
           'last', i.last, 'plan', i.plan, 'history', i.history, 'points', i.points)
           order by i.last_on desc, i.name), '[]'::jsonb),
         (array_agg(i.exercise_id order by i.last_on desc, i.name))[1]
    into v_working, v_default_exercise
    from items i;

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
