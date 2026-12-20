-- Раунд 3, этап 2 — DBA-M17 «Напоминания»: the client is reminded of a TRAINER workout a day
-- and an hour before it, in the app (notifications, kind workout_reminder) and by e-mail
-- (notify-unread via Resend). The trainer turns reminders on and chooses what is sent.
--
--   * workout_sessions.scheduled_at — the start time (optional; the trainer sets it with
--     set_session_time; direct writes are ignored). Moving scheduled_on keeps the time of day.
--   * trainer_reminder_settings — per trainer: day_before, hour_before, email. No row = off.
--   * private.queue_workout_reminders(now) — pg_cron every 5 minutes: one notification per
--     workout, threshold and start time (unique index; a new start time gets new reminders):
--       day:  timed workout — from 24 h before until 3 h before;
--             date-only     — from 18:00 the day before (client's profiles.timezone) until midnight;
--       hour: timed workout — the last hour before the start.
--     Only planned trainer workouts of clients with an ACTIVE link to that trainer.
--   * claim_reminder_emails / release_reminder_email (service role, notify-unread): a reminder
--     is marked e-mailed BEFORE it is sent (at most one e-mail per reminder); a failed send is
--     released and retried by the next run. Respects profiles.notify_email and the trainer's
--     «email» setting; nothing is e-mailed after the start or 6 hours after it was queued.
-- Forward-only, additive. UI behind flag `reminders`.

-- ---------------------------------------------------------------------------
-- Start time.
-- ---------------------------------------------------------------------------
alter table public.workout_sessions add column scheduled_at timestamptz;
comment on column public.workout_sessions.scheduled_at is
  'Round 3 stage 2, DBA-M17: the start time of the workout (set_session_time only); null = the date only.';

create or replace function private.workout_session_time()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_allowed boolean := coalesce(current_setting('dba.session_time', true), '') = 'on';
begin
  if tg_op = 'INSERT' then
    if not v_allowed then
      new.scheduled_at := null;
    end if;
    return new;
  end if;
  if not v_allowed then
    new.scheduled_at := old.scheduled_at;
  end if;
  if new.scheduled_on is distinct from old.scheduled_on and new.scheduled_at is not null and not v_allowed then
    new.scheduled_at := case
      when new.scheduled_on is null or old.scheduled_on is null then null
      else new.scheduled_at + (new.scheduled_on - old.scheduled_on) * interval '1 day' end;
  end if;
  return new;
end;
$$;

create trigger workout_sessions_time before insert or update on public.workout_sessions
  for each row execute function private.workout_session_time();

create or replace function public.set_session_time(p_session_id uuid, p_starts_at timestamptz)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.workout_sessions;
begin
  select * into s from public.workout_sessions where id = p_session_id for update;
  if not found or s.trainer_id is distinct from auth.uid() or s.source <> 'trainer'
     or not private.is_trainer_of(s.client_id) then
    raise exception 'only the trainer of an active client sets the time' using errcode = '42501';
  end if;
  if s.status <> 'planned' then
    raise exception 'only a planned workout gets a time' using errcode = '22023';
  end if;
  if p_starts_at is not null and (s.scheduled_on is null
       or p_starts_at < s.scheduled_on::timestamp at time zone 'UTC' - interval '1 day'
       or p_starts_at >= s.scheduled_on::timestamp at time zone 'UTC' + interval '2 days') then
    raise exception 'the time must be on the workout''s date' using errcode = '22023';
  end if;
  perform set_config('dba.session_time', 'on', true);
  update public.workout_sessions set scheduled_at = p_starts_at where id = p_session_id;
  perform set_config('dba.session_time', 'off', true);
  return p_starts_at;
end;
$$;

revoke all on function public.set_session_time(uuid, timestamptz) from public, anon;
grant execute on function public.set_session_time(uuid, timestamptz) to authenticated;

-- ---------------------------------------------------------------------------
-- Trainer settings.
-- ---------------------------------------------------------------------------
create table public.trainer_reminder_settings (
  trainer_id  uuid primary key references public.profiles (id) on delete cascade,
  day_before  boolean not null default true,
  hour_before boolean not null default true,
  email       boolean not null default true,
  updated_at  timestamptz not null default now()
);
comment on table public.trainer_reminder_settings is
  'Round 3 stage 2, DBA-M17: which workout reminders the trainer''s clients get. No row = reminders off.';
create trigger trainer_reminder_settings_updated_at before update on public.trainer_reminder_settings
  for each row execute function private.set_updated_at();
alter table public.trainer_reminder_settings enable row level security;
revoke all on public.trainer_reminder_settings from public, anon, authenticated;
grant select on public.trainer_reminder_settings to authenticated;
grant select, insert, update, delete on public.trainer_reminder_settings to service_role;
create policy trainer_reminder_settings_select on public.trainer_reminder_settings
  for select to authenticated using (trainer_id = (select auth.uid()));

create or replace function public.set_reminder_settings(p_day_before boolean, p_hour_before boolean, p_email boolean)
returns public.trainer_reminder_settings
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.trainer_reminder_settings;
begin
  if private.current_account_role() is distinct from 'trainer' then
    raise exception 'trainers only' using errcode = '42501';
  end if;
  if p_day_before is null or p_hour_before is null or p_email is null then
    raise exception 'all three settings are required' using errcode = '22023';
  end if;
  insert into public.trainer_reminder_settings (trainer_id, day_before, hour_before, email)
  values (auth.uid(), p_day_before, p_hour_before, p_email)
  on conflict (trainer_id) do update
    set day_before = excluded.day_before, hour_before = excluded.hour_before, email = excluded.email
  returning * into v;
  return v;
end;
$$;

revoke all on function public.set_reminder_settings(boolean, boolean, boolean) from public, anon;
grant execute on function public.set_reminder_settings(boolean, boolean, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- Notifications: kind workout_reminder.
-- ---------------------------------------------------------------------------
alter table public.notifications
  add column reminder_threshold text check (reminder_threshold in ('day', 'hour')),
  add column reminder_for timestamptz;
alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('message', 'voice_message', 'assigned_workout', 'workout_completed', 'progress_photo', 'workout_reminder'));
alter table public.notifications drop constraint notifications_payload_chk;
alter table public.notifications add constraint notifications_payload_chk check (
  (kind in ('message', 'voice_message') and conversation_id is not null and message_id is not null)
  or (kind in ('assigned_workout', 'workout_completed', 'workout_reminder') and workout_session_id is not null)
  or (kind = 'progress_photo' and progress_photo_id is not null));
alter table public.notifications add constraint notifications_reminder_chk check (
  (kind = 'workout_reminder') = (reminder_threshold is not null and reminder_for is not null));
create unique index notifications_workout_reminder_uidx
  on public.notifications (workout_session_id, user_id, reminder_threshold, reminder_for)
  where kind = 'workout_reminder';

create or replace function private.safe_timezone(p_tz text)
returns text
language sql
stable
set search_path = ''
as $$
  select case when exists (select 1 from pg_catalog.pg_timezone_names where name = p_tz) then p_tz else 'UTC' end;
$$;

create or replace function private.queue_workout_reminders(p_now timestamptz)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  with s as (
    select ws.id, ws.client_id, r.day_before, r.hour_before, ws.scheduled_at,
           (ws.scheduled_on::timestamp at time zone private.safe_timezone(p.timezone)) as day_start
      from public.workout_sessions ws
      join public.trainer_reminder_settings r on r.trainer_id = ws.trainer_id
      join public.profiles p on p.id = ws.client_id
     where ws.status = 'planned' and ws.source = 'trainer' and ws.scheduled_on is not null
       and ws.scheduled_on between (p_now - interval '2 days')::date and (p_now + interval '3 days')::date
       and exists (select 1 from public.trainer_clients tc
                    where tc.trainer_id = ws.trainer_id and tc.client_id = ws.client_id and tc.status = 'active')
  ), due as (
    select id, client_id, 'day'::text as threshold, coalesce(scheduled_at, day_start) as start_at
      from s
     where day_before and (
       (scheduled_at is not null and p_now >= scheduled_at - interval '24 hours' and p_now < scheduled_at - interval '3 hours')
       or (scheduled_at is null and p_now >= day_start - interval '6 hours' and p_now < day_start))
    union all
    select id, client_id, 'hour', scheduled_at
      from s
     where hour_before and scheduled_at is not null
       and p_now >= scheduled_at - interval '1 hour' and p_now < scheduled_at
  )
  insert into public.notifications (user_id, kind, workout_session_id, reminder_threshold, reminder_for)
  select client_id, 'workout_reminder', id, threshold, start_at from due
  on conflict (workout_session_id, user_id, reminder_threshold, reminder_for) where kind = 'workout_reminder'
  do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

create or replace function public.queue_workout_reminders(p_now timestamptz default now())
returns integer
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  return private.queue_workout_reminders(coalesce(p_now, now()));
end;
$$;

create or replace function public.claim_reminder_emails(p_limit integer default 50)
returns table (
  notification_id uuid,
  user_id uuid,
  session_id uuid,
  reminder_threshold text,
  reminder_for timestamptz,
  has_time boolean,
  title text,
  trainer_name text,
  timezone text
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  return query
  with picked as (
    select n.id
      from public.notifications n
      join public.profiles c on c.id = n.user_id and c.notify_email
      join public.workout_sessions ws on ws.id = n.workout_session_id and ws.status = 'planned'
      join public.trainer_reminder_settings r on r.trainer_id = ws.trainer_id and r.email
     where n.kind = 'workout_reminder' and n.emailed_at is null and n.read_at is null
       and n.created_at > now() - interval '6 hours' and n.reminder_for > now()
     order by n.created_at
     limit greatest(coalesce(p_limit, 50), 0)
     for update of n skip locked
  )
  update public.notifications n
     set emailed_at = now()
    from picked, public.workout_sessions ws, public.profiles c, public.profiles t
   where n.id = picked.id and ws.id = n.workout_session_id and c.id = n.user_id and t.id = ws.trainer_id
  returning n.id, n.user_id, n.workout_session_id, n.reminder_threshold, n.reminder_for, (ws.scheduled_at is not null),
            ws.title, t.full_name, private.safe_timezone(c.timezone);
end;
$$;

create or replace function public.release_reminder_email(p_notification_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'service role required' using errcode = '42501';
  end if;
  update public.notifications set emailed_at = null
   where id = p_notification_id and kind = 'workout_reminder';
  return found;
end;
$$;

revoke all on function private.safe_timezone(text) from public, anon;
revoke all on function private.queue_workout_reminders(timestamptz) from public, anon, authenticated;
revoke all on function public.queue_workout_reminders(timestamptz) from public, anon, authenticated;
revoke all on function public.claim_reminder_emails(integer) from public, anon, authenticated;
revoke all on function public.release_reminder_email(uuid) from public, anon, authenticated;
grant execute on function private.safe_timezone(text) to authenticated, service_role;
grant execute on function private.queue_workout_reminders(timestamptz) to service_role;
grant execute on function public.queue_workout_reminders(timestamptz) to service_role;
grant execute on function public.claim_reminder_emails(integer) to service_role;
grant execute on function public.release_reminder_email(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- pg_cron: queue reminders every 5 minutes (hosted Supabase; skipped where pg_cron is missing).
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    if exists (select 1 from cron.job where jobname = 'dba-workout-reminders') then
      perform cron.unschedule('dba-workout-reminders');
    end if;
    perform cron.schedule('dba-workout-reminders', '*/5 * * * *',
      'select private.queue_workout_reminders(now())');
  else
    raise notice 'DBA-M17: pg_cron is not available here; reminder scheduling skipped';
  end if;
end;
$$;
