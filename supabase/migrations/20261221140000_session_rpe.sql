-- Раунд 4, этап 1 (owner-approved 2026-12-21), DBA-M06: how hard it was (RPE).
--
--   * complete_my_session gets p_effort integer default null — the whole workout's RPE 1..10,
--     written to the existing workout_sessions.perceived_effort in the same transaction.
--     Optional: the older page calls it with five named arguments and keeps working. The old
--     signature is dropped and the new one created here, so there is no ambiguous overload.
--   * get_last_exercise_fact also returns the RPE of each set (session_sets.rpe, which the client
--     now sets on the exercise screen under the existing RLS) — the «Было 8 × 37,5 кг · RPE 8»
--     line under each set. Same signature, same choice of the previous workout, SECURITY INVOKER.
-- Who sees what is unchanged: the client and their active trainers (RLS of workout_sessions /
-- session_sets). Forward-only, additive (no table changes).

drop function if exists public.complete_my_session(uuid, integer, integer, text, text);

create function public.complete_my_session(
  p_session_id uuid,
  p_energy     integer,
  p_fatigue    integer,
  p_next_load  text,
  p_notes      text default null,
  p_effort     integer default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid   uuid := auth.uid();
  v_s     record;
  v_notes text := nullif(btrim(coalesce(p_notes, '')), '');
  v_done  integer;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  select id, client_id, status into v_s from public.workout_sessions where id = p_session_id for update;
  if v_s.id is null or v_s.client_id <> v_uid then
    raise exception 'only the client can finish their workout' using errcode = '42501';
  end if;
  if v_s.status not in ('planned', 'in_progress') then
    raise exception 'this workout is already finished' using errcode = '55000';
  end if;
  if p_energy is null or p_energy not between 1 and 5 then
    raise exception 'energy must be 1..5' using errcode = '22023';
  end if;
  if p_fatigue is null or p_fatigue not between 1 and 5 then
    raise exception 'fatigue must be 1..5' using errcode = '22023';
  end if;
  if p_next_load is null or p_next_load not in ('easier', 'same', 'harder') then
    raise exception 'next_load must be easier, same or harder' using errcode = '22023';
  end if;
  if p_effort is not null and p_effort not between 1 and 10 then
    raise exception 'effort (RPE) must be 1..10' using errcode = '22023';
  end if;
  if v_notes is not null and char_length(v_notes) > 2000 then
    raise exception 'comment must be at most 2000 characters' using errcode = '22023';
  end if;
  select count(*) into v_done
    from public.session_sets st join public.session_exercises se on se.id = st.session_exercise_id
   where se.session_id = p_session_id and st.is_completed;
  if v_done = 0 then
    raise exception 'mark at least one set before finishing' using errcode = '22023';
  end if;

  update public.workout_sessions
     set status = 'completed', energy_level = p_energy, fatigue_level = p_fatigue,
         next_load = p_next_load, client_notes = v_notes, perceived_effort = p_effort
   where id = p_session_id;
  -- An exercise counts as done when all of its sets are.
  update public.session_exercises se
     set is_completed = not exists (select 1 from public.session_sets st where st.session_exercise_id = se.id and not st.is_completed)
   where se.session_id = p_session_id;

  return jsonb_build_object('session_id', p_session_id, 'status', 'completed', 'completed_sets', v_done);
end;
$$;

revoke all on function public.complete_my_session(uuid, integer, integer, text, text, integer) from public, anon;
grant execute on function public.complete_my_session(uuid, integer, integer, text, text, integer) to authenticated, service_role;

-- «В прошлый раз» / «Было …»: the previous workout's sets, now with RPE.
create or replace function public.get_last_exercise_fact(p_session_exercise_id uuid)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with cur as (
    select se.exercise_id, s.client_id, s.id as session_id
      from public.session_exercises se
      join public.workout_sessions s on s.id = se.session_id
     where se.id = p_session_exercise_id and se.exercise_id is not null
  ), prev as (
    select se.id, s.scheduled_on, coalesce(s.completed_at, max(st.completed_at)) as done_at
      from cur
      join public.workout_sessions s on s.client_id = cur.client_id and s.id <> cur.session_id
      join public.session_exercises se on se.session_id = s.id and se.exercise_id = cur.exercise_id
      join public.session_sets st on st.session_exercise_id = se.id and st.is_completed
     group by se.id, s.scheduled_on, s.completed_at
     order by coalesce(s.completed_at, max(st.completed_at)) desc
     limit 1
  )
  select jsonb_build_object(
           'on', coalesce(prev.scheduled_on, prev.done_at::date),
           'done_at', prev.done_at,
           'sets', (select coalesce(jsonb_agg(jsonb_build_object('set_number', st.set_number, 'reps', st.reps,
                                                                 'weight_kg', st.weight_kg, 'rpe', st.rpe)
                                              order by st.set_number), '[]'::jsonb)
                      from public.session_sets st where st.session_exercise_id = prev.id and st.is_completed))
    from prev;
$$;

revoke all on function public.get_last_exercise_fact(uuid) from public, anon;
grant execute on function public.get_last_exercise_fact(uuid) to authenticated, service_role;
