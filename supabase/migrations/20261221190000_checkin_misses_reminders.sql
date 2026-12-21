-- Раунд 4, этап 2, пункт 4 (owner-approved 2026-12-21), DBA-M21 v1.21.0: missed check-ins, reminders,
-- check-ins in «Ждут разбора».
--   * Reminders (in the app only — owner question 5 on e-mail is open): every 5 minutes pg_cron queues a
--     notification kind 'checkin_due' for the client once their local time (profiles.timezone) passes the
--     schedule's remind_at on a due day, while the day is not answered and the link is active. One per
--     schedule and day. Answering marks it read. The e-mail digest (notify-unread) reads messages only.
--   * list_checkin_misses(p_days): for the calling trainer, per active client — missed and answered
--     check-ins of their own schedules over the last N days (1–60) by the client's day; for «Пропустил N
--     чек-инов» in «Мои подопечные». Misses are still computed, never stored.
--   * «Ждут разбора»: list_review_queue gets kind 'checkin' (answers of the trainer's schedules of active
--     clients, not reviewed, after the queue's start), summary = {questions, answers}; mark_reviewed
--     takes 'checkin' (the schedule's trainer, active link; idempotent).
-- Forward-only, additive (list_review_queue and mark_reviewed are replaced with supersets).

-- ---------------------------------------------------------------------------
-- 1. Notifications: kind checkin_due.
alter table public.notifications
  add column checkin_schedule_id uuid references public.checkin_schedules (id) on delete cascade,
  add column checkin_due_on date;
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('message', 'voice_message', 'assigned_workout', 'workout_completed', 'progress_photo', 'workout_reminder', 'checkin_due'));
alter table public.notifications drop constraint if exists notifications_payload_chk;
alter table public.notifications add constraint notifications_payload_chk check (
  (kind in ('message', 'voice_message') and conversation_id is not null and message_id is not null)
  or (kind in ('assigned_workout', 'workout_completed', 'workout_reminder') and workout_session_id is not null)
  or (kind = 'progress_photo' and progress_photo_id is not null)
  or (kind = 'checkin_due' and checkin_schedule_id is not null and checkin_due_on is not null));
create unique index notifications_checkin_due_uidx
  on public.notifications (checkin_schedule_id, user_id, checkin_due_on)
  where kind = 'checkin_due';

-- ---------------------------------------------------------------------------
-- 2. The reminder queue.
create or replace function private.queue_checkin_reminders(p_now timestamptz)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  with s as (
    select cs.id, cs.client_id, cs.remind_at, cs.frequency, cs.weekdays, cs.starts_on, cs.ends_on,
           (p_now at time zone private.safe_timezone(p.timezone)) as local_now
      from public.checkin_schedules cs
      join public.profiles p on p.id = cs.client_id
     where cs.is_active and cs.remind_at is not null
       and exists (select 1 from public.trainer_clients tc
                    where tc.trainer_id = cs.trainer_id and tc.client_id = cs.client_id and tc.status = 'active')
  ), due as (
    select s.id, s.client_id, s.local_now::date as day
      from s
     where s.local_now::time >= s.remind_at
       and s.local_now::date >= s.starts_on
       and (s.ends_on is null or s.local_now::date <= s.ends_on)
       and (s.frequency = 'daily' or extract(isodow from s.local_now::date)::smallint = any (s.weekdays))
       and not exists (select 1 from public.checkin_responses r where r.schedule_id = s.id and r.due_on = s.local_now::date)
  )
  insert into public.notifications (user_id, kind, checkin_schedule_id, checkin_due_on)
  select client_id, 'checkin_due', id, day from due
  on conflict (checkin_schedule_id, user_id, checkin_due_on) where kind = 'checkin_due' do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

create or replace function public.queue_checkin_reminders(p_now timestamptz default now())
returns integer
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  return private.queue_checkin_reminders(coalesce(p_now, now()));
end;
$$;
revoke all on function private.queue_checkin_reminders(timestamptz) from public, anon, authenticated;
revoke all on function public.queue_checkin_reminders(timestamptz) from public, anon, authenticated;
grant execute on function private.queue_checkin_reminders(timestamptz) to service_role;
grant execute on function public.queue_checkin_reminders(timestamptz) to service_role;

-- Answering marks the day's reminder read.
create or replace function private.checkin_response_read_reminder()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.notifications set read_at = now()
   where kind = 'checkin_due' and checkin_schedule_id = new.schedule_id and checkin_due_on = new.due_on
     and user_id = new.client_id and read_at is null;
  return new;
end;
$$;
revoke all on function private.checkin_response_read_reminder() from public, anon, authenticated;
create trigger checkin_responses_read_reminder
  after insert on public.checkin_responses
  for each row execute function private.checkin_response_read_reminder();

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    if exists (select 1 from cron.job where jobname = 'dba-checkin-reminders') then
      perform cron.unschedule('dba-checkin-reminders');
    end if;
    perform cron.schedule('dba-checkin-reminders', '*/5 * * * *', 'select private.queue_checkin_reminders(now())');
  else
    raise notice 'pg_cron is not installed: check-in reminders are not scheduled';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 3. Missed check-ins per active client of the calling trainer.
create or replace function public.list_checkin_misses(p_days integer default 14)
returns table (client_id uuid, missed integer, done integer, last_missed date)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null or private.current_account_role() is distinct from 'trainer' then
    raise exception 'trainers only' using errcode = '42501';
  end if;
  if p_days is null or p_days not between 1 and 60 then
    raise exception 'days from 1 to 60' using errcode = '22023';
  end if;
  return query
  select tc.client_id,
         (count(*) filter (where r.status = 'missed'))::integer,
         (count(*) filter (where r.status = 'done'))::integer,
         max(r.due_on) filter (where r.status = 'missed')
    from public.trainer_clients tc
    cross join lateral (select private.client_today(tc.client_id, now()) as d) t
    cross join lateral private.checkin_rows(tc.client_id, t.d - (p_days - 1), t.d, now()) r
   where tc.trainer_id = v_uid and tc.status = 'active' and r.trainer_id = v_uid
   group by tc.client_id;
end;
$$;
revoke all on function public.list_checkin_misses(integer) from public, anon;
grant execute on function public.list_checkin_misses(integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. «Ждут разбора»: check-ins.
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
  if p_kind is null or p_kind not in ('workout', 'checkin') then
    raise exception 'unknown kind: %', p_kind using errcode = '22023';
  end if;
  if p_kind = 'checkin' then
    select r.id, r.client_id, r.reviewed_at, s.trainer_id into v_s
      from public.checkin_responses r join public.checkin_schedules s on s.id = r.schedule_id
     where r.id = p_id for update of r;
    if v_s.id is null or v_s.trainer_id is distinct from v_uid or not private.is_trainer_of(v_s.client_id) then
      raise exception 'only the trainer of the check-in marks it reviewed' using errcode = '42501';
    end if;
    v_at := v_s.reviewed_at;
    if v_at is null then
      update public.checkin_responses set reviewed_at = now(), reviewed_by = v_uid where id = p_id returning reviewed_at into v_at;
    end if;
    return v_at;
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
  'DBA-M20 / M21 (раунд 4): the active trainer marks a finished workout or a check-in answer «Разобрано». Repeated calls keep the first time.';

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
  return query
  with w as (
    select s.id, s.client_id, s.title, s.scheduled_on, s.completed_at, s.perceived_effort,
           s.energy_level, s.fatigue_level, s.next_load, s.client_notes
      from public.trainer_clients tc
      join public.workout_sessions s on s.client_id = tc.client_id and s.trainer_id = tc.trainer_id
     where (p_kind is null or p_kind = 'workout')
       and tc.trainer_id = (select auth.uid()) and tc.status = 'active'
       and s.source = 'trainer' and s.status = 'completed' and s.reviewed_at is null
       and s.completed_at >= private.review_queue_starts_at()
  ), items as (
    select 'workout'::text as kind, w.id, w.client_id, w.completed_at as submitted_at, w.title, w.scheduled_on,
           jsonb_build_object(
             'sets_done', (select count(*) from public.session_sets st join public.session_exercises se on se.id = st.session_exercise_id
                            where se.session_id = w.id and st.is_completed),
             'sets_planned', (select count(*) from public.session_sets st join public.session_exercises se on se.id = st.session_exercise_id
                               where se.session_id = w.id),
             'effort', w.perceived_effort,
             'energy', w.energy_level,
             'fatigue', w.fatigue_level,
             'next_load', w.next_load,
             'comment', left(w.client_notes, 300),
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
                                   where s2.client_id = w.client_id and se2.exercise_id = se.exercise_id
                                     and s2.status = 'completed' and s2.completed_at < w.completed_at
                                     and exists (select 1 from public.session_sets st3 where st3.session_exercise_id = se2.id and st3.is_completed)
                                   order by s2.completed_at desc
                                   limit 1)) as was
                         from public.session_exercises se
                        where se.session_id = w.id and se.exercise_id is not null
                     ) y
                    where y.now is not null and y.was is not null
                    order by y.position
                    limit 3
                 ) x), '[]'::jsonb)
           ) as summary
      from w
    union all
    select 'checkin'::text, r.id, r.client_id, r.submitted_at, cs.title, r.due_on,
           jsonb_build_object('questions', cs.questions_snapshot, 'answers', r.answers)
      from public.trainer_clients tc
      join public.checkin_schedules cs on cs.client_id = tc.client_id and cs.trainer_id = tc.trainer_id
      join public.checkin_responses r on r.schedule_id = cs.id
     where (p_kind is null or p_kind = 'checkin')
       and tc.trainer_id = (select auth.uid()) and tc.status = 'active'
       and r.reviewed_at is null and r.submitted_at >= private.review_queue_starts_at()
  )
  select i.kind, i.id, i.client_id, p.full_name, p.avatar_url, i.submitted_at, i.title, i.scheduled_on, i.summary, count(*) over ()
    from items i
    left join public.profiles p on p.id = i.client_id
   order by i.submitted_at, i.id
   limit greatest(1, least(coalesce(p_limit, 50), 200));
end;
$$;
comment on function public.list_review_queue(text, integer) is
  'DBA-M20 / M21 (раунд 4): «Ждут разбора» of the calling trainer — finished assigned workouts and check-in answers of active clients, not reviewed, oldest first.';
