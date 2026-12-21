-- Раунд 4, этап 1 (owner-approved 2026-12-21), DBA-M04/M08: «Мои подопечные» sorted by the last
-- activity, inactive clients marked (the 7-day threshold is a constant of the page).
--
--   * list_my_clients_activity() → (client_id, last_activity_at) for every ACTIVE client of the
--     calling trainer. Last activity = the latest of «finished / started a workout» (the definition
--     of «Последняя активность» on the client card, get_trainee_progress) and «ticked a set»
--     (session_sets.completed_at) — a client who trains but has not pressed «Завершить» yet is
--     active too. null = no activity at all.
--   * SECURITY INVOKER: RLS of trainer_clients / workout_sessions / session_sets limits it to the
--     trainer's own links and their active clients' workouts; a client or another trainer gets
--     only their own (none). One call instead of one get_trainee_progress per client.
-- Who sees what is unchanged. Forward-only, additive (a new function only).

create or replace function public.list_my_clients_activity()
returns table (client_id uuid, last_activity_at timestamptz)
language sql
stable
security invoker
set search_path = ''
as $$
  select tc.client_id,
         greatest(
           (select max(coalesce(s.completed_at, s.started_at))
              from public.workout_sessions s
             where s.client_id = tc.client_id and s.status in ('completed', 'in_progress')),
           (select max(st.completed_at)
              from public.workout_sessions s
              join public.session_exercises se on se.session_id = s.id
              join public.session_sets st on st.session_exercise_id = se.id
             where s.client_id = tc.client_id and st.is_completed)
         ) as last_activity_at
    from public.trainer_clients tc
   where tc.trainer_id = (select auth.uid()) and tc.status = 'active';
$$;

comment on function public.list_my_clients_activity() is
  'DBA-M04/M08 (раунд 4): the last activity of each active client of the calling trainer — «Мои подопечные» sort and the «Неактивен» mark.';

revoke all on function public.list_my_clients_activity() from public, anon;
grant execute on function public.list_my_clients_activity() to authenticated, service_role;
