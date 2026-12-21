-- Раунд 4, этап 2, пункт 2 (owner-approved 2026-12-21), DBA-M20: the trainer's queue «Ждут разбора».
--
--   * workout_sessions.reviewed_at / reviewed_by: when and by whom the trainer marked a finished
--     workout «Разобрано» (null = not reviewed). Nobody writes them directly (a trigger refuses it
--     for the authenticated / anon roles); only mark_reviewed() does.
--   * mark_reviewed(p_kind, p_id): only an ACTIVE trainer of the client, only a finished workout;
--     a repeated mark is no error and keeps the first time. It also marks the trainer's
--     «клиент выполнил тренировку» notification of that workout read. p_kind is 'workout' now;
--     check-ins (п. 4) and client videos (п. 3) join later with the same call.
--   * list_review_queue(p_kind, p_limit): SECURITY INVOKER — finished, not reviewed workouts that
--     the caller assigned (source = 'trainer') to their active clients, finished after the queue
--     was switched on (private.review_queue_settings.starts_at = this migration; old workouts do
--     not flood the list), oldest first, with a short summary and total_count for the menu.
--     Rows have the shape {kind, id, client_id, …, submitted_at, summary jsonb} so check-ins and
--     videos can be added with union all.
-- Open owner questions (files/round4-stage2-subplan.md, п. 2) — built as the sub-plan's narrow
-- variant: the client's own workouts (source = 'client') are not in the queue; no review comment;
-- the client UI does not show the mark; club admins do not see the queue.
-- Who sees what otherwise is unchanged (the client can read reviewed_at of their own row, as the
-- whole row). Forward-only, additive.

-- ---------------------------------------------------------------------------
-- 1. Columns.
alter table public.workout_sessions
  add column reviewed_at timestamptz,
  add column reviewed_by uuid references public.profiles (id) on delete set null;
comment on column public.workout_sessions.reviewed_at is
  'DBA-M20 (раунд 4): the trainer marked the finished workout «Разобрано» (mark_reviewed only); null = waits for review.';
comment on column public.workout_sessions.reviewed_by is
  'DBA-M20 (раунд 4): the trainer who marked the workout reviewed.';

create index workout_sessions_review_idx on public.workout_sessions (client_id, completed_at)
  where status = 'completed' and reviewed_at is null;

-- Users cannot write the review columns: on insert they are cleared, on update refused.
-- SECURITY INVOKER on purpose: current_user is the role that runs the statement — authenticated /
-- anon for app users, the function owner inside mark_reviewed(), postgres / service_role for admin work.
create or replace function private.workout_session_review_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.reviewed_at := null;
    new.reviewed_by := null;
  elsif new.reviewed_at is distinct from old.reviewed_at or new.reviewed_by is distinct from old.reviewed_by then
    raise exception 'only the trainer marks a workout reviewed (mark_reviewed)' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function private.workout_session_review_guard() from public, anon, authenticated;

create trigger workout_sessions_review_guard
  before insert or update on public.workout_sessions
  for each row execute function private.workout_session_review_guard();

-- ---------------------------------------------------------------------------
-- 2. When the queue starts (owner: only workouts after the release; one row).
create table private.review_queue_settings (
  id        boolean primary key default true check (id),
  starts_at timestamptz not null default now()
);
comment on table private.review_queue_settings is
  'DBA-M20 (раунд 4): workouts finished before starts_at never enter «Ждут разбора». One row.';
insert into private.review_queue_settings (id, starts_at) values (true, now());
revoke all on private.review_queue_settings from public, anon, authenticated;

create or replace function private.review_queue_starts_at()
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select starts_at from private.review_queue_settings where id), 'infinity'::timestamptz);
$$;
revoke all on function private.review_queue_starts_at() from public, anon;
grant execute on function private.review_queue_starts_at() to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. mark_reviewed.
create or replace function public.mark_reviewed(p_kind text, p_id uuid)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_s   record;
  v_at  timestamptz;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if p_kind is distinct from 'workout' then
    raise exception 'unknown kind: %', p_kind using errcode = '22023';
  end if;
  select id, client_id, status, reviewed_at into v_s from public.workout_sessions where id = p_id for update;
  -- A missing workout and a foreign one give the same answer.
  if v_s.id is null or not private.is_trainer_of(v_s.client_id) then
    raise exception 'only an active trainer of the client marks the workout reviewed' using errcode = '42501';
  end if;
  if v_s.status <> 'completed' then
    raise exception 'only a finished workout can be reviewed' using errcode = '22023';
  end if;
  v_at := v_s.reviewed_at;
  if v_at is null then
    update public.workout_sessions set reviewed_at = now(), reviewed_by = v_uid
     where id = p_id returning reviewed_at into v_at;
  end if;
  update public.notifications set read_at = now()
   where user_id = v_uid and kind = 'workout_completed' and workout_session_id = p_id and read_at is null;
  return v_at;
end;
$$;
comment on function public.mark_reviewed(text, uuid) is
  'DBA-M20 (раунд 4): the active trainer marks a finished workout «Разобрано». Repeated calls keep the first time.';
revoke all on function public.mark_reviewed(text, uuid) from public, anon;
grant execute on function public.mark_reviewed(text, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. list_review_queue.
create or replace function public.list_review_queue(p_kind text default null, p_limit integer default 50)
returns table (
  kind              text,
  id                uuid,
  client_id         uuid,
  client_name       text,
  client_avatar_url text,
  submitted_at      timestamptz,
  title             text,
  scheduled_on      date,
  summary           jsonb,
  total_count       bigint
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
#variable_conflict use_column
begin
  if p_kind is not null and p_kind not in ('workout', 'checkin', 'video') then
    raise exception 'unknown kind: %', p_kind using errcode = '22023';
  end if;
  if p_kind is not null and p_kind <> 'workout' then
    return; -- check-ins (п. 4) and videos (п. 3) join later
  end if;
  return query
  with q as (
    select s.id, s.client_id, s.title, s.scheduled_on, s.completed_at, s.perceived_effort,
           s.energy_level, s.fatigue_level, s.next_load, s.client_notes
      from public.trainer_clients tc
      join public.workout_sessions s on s.client_id = tc.client_id and s.trainer_id = tc.trainer_id
     where tc.trainer_id = (select auth.uid()) and tc.status = 'active'
       and s.source = 'trainer' and s.status = 'completed' and s.reviewed_at is null
       and s.completed_at >= private.review_queue_starts_at()
  )
  select 'workout'::text, q.id, q.client_id, p.full_name, p.avatar_url, q.completed_at, q.title, q.scheduled_on,
         jsonb_build_object(
           'sets_done', (select count(*) from public.session_sets st join public.session_exercises se on se.id = st.session_exercise_id
                          where se.session_id = q.id and st.is_completed),
           'sets_planned', (select count(*) from public.session_sets st join public.session_exercises se on se.id = st.session_exercise_id
                             where se.session_id = q.id),
           'effort', q.perceived_effort,
           'energy', q.energy_level,
           'fatigue', q.fatigue_level,
           'next_load', q.next_load,
           'comment', left(q.client_notes, 300),
           -- «Было → стало»: the best weight of an exercise against the previous finished workout with it (up to 3).
           'progress', coalesce((
             select jsonb_agg(jsonb_build_object('name', x.name, 'was', x.was, 'now', x.now) order by x.position)
               from (
                 select y.name, y.position, y.was, y.now
                   from (
                     select se.name, se.position,
                            (select max(st.weight_kg) from public.session_sets st
                              where st.session_exercise_id = se.id and st.is_completed) as now,
                            (select max(st2.weight_kg) from public.session_sets st2
                              where st2.is_completed and st2.session_exercise_id = (
                                select se2.id from public.session_exercises se2
                                  join public.workout_sessions s2 on s2.id = se2.session_id
                                 where s2.client_id = q.client_id and se2.exercise_id = se.exercise_id
                                   and s2.status = 'completed' and s2.completed_at < q.completed_at
                                   and exists (select 1 from public.session_sets st3 where st3.session_exercise_id = se2.id and st3.is_completed)
                                 order by s2.completed_at desc
                                 limit 1)) as was
                       from public.session_exercises se
                      where se.session_id = q.id and se.exercise_id is not null
                   ) y
                  where y.now is not null and y.was is not null
                  order by y.position
                  limit 3
               ) x), '[]'::jsonb)
         ),
         count(*) over ()
    from q
    left join public.profiles p on p.id = q.client_id
   order by q.completed_at, q.id
   limit greatest(1, least(coalesce(p_limit, 50), 200));
end;
$$;
comment on function public.list_review_queue(text, integer) is
  'DBA-M20 (раунд 4): «Ждут разбора» of the calling trainer — finished, not reviewed assigned workouts of active clients, oldest first.';
revoke all on function public.list_review_queue(text, integer) from public, anon;
grant execute on function public.list_review_queue(text, integer) to authenticated, service_role;
