-- DBA-M06/M08/M12 правка 3 + правка 2 (owner-approved 2026-12-18): the client runs a
-- workout — opens each exercise, logs the fact per set (session_sets, written as each
-- set is ticked, under the existing RLS), finishes with the post-workout questionnaire
-- and the trainer is notified.
--
--   * workout_sessions.energy_level 1..5, fatigue_level 1..5, next_load
--     ('easier' / 'same' / 'harder'); the comment is the existing client_notes;
--   * complete_my_session(...) — only the session's client, only planned /
--     in_progress, at least one completed set; one transaction;
--   * get_last_exercise_fact(p_session_exercise_id) — «В прошлый раз»: the fact of
--     the latest OTHER session of the same client in which this catalogue exercise
--     has completed sets (SECURITY INVOKER: RLS limits it to the client and their
--     active trainers);
--   * notifications kind 'workout_completed' — one row per active trainer of the
--     client when a session becomes completed (trigger, SECURITY DEFINER: nobody
--     has INSERT on notifications). The e-mail digest still sends chat only.
-- Forward-only.

alter table public.workout_sessions
  add column energy_level  smallint check (energy_level between 1 and 5),
  add column fatigue_level smallint check (fatigue_level between 1 and 5),
  add column next_load     text check (next_load in ('easier', 'same', 'harder'));
comment on column public.workout_sessions.energy_level is 'DBA-M06: post-workout questionnaire — energy 1..5 (client).';
comment on column public.workout_sessions.fatigue_level is 'DBA-M06: post-workout questionnaire — fatigue 1..5 (client).';
comment on column public.workout_sessions.next_load is 'DBA-M06: post-workout questionnaire — next time: easier / same / harder.';

-- ---------------------------------------------------------------------------
-- Finish a workout with the questionnaire.
-- ---------------------------------------------------------------------------
create or replace function public.complete_my_session(
  p_session_id uuid,
  p_energy     integer,
  p_fatigue    integer,
  p_next_load  text,
  p_notes      text default null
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
         next_load = p_next_load, client_notes = v_notes
   where id = p_session_id;
  -- An exercise counts as done when all of its sets are.
  update public.session_exercises se
     set is_completed = not exists (select 1 from public.session_sets st where st.session_exercise_id = se.id and not st.is_completed)
   where se.session_id = p_session_id;

  return jsonb_build_object('session_id', p_session_id, 'status', 'completed', 'completed_sets', v_done);
end;
$$;

revoke all on function public.complete_my_session(uuid, integer, integer, text, text) from public, anon;
grant execute on function public.complete_my_session(uuid, integer, integer, text, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- «В прошлый раз» on the exercise screen.
-- ---------------------------------------------------------------------------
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
           'sets', (select coalesce(jsonb_agg(jsonb_build_object('set_number', st.set_number, 'reps', st.reps, 'weight_kg', st.weight_kg)
                                              order by st.set_number), '[]'::jsonb)
                      from public.session_sets st where st.session_exercise_id = prev.id and st.is_completed))
    from prev;
$$;

revoke all on function public.get_last_exercise_fact(uuid) from public, anon;
grant execute on function public.get_last_exercise_fact(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- The trainer is notified when the client finishes a workout.
-- ---------------------------------------------------------------------------
alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('message', 'voice_message', 'assigned_workout', 'workout_completed'));
alter table public.notifications drop constraint notifications_payload_chk;
alter table public.notifications add constraint notifications_payload_chk check (
  (kind in ('message', 'voice_message') and conversation_id is not null and message_id is not null)
  or (kind in ('assigned_workout', 'workout_completed') and workout_session_id is not null));
-- One «finished» notification per session per trainer.
create unique index notifications_workout_completed_uidx
  on public.notifications (workout_session_id, user_id) where kind = 'workout_completed';

create or replace function private.notify_workout_completed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'completed' and old.status is distinct from 'completed' then
    insert into public.notifications (user_id, kind, workout_session_id)
    select tc.trainer_id, 'workout_completed', new.id
      from public.trainer_clients tc
     where tc.client_id = new.client_id and tc.status = 'active'
    on conflict do nothing;
  end if;
  return new;
end;
$$;

create trigger workout_sessions_notify_completed after update of status on public.workout_sessions
  for each row execute function private.notify_workout_completed();

revoke execute on function private.notify_workout_completed() from public, anon, authenticated;
grant execute on function private.notify_workout_completed() to service_role;
