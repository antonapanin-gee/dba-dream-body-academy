-- Раунд 4, этап 2, пункт 7 (owner-approved 2026-12-21), DBA-M11 part 1, v1.24.0: the trainer's week
-- calendar «Календарь».
--   * list_trainer_week(p_from, p_to): the workouts the CALLING trainer assigned (source = trainer,
--     trainer_id = the caller) to their ACTIVE clients, scheduled in the period (up to 42 days), cancelled
--     ones left out; with the client's name / avatar, the time (scheduled_at, M17), status and source.
--     SECURITY INVOKER: workout_sessions / profiles RLS still apply on top. Trainers only (42501).
--   * reschedule_assigned_session(p_session_id, p_on): «Перенести» — the trainer who assigned it (the link
--     still active) moves an assigned workout that has not been started to another day; only scheduled_on changes (the M17
--     trigger moves scheduled_at with it), the exercises and sets are not rewritten. Same refusals as
--     update_assigned_session: 42501 (not the assigning active trainer / the client's own workout), 55000 (started
--     or finished), 22023 (no date).
--   * The clients' own workouts are not shown (owner question 1 is open); no drag-and-drop, no club
--     admin view, no slots / booking (the rest of M11 is a separate stage).
-- Forward-only, additive.

create or replace function public.list_trainer_week(p_from date, p_to date)
returns table (
  id                uuid,
  client_id         uuid,
  client_name       text,
  client_avatar_url text,
  title             text,
  scheduled_on      date,
  scheduled_at      timestamptz,
  status            text,
  source            text,
  completed_at      timestamptz
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
#variable_conflict use_column
begin
  if (select auth.uid()) is null or private.current_account_role() is distinct from 'trainer' then
    raise exception 'trainers only' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 41 then
    raise exception 'a period of 1 to 42 days' using errcode = '22023';
  end if;
  return query
  select s.id, s.client_id, p.full_name, p.avatar_url, s.title, s.scheduled_on, s.scheduled_at, s.status::text, s.source::text, s.completed_at
    from public.trainer_clients tc
    join public.workout_sessions s on s.client_id = tc.client_id and s.trainer_id = tc.trainer_id
    left join public.profiles p on p.id = s.client_id
   where tc.trainer_id = (select auth.uid()) and tc.status = 'active'
     and s.source = 'trainer' and s.status <> 'cancelled'
     and s.scheduled_on between p_from and p_to
   order by s.scheduled_on, s.scheduled_at nulls last, s.created_at, s.id;
end;
$$;
revoke all on function public.list_trainer_week(date, date) from public, anon;
grant execute on function public.list_trainer_week(date, date) to authenticated;
comment on function public.list_trainer_week(date, date) is
  'DBA-M11 part 1 (раунд 4, v1.24.0): the calling trainer''s assigned workouts of active clients in a period of up to 42 days.';

create or replace function public.reschedule_assigned_session(p_session_id uuid, p_on date)
returns date
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_s record;
begin
  if (select auth.uid()) is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  -- Read without a lock first (under RLS SELECT … FOR UPDATE skips rows the caller may not update).
  -- Only the trainer who assigned it (a client may have more than one trainer), while the link is active.
  select id, client_id, trainer_id, status, source into v_s from public.workout_sessions where id = p_session_id;
  if v_s.id is null or v_s.source <> 'trainer' or v_s.trainer_id is distinct from (select auth.uid())
     or not private.is_trainer_of(v_s.client_id) then
    raise exception 'only the client''s active trainer can move this workout' using errcode = '42501';
  end if;
  if p_on is null then
    raise exception 'a day is required' using errcode = '22023';
  end if;
  perform 1 from public.workout_sessions where id = p_session_id for update;
  if v_s.status <> 'planned' or exists (
       select 1 from public.session_sets st
         join public.session_exercises se on se.id = st.session_exercise_id
        where se.session_id = p_session_id and st.is_completed) then
    raise exception 'the workout has already been started or finished' using errcode = '55000';
  end if;
  update public.workout_sessions set scheduled_on = p_on where id = p_session_id;
  return p_on;
end;
$$;
revoke all on function public.reschedule_assigned_session(uuid, date) from public, anon;
grant execute on function public.reschedule_assigned_session(uuid, date) to authenticated;
comment on function public.reschedule_assigned_session(uuid, date) is
  'DBA-M11 part 1 (раунд 4, v1.24.0): «Перенести» — the active trainer moves a not-started assigned workout to another day.';
