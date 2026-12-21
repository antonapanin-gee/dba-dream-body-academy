-- Раунд 4, этап 2, пункт 4 (owner-approved 2026-12-21), DBA-M21 v1.20.0: check-ins on a schedule.
--   * The trainer builds the questions (constructor only — owner question 1 on ready-made templates is
--     open, so no system templates), may save them as their own template, and gives a client a schedule:
--     daily, or weekly on chosen ISO weekdays (1 = Mon … 7 = Sun), a reminder time (used in v1.21.0).
--     The questions are copied into the schedule (questions_snapshot), so editing a template later does
--     not change what the client answers.
--   * Question types: scale5, scale10, number (with a unit), text, photo (with an angle; the client's own
--     progress photo — same privacy as «Мои фотографии»), measure (weight / waist / hips / chest / arm /
--     thigh). Each question is required or not (owner question 4: the trainer decides per question).
--   * The client answers only today's check-in (their time zone, profiles.timezone): grace = until the
--     end of the day (recommended); no late filling (owner question 3 is open); one answer per day.
--     A weight answer goes to «Вес тела» (body_measurements, source 'checkin', with the other measures).
--   * Missed check-ins are not stored: list_checkins builds the dates from the schedule and joins the
--     answers; status done / due / missed / upcoming by the client's day.
--   * Who sees what: the client — their schedules and answers; the trainer who made the schedule while
--     the link is active; a former trainer, another trainer, a stranger, anon — nothing.
--   * Writes only through the RPCs below. Forward-only, additive (body_measurements gets nullable
--     columns; its source list gains 'checkin').

-- ---------------------------------------------------------------------------
-- 0. Helpers.
create or replace function private.client_today(p_client_id uuid, p_now timestamptz)
returns date
language sql
stable
security definer
set search_path = ''
as $$
  select (p_now at time zone private.safe_timezone(coalesce((select p.timezone from public.profiles p where p.id = p_client_id), 'UTC')))::date;
$$;
-- Only the RPCs below use it (a caller must not learn another profile's time zone).
revoke all on function private.client_today(uuid, timestamptz) from public, anon, authenticated;
grant execute on function private.client_today(uuid, timestamptz) to service_role;

-- null = the questions are fine; otherwise what is wrong.
create or replace function private.checkin_questions_problem(p_questions jsonb)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  q       jsonb;
  v_ids   text[] := '{}';
  v_meas  text[] := '{}';
  v_type  text;
begin
  if p_questions is null or jsonb_typeof(p_questions) <> 'array' then return 'questions must be a list'; end if;
  if jsonb_array_length(p_questions) not between 1 and 20 then return 'from 1 to 20 questions'; end if;
  for q in select value from jsonb_array_elements(p_questions) loop
    if jsonb_typeof(q) <> 'object' then return 'a question must be an object'; end if;
    if coalesce(q ->> 'id', '') !~ '^q[0-9]{1,3}$' then return 'a question id is q<number>'; end if;
    if (q ->> 'id') = any (v_ids) then return 'question ids repeat'; end if;
    v_ids := v_ids || (q ->> 'id');
    v_type := q ->> 'type';
    if v_type is null or v_type not in ('scale5', 'scale10', 'number', 'text', 'photo', 'measure') then return 'unknown question type'; end if;
    if char_length(btrim(coalesce(q ->> 'label', ''))) not between 1 and 120 then return 'a question needs a label of 1–120 characters'; end if;
    if jsonb_typeof(q -> 'required') is distinct from 'boolean' then return 'required must be true or false'; end if;
    if q ? 'unit' and (v_type <> 'number' or jsonb_typeof(q -> 'unit') <> 'string' or char_length(q ->> 'unit') > 16) then
      return 'a unit goes with a number, up to 16 characters';
    end if;
    if v_type = 'measure' then
      if coalesce(q ->> 'measure', '') not in ('weight', 'waist', 'hips', 'chest', 'arm', 'thigh') then return 'a measure needs its kind'; end if;
      if (q ->> 'measure') = any (v_meas) then return 'the same measure twice'; end if;
      v_meas := v_meas || (q ->> 'measure');
    elsif q ? 'measure' then return 'measure goes with a measure question';
    end if;
    if v_type = 'photo' then
      if coalesce(q ->> 'angle', '') not in ('front', 'side', 'back') then return 'a photo needs its angle'; end if;
    elsif q ? 'angle' then return 'angle goes with a photo question';
    end if;
  end loop;
  return null;
end;
$$;
revoke all on function private.checkin_questions_problem(jsonb) from public, anon;
grant execute on function private.checkin_questions_problem(jsonb) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 1. body_measurements: optional measures and the source 'checkin'.
alter table public.body_measurements
  add column waist_cm numeric(5,1) check (waist_cm between 30 and 250),
  add column hips_cm  numeric(5,1) check (hips_cm between 30 and 250),
  add column chest_cm numeric(5,1) check (chest_cm between 30 and 250),
  add column arm_cm   numeric(5,1) check (arm_cm between 10 and 100),
  add column thigh_cm numeric(5,1) check (thigh_cm between 20 and 150);
do $$
declare c text;
begin
  for c in select con.conname from pg_constraint con
            where con.conrelid = 'public.body_measurements'::regclass and con.contype = 'c'
              and pg_get_constraintdef(con.oid) like '%source%' loop
    execute format('alter table public.body_measurements drop constraint %I', c);
  end loop;
end $$;
alter table public.body_measurements add constraint body_measurements_source_check
  check (source in ('intake', 'manual', 'checkin'));

-- ---------------------------------------------------------------------------
-- 2. Tables.
create table public.checkin_templates (
  id         uuid primary key default gen_random_uuid(),
  owner_id   uuid not null references public.profiles (id) on delete cascade,
  title      text not null check (char_length(btrim(title)) between 1 and 80),
  questions  jsonb not null check (private.checkin_questions_problem(questions) is null),
  created_at timestamptz not null default now()
);
create index checkin_templates_owner_idx on public.checkin_templates (owner_id, created_at desc);

create table public.checkin_schedules (
  id                 uuid primary key default gen_random_uuid(),
  client_id          uuid not null references public.profiles (id) on delete cascade,
  trainer_id         uuid not null references public.profiles (id) on delete cascade,
  template_id        uuid references public.checkin_templates (id) on delete set null,
  title              text not null check (char_length(btrim(title)) between 1 and 80),
  questions_snapshot jsonb not null check (private.checkin_questions_problem(questions_snapshot) is null),
  frequency          text not null check (frequency in ('daily', 'weekly')),
  weekdays           smallint[],
  remind_at          time,
  starts_on          date not null,
  ends_on            date,
  is_active          boolean not null default true,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  constraint checkin_schedules_weekdays_chk check (
    (frequency = 'daily' and weekdays is null)
    or (frequency = 'weekly' and cardinality(weekdays) between 1 and 7 and weekdays <@ array[1, 2, 3, 4, 5, 6, 7]::smallint[])),
  constraint checkin_schedules_ends_chk check (ends_on is null or ends_on >= starts_on - 1)
);
create index checkin_schedules_client_idx on public.checkin_schedules (client_id, is_active);
create index checkin_schedules_trainer_idx on public.checkin_schedules (trainer_id, is_active);

create table public.checkin_responses (
  id           uuid primary key default gen_random_uuid(),
  schedule_id  uuid not null references public.checkin_schedules (id) on delete cascade,
  client_id    uuid not null references public.profiles (id) on delete cascade,
  due_on       date not null,
  submitted_at timestamptz not null default now(),
  answers      jsonb not null check (jsonb_typeof(answers) = 'object'),
  reviewed_at  timestamptz,
  reviewed_by  uuid references public.profiles (id) on delete set null,
  constraint checkin_responses_once unique (schedule_id, due_on)
);
create index checkin_responses_client_idx on public.checkin_responses (client_id, due_on desc);

comment on table public.checkin_templates is 'DBA-M21: a trainer''s own check-in question sets (written by RPCs only).';
comment on table public.checkin_schedules is 'DBA-M21: a check-in schedule given by a trainer to a client; questions copied at creation.';
comment on table public.checkin_responses is 'DBA-M21: a client''s answer to one check-in day; missed days are not stored.';

alter table public.checkin_templates enable row level security;
alter table public.checkin_schedules enable row level security;
alter table public.checkin_responses enable row level security;
revoke all on public.checkin_templates, public.checkin_schedules, public.checkin_responses from public, anon, authenticated;
grant select on public.checkin_templates, public.checkin_schedules, public.checkin_responses to authenticated;
grant select, insert, update, delete on public.checkin_templates, public.checkin_schedules, public.checkin_responses to service_role;

create policy checkin_templates_select on public.checkin_templates
  for select to authenticated using (owner_id = (select auth.uid()));
create policy checkin_schedules_select on public.checkin_schedules
  for select to authenticated
  using (client_id = (select auth.uid()) or (trainer_id = (select auth.uid()) and private.is_trainer_of(client_id)));
create policy checkin_responses_select on public.checkin_responses
  for select to authenticated
  using (client_id = (select auth.uid())
         or exists (select 1 from public.checkin_schedules s
                     where s.id = schedule_id and s.trainer_id = (select auth.uid()) and private.is_trainer_of(s.client_id)));

-- ---------------------------------------------------------------------------
-- 3. Templates.
create or replace function public.save_checkin_template(p_title text, p_questions jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_problem text;
  v_id uuid;
begin
  if v_uid is null or private.current_account_role() is distinct from 'trainer' then
    raise exception 'only a trainer keeps check-in templates' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_title, ''))) not between 1 and 80 then
    raise exception 'a template needs a title of 1–80 characters' using errcode = '22023';
  end if;
  v_problem := private.checkin_questions_problem(p_questions);
  if v_problem is not null then raise exception '%', v_problem using errcode = '22023'; end if;
  if (select count(*) from public.checkin_templates where owner_id = v_uid) >= 50 then
    raise exception 'at most 50 templates' using errcode = '22023';
  end if;
  insert into public.checkin_templates (owner_id, title, questions) values (v_uid, btrim(p_title), p_questions) returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.delete_checkin_template(p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.checkin_templates where id = p_id and owner_id = auth.uid();
  return found;
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Schedules.
create or replace function public.create_checkin_schedule(
  p_client_id uuid, p_title text, p_questions jsonb, p_frequency text, p_weekdays smallint[],
  p_remind_at time, p_starts_on date, p_template_id uuid default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_problem text;
  v_today date;
  v_days smallint[];
  v_id uuid;
begin
  if v_uid is null or private.current_account_role() is distinct from 'trainer' or not private.is_trainer_of(p_client_id) then
    raise exception 'only the client''s active trainer gives check-ins' using errcode = '42501';
  end if;
  if char_length(btrim(coalesce(p_title, ''))) not between 1 and 80 then
    raise exception 'a check-in needs a title of 1–80 characters' using errcode = '22023';
  end if;
  v_problem := private.checkin_questions_problem(p_questions);
  if v_problem is not null then raise exception '%', v_problem using errcode = '22023'; end if;
  if p_frequency is null or p_frequency not in ('daily', 'weekly') then
    raise exception 'frequency is daily or weekly' using errcode = '22023';
  end if;
  if p_frequency = 'weekly' then
    select array_agg(distinct d order by d) into v_days from unnest(p_weekdays) d;
    if v_days is null or not (v_days <@ array[1, 2, 3, 4, 5, 6, 7]::smallint[]) then
      raise exception 'a weekly check-in needs weekdays 1–7' using errcode = '22023';
    end if;
  end if;
  v_today := private.client_today(p_client_id, now());
  if p_starts_on is null or p_starts_on < v_today or p_starts_on > v_today + 90 then
    raise exception 'the start is today or within 90 days' using errcode = '22023';
  end if;
  if p_template_id is not null and not exists (select 1 from public.checkin_templates where id = p_template_id and owner_id = v_uid) then
    raise exception 'not your template' using errcode = '22023';
  end if;
  if (select count(*) from public.checkin_schedules where client_id = p_client_id and trainer_id = v_uid and is_active) >= 5 then
    raise exception 'at most 5 active check-ins per client' using errcode = '22023';
  end if;
  insert into public.checkin_schedules (client_id, trainer_id, template_id, title, questions_snapshot, frequency, weekdays, remind_at, starts_on)
  values (p_client_id, v_uid, p_template_id, btrim(p_title), p_questions, p_frequency, v_days, p_remind_at, p_starts_on)
  returning id into v_id;
  return v_id;
end;
$$;

-- The trainer stops a schedule: no more dates after today (today stays if it is already answered).
create or replace function public.stop_checkin_schedule(p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_s public.checkin_schedules;
  v_today date;
  v_end date;
begin
  select * into v_s from public.checkin_schedules where id = p_id for update;
  if v_s.id is null or v_s.trainer_id is distinct from auth.uid() or not private.is_trainer_of(v_s.client_id) then
    raise exception 'only the trainer who gave the check-in stops it' using errcode = '42501';
  end if;
  if not v_s.is_active then return true; end if;
  v_today := private.client_today(v_s.client_id, now());
  v_end := case when exists (select 1 from public.checkin_responses r where r.schedule_id = p_id and r.due_on = v_today)
                then v_today else v_today - 1 end;
  update public.checkin_schedules
     set is_active = false, ends_on = greatest(v_end, starts_on - 1), updated_at = now()
   where id = p_id;
  return true;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Dates and statuses (no stored misses).
create or replace function private.checkin_rows(p_client_id uuid, p_from date, p_to date, p_now timestamptz)
returns table (schedule_id uuid, trainer_id uuid, title text, frequency text, due_on date, status text,
               response_id uuid, submitted_at timestamptz, answers jsonb, questions jsonb, reviewed_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  with today as (select private.client_today(p_client_id, p_now) as d)
  select s.id, s.trainer_id, s.title, s.frequency, g.d::date,
         case when r.id is not null then 'done'
              when g.d::date > t.d then 'upcoming'
              when g.d::date = t.d then 'due'
              else 'missed' end,
         r.id, r.submitted_at, r.answers, s.questions_snapshot, r.reviewed_at
    from public.checkin_schedules s
    cross join today t
    cross join lateral generate_series(greatest(p_from, s.starts_on), least(p_to, coalesce(s.ends_on, p_to)), interval '1 day') g(d)
    left join public.checkin_responses r on r.schedule_id = s.id and r.due_on = g.d::date
   where s.client_id = p_client_id
     and (s.frequency = 'daily' or extract(isodow from g.d)::smallint = any (s.weekdays))
     -- once the link ends, only the answered days remain
     and (r.id is not null or exists (select 1 from public.trainer_clients tc
                                       where tc.trainer_id = s.trainer_id and tc.client_id = s.client_id and tc.status = 'active'))
   order by g.d, s.created_at;
$$;
revoke all on function private.checkin_rows(uuid, date, date, timestamptz) from public, anon, authenticated;

create or replace function public.list_checkins(p_client_id uuid, p_from date, p_to date)
returns table (schedule_id uuid, trainer_id uuid, title text, frequency text, due_on date, status text,
               response_id uuid, submitted_at timestamptz, answers jsonb, questions jsonb, reviewed_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_self boolean := v_uid is not null and v_uid = p_client_id;
begin
  if v_uid is null or not (v_self or private.is_trainer_of(p_client_id)) then
    raise exception 'only the client and their active trainer see check-ins' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 92 then
    raise exception 'a period of up to 92 days' using errcode = '22023';
  end if;
  return query
  select c.* from private.checkin_rows(p_client_id, p_from, p_to, now()) c
   where v_self or c.trainer_id = v_uid;
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. The client answers.
create or replace function public.submit_checkin(p_schedule_id uuid, p_due_on date, p_answers jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_s public.checkin_schedules;
  v_today date;
  q jsonb;
  v_key text;
  v_val jsonb;
  v_num numeric;
  v_type text;
  v_meas jsonb := '{}';
  v_id uuid;
  v_photo uuid;
begin
  select * into v_s from public.checkin_schedules where id = p_schedule_id;
  if v_uid is null or v_s.id is null or v_s.client_id is distinct from v_uid
     or not exists (select 1 from public.trainer_clients tc
                     where tc.trainer_id = v_s.trainer_id and tc.client_id = v_uid and tc.status = 'active') then
    raise exception 'only the client answers their active check-in' using errcode = '42501';
  end if;
  v_today := private.client_today(v_uid, now());
  if not v_s.is_active or p_due_on is distinct from v_today or p_due_on < v_s.starts_on
     or (v_s.ends_on is not null and p_due_on > v_s.ends_on)
     or (v_s.frequency = 'weekly' and not (extract(isodow from p_due_on)::smallint = any (v_s.weekdays))) then
    raise exception 'this check-in is not due today' using errcode = '22023';
  end if;
  if exists (select 1 from public.checkin_responses where schedule_id = p_schedule_id and due_on = p_due_on) then
    raise exception 'this check-in is already answered' using errcode = '23505';
  end if;
  if p_answers is null or jsonb_typeof(p_answers) <> 'object' then
    raise exception 'answers must be an object' using errcode = '22023';
  end if;
  for v_key in select jsonb_object_keys(p_answers) loop
    if not exists (select 1 from jsonb_array_elements(v_s.questions_snapshot) e where e ->> 'id' = v_key) then
      raise exception 'unknown question %', v_key using errcode = '22023';
    end if;
  end loop;
  for q in select value from jsonb_array_elements(v_s.questions_snapshot) loop
    v_val := p_answers -> (q ->> 'id');
    v_type := q ->> 'type';
    if v_val is null or v_val = 'null'::jsonb or (jsonb_typeof(v_val) = 'string' and btrim(v_val #>> '{}') = '') then
      if (q ->> 'required')::boolean then
        raise exception 'an answer to «%» is required', q ->> 'label' using errcode = '22023';
      end if;
      continue;
    end if;
    if v_type in ('scale5', 'scale10', 'number', 'measure') then
      if jsonb_typeof(v_val) <> 'number' then raise exception '«%» is a number', q ->> 'label' using errcode = '22023'; end if;
      v_num := (v_val #>> '{}')::numeric;
      if (v_type = 'scale5' and (v_num not between 1 and 5 or v_num <> trunc(v_num)))
         or (v_type = 'scale10' and (v_num not between 1 and 10 or v_num <> trunc(v_num)))
         or (v_type = 'number' and v_num not between -1000000 and 1000000)
         or (v_type = 'measure' and (
              ((q ->> 'measure') = 'weight' and v_num not between 20 and 400)
           or ((q ->> 'measure') in ('waist', 'hips', 'chest') and v_num not between 30 and 250)
           or ((q ->> 'measure') = 'arm' and v_num not between 10 and 100)
           or ((q ->> 'measure') = 'thigh' and v_num not between 20 and 150))) then
        raise exception '«%» is out of range', q ->> 'label' using errcode = '22023';
      end if;
      if v_type = 'measure' then v_meas := v_meas || jsonb_build_object(q ->> 'measure', round(v_num, 1)); end if;
    elsif v_type = 'text' then
      if jsonb_typeof(v_val) <> 'string' or char_length(v_val #>> '{}') > 1000 then
        raise exception '«%» is a text up to 1000 characters', q ->> 'label' using errcode = '22023';
      end if;
    elsif v_type = 'photo' then
      begin
        v_photo := (v_val #>> '{}')::uuid;
      exception when others then
        raise exception '«%» needs a photo', q ->> 'label' using errcode = '22023';
      end;
      if jsonb_typeof(v_val) <> 'string' or not exists (select 1 from public.progress_photos ph where ph.id = v_photo and ph.client_id = v_uid) then
        raise exception '«%» needs your own photo', q ->> 'label' using errcode = '22023';
      end if;
    end if;
  end loop;

  insert into public.checkin_responses (schedule_id, client_id, due_on, answers)
  values (p_schedule_id, v_uid, p_due_on, p_answers)
  returning id into v_id;

  -- The weight (with the other measures of the same check-in) goes to «Вес тела».
  if v_meas ? 'weight' then
    insert into public.body_measurements (client_id, measured_at, weight_kg, waist_cm, hips_cm, chest_cm, arm_cm, thigh_cm, source, created_by)
    values (v_uid, now(), (v_meas ->> 'weight')::numeric, (v_meas ->> 'waist')::numeric, (v_meas ->> 'hips')::numeric,
            (v_meas ->> 'chest')::numeric, (v_meas ->> 'arm')::numeric, (v_meas ->> 'thigh')::numeric, 'checkin', v_uid);
  end if;
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- 7. Grants.
revoke all on function public.save_checkin_template(text, jsonb) from public, anon;
revoke all on function public.delete_checkin_template(uuid) from public, anon;
revoke all on function public.create_checkin_schedule(uuid, text, jsonb, text, smallint[], time, date, uuid) from public, anon;
revoke all on function public.stop_checkin_schedule(uuid) from public, anon;
revoke all on function public.list_checkins(uuid, date, date) from public, anon;
revoke all on function public.submit_checkin(uuid, date, jsonb) from public, anon;
grant execute on function public.save_checkin_template(text, jsonb) to authenticated;
grant execute on function public.delete_checkin_template(uuid) to authenticated;
grant execute on function public.create_checkin_schedule(uuid, text, jsonb, text, smallint[], time, date, uuid) to authenticated;
grant execute on function public.stop_checkin_schedule(uuid) to authenticated;
grant execute on function public.list_checkins(uuid, date, date) to authenticated;
grant execute on function public.submit_checkin(uuid, date, jsonb) to authenticated;
