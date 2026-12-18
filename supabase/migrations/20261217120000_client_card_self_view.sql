-- DBA-M04/M08 bug fix (owner-approved 2026-12-17): the client's own card.
--
-- The bug: after the questionnaire a newly registered client landed on
-- #/client, whose screen was the old localStorage prototype hard-wired to the
-- seed client «Алексей» (package 8, «День 1 · Ноги и спина», KBJU 2200,
-- static weekly history). The card now reads the signed-in client's OWN data
-- from Supabase, which needs two things here:
--
-- 1. public.get_trainee_progress(p_client_id) also answers the client for
--    THEMSELVES (p_client_id = auth.uid()). The body is unchanged from
--    20261217091000 except the access check; it stays SECURITY INVOKER, so
--    every read still passes the tables' own RLS (the client already reads
--    their own workout_sessions / session_* / body_measurements rows).
--    Another client, a former trainer and anon still get 42501 / 28000.
--
-- 2. profiles.trainer_details — the trainer's public card fields that have
--    no column yet (specialisation, social links, contact, where they work,
--    credentials). The client opens their trainer's card from the header
--    «Тренер: <имя>». Visibility follows the existing profiles_select policy
--    (private.can_view_profile: trainer profiles are visible to signed-in
--    users); only the owner can update it (profiles_update_own).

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
           'status', t.status) order by t.ord), '[]'::jsonb)
    into v_upcoming
    from (select id, title, scheduled_on, status,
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
           'perceived_effort', t.perceived_effort) order by t.ord), '[]'::jsonb)
    into v_recent
    from (select id, title, scheduled_on, completed_at, status, perceived_effort,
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

revoke execute on function public.get_trainee_progress(uuid) from public, anon;
grant execute on function public.get_trainee_progress(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- profiles.trainer_details (DBA-M03 trainer card, shown to clients in M04).
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column trainer_details jsonb not null default '{}'::jsonb;

alter table public.profiles
  add constraint profiles_trainer_details_chk
  check (jsonb_typeof(trainer_details) = 'object' and pg_column_size(trainer_details) <= 4000);

comment on column public.profiles.trainer_details is
  'DBA-M03/M04: public trainer card fields {info, social, contact, work, credentials}; edited by the trainer on #/trainer, read by clients on #/trainers/<id>.';

grant update (trainer_details) on public.profiles to authenticated;
