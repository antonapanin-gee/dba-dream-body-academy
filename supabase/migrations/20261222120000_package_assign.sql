-- Раунд 5 (owner-approved 2026-12-21, В1–В11 by default), DBA-M16, v1.26.0: назначение пакета клиенту.
--   * client_packages.template_id: the «Мои пакеты» template the copy was made from (null = a one-off package);
--     set only by assign_package (the app has no writes on client_packages; a trigger keeps it anyway).
--   * workout_sessions.assigned_package_id: the copy whose plan this workout is part of; set only by
--     assign_package — an app insert / update cannot set or change it (like package_id).
--   * assign_package(template | null, clients[], fields…, schedule): all or nothing — a verified trainer with an
--     ACTIVE link to every client, none of them with an active package of this trainer (P0001
--     active_package_exists, DETAIL = the client ids, owner's В3); the template own and active; the schedule
--     {workout_template_id, scheduled_on} only from the template's workouts (owner's В10), within the package
--     dates, at most sessions_total; per client a copy in client_packages and the workouts as snapshots (like
--     create_session_from_template); one in-app notification package_assigned per client (owner's В9: the
--     e-mail digest sends only messages).
--   * unassign_package(copy): closes the copy, cancels its not-started future planned workouts, keeps the
--     completed / started ones and their debits (owner's В5); returns {cancelled, kept}.
--   * list_package_template_clients(template): the active copies of the template — client, left of total,
--     end date, paid. Only the template's trainer (no club: owner's В8).
-- Forward-only, additive.

-- ---------------------------------------------------------------------------
-- 1. Columns and their guards
-- ---------------------------------------------------------------------------
alter table public.client_packages
  add column template_id uuid references public.package_templates (id) on delete set null;
comment on column public.client_packages.template_id is
  'Round 5, DBA-M16 (v1.26.0): the package template this copy was assigned from (assign_package only).';
create index client_packages_template_idx on public.client_packages (template_id) where template_id is not null;

alter table public.workout_sessions
  add column assigned_package_id uuid references public.client_packages (id) on delete set null deferrable initially deferred;
comment on column public.workout_sessions.assigned_package_id is
  'Round 5, DBA-M16 (v1.26.0): the assigned package whose plan made this workout (assign_package only).';
create index workout_sessions_assigned_package_idx on public.workout_sessions (assigned_package_id) where assigned_package_id is not null;

create or replace function private.package_assign_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if coalesce(current_setting('dba.package_assign_rpc', true), '') = 'on' then
    return new;
  end if;
  if tg_table_name = 'client_packages' then
    new.template_id := case when tg_op = 'INSERT' then null else old.template_id end;
  else
    new.assigned_package_id := case when tg_op = 'INSERT' then null else old.assigned_package_id end;
  end if;
  return new;
end;
$$;
revoke all on function private.package_assign_guard() from public, anon, authenticated;
create trigger client_packages_template_guard before insert or update of template_id on public.client_packages
  for each row execute function private.package_assign_guard();
create trigger workout_sessions_assigned_package_guard before insert or update of assigned_package_id on public.workout_sessions
  for each row execute function private.package_assign_guard();

-- ---------------------------------------------------------------------------
-- 2. Notifications: kind package_assigned (the full lists are rewritten)
-- ---------------------------------------------------------------------------
alter table public.notifications
  add column client_package_id uuid references public.client_packages (id) on delete cascade;
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('message', 'voice_message', 'assigned_workout', 'workout_completed', 'progress_photo', 'workout_reminder', 'checkin_due',
                  'package_assigned'));
alter table public.notifications drop constraint if exists notifications_payload_chk;
alter table public.notifications add constraint notifications_payload_chk check (
  (kind in ('message', 'voice_message') and conversation_id is not null and message_id is not null)
  or (kind in ('assigned_workout', 'workout_completed', 'workout_reminder') and workout_session_id is not null)
  or (kind = 'progress_photo' and progress_photo_id is not null)
  or (kind = 'checkin_due' and checkin_schedule_id is not null and checkin_due_on is not null)
  or (kind = 'package_assigned' and client_package_id is not null));

-- ---------------------------------------------------------------------------
-- 3. assign_package
-- ---------------------------------------------------------------------------
create or replace function public.assign_package(
  p_template_id uuid,
  p_client_ids uuid[],
  p_title text,
  p_sessions_total integer,
  p_starts_on date,
  p_ends_on date,
  p_paid boolean,
  p_note text,
  p_schedule jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid      uuid := auth.uid();
  v_starts   date := coalesce(p_starts_on, current_date);
  v_clients  uuid[];
  v_busy     uuid[];
  v_plan     jsonb := coalesce(p_schedule, '[]'::jsonb);
  v_client   uuid;
  v_pkg      uuid;
  v_session  uuid;
  v_se       uuid;
  v_out      jsonb := '[]'::jsonb;
  v_count    integer := 0;
  v_item     record;
  r          record;
begin
  if v_uid is null or not private.is_verified_trainer(v_uid) then
    raise exception 'only a verified trainer' using errcode = '42501';
  end if;
  select array_agg(distinct c) into v_clients from unnest(coalesce(p_client_ids, '{}')) c where c is not null;
  if v_clients is null or cardinality(v_clients) not between 1 and 30 then
    raise exception 'choose 1..30 clients' using errcode = '22023';
  end if;
  perform private.check_package_fields(p_title, p_sessions_total, v_starts, p_ends_on, p_note);

  if p_template_id is not null then
    if not exists (select 1 from public.package_templates where id = p_template_id and trainer_id = v_uid) then
      raise exception 'not your package' using errcode = '42501';
    end if;
    if not (select is_active from public.package_templates where id = p_template_id) then
      raise exception 'the package is not active' using errcode = '22023';
    end if;
  end if;
  if jsonb_typeof(v_plan) <> 'array' then
    raise exception 'the schedule must be an array' using errcode = '22023';
  end if;
  if jsonb_array_length(v_plan) > 0 and p_template_id is null then
    raise exception 'a package without a template has no workout plan' using errcode = '22023';
  end if;
  if jsonb_array_length(v_plan) > p_sessions_total then
    raise exception 'more workouts than sessions' using errcode = '22023';
  end if;
  for v_item in
    select (e ->> 'workout_template_id')::uuid as wid, (e ->> 'scheduled_on')::date as day from jsonb_array_elements(v_plan) e
  loop
    if v_item.wid is null or v_item.day is null
       or not exists (select 1 from public.package_template_workouts w where w.template_id = p_template_id and w.workout_template_id = v_item.wid) then
      raise exception 'only the workouts of the package' using errcode = '22023';
    end if;
    if v_item.day < v_starts or (p_ends_on is not null and v_item.day > p_ends_on) then
      raise exception 'a workout outside the package dates' using errcode = '22023';
    end if;
  end loop;

  -- every client: an active link of this trainer, no active package of this trainer (all or nothing)
  foreach v_client in array v_clients loop
    if not private.is_trainer_of(v_client) then
      raise exception 'only active clients of the trainer' using errcode = '42501';
    end if;
  end loop;
  perform 1 from public.client_packages where trainer_id = v_uid and client_id = any (v_clients) for update;
  select array_agg(client_id) into v_busy from public.client_packages
   where trainer_id = v_uid and client_id = any (v_clients) and status = 'active';
  if v_busy is not null then
    raise exception 'active_package_exists' using errcode = 'P0001', detail = array_to_string(v_busy, ',');
  end if;

  perform set_config('dba.package_assign_rpc', 'on', true);
  foreach v_client in array v_clients loop
    insert into public.client_packages (trainer_id, client_id, title, sessions_total, starts_on, ends_on, paid_at, paid_marked_by, note, template_id)
    values (v_uid, v_client, btrim(p_title), p_sessions_total, v_starts, p_ends_on,
            case when p_paid then now() end, case when p_paid then v_uid end, nullif(btrim(coalesce(p_note, '')), ''), p_template_id)
    returning id into v_pkg;

    for v_item in
      select (e ->> 'workout_template_id')::uuid as wid, (e ->> 'scheduled_on')::date as day
        from jsonb_array_elements(v_plan) with ordinality as t(e, n) order by n
    loop
      insert into public.workout_sessions (client_id, trainer_id, template_id, title, scheduled_on, assigned_package_id)
      select v_client, v_uid, wt.id, wt.title, v_item.day, v_pkg from public.workout_templates wt where wt.id = v_item.wid
      returning id into v_session;
      for r in
        select te.*, e.name as exercise_name
          from public.workout_template_exercises te
          join public.exercises e on e.id = te.exercise_id
         where te.template_id = v_item.wid
         order by te.position
      loop
        insert into public.session_exercises (session_id, exercise_id, name, position, notes, recommendation, video_url)
        values (v_session, r.exercise_id, r.exercise_name, r.position, r.notes, r.recommendation, r.video_url)
        returning id into v_se;
        insert into public.session_sets (session_exercise_id, set_number, target_reps, target_weight_kg, duration_seconds)
        select v_se, g, r.target_reps, r.target_weight_kg, null from generate_series(1, r.target_sets) as g;
      end loop;
      v_count := v_count + 1;
    end loop;

    insert into public.notifications (user_id, kind, client_package_id) values (v_client, 'package_assigned', v_pkg);
    v_out := v_out || jsonb_build_object('client_id', v_client, 'package_id', v_pkg);
  end loop;
  perform set_config('dba.package_assign_rpc', '', true);
  return jsonb_build_object('packages', v_out, 'sessions', v_count);
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. unassign_package
-- ---------------------------------------------------------------------------
create or replace function public.unassign_package(p_client_package_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.client_packages;
  v_cancelled integer;
  v_kept integer;
begin
  v := private.my_package_for_update(p_client_package_id);
  if v.status <> 'active' then
    raise exception 'the package is already closed' using errcode = '22023';
  end if;
  with c as (
    update public.workout_sessions
       set status = 'cancelled'
     where assigned_package_id = v.id and status = 'planned' and started_at is null and scheduled_on >= current_date
    returning 1)
  select count(*) into v_cancelled from c;
  select count(*) into v_kept from public.workout_sessions where assigned_package_id = v.id and status <> 'cancelled';
  update public.client_packages set status = 'closed', closed_at = now() where id = v.id;
  return jsonb_build_object('cancelled', v_cancelled, 'kept', v_kept);
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. list_package_template_clients
-- ---------------------------------------------------------------------------
create or replace function public.list_package_template_clients(p_template_id uuid)
returns table (package_id uuid, client_id uuid, client_name text, client_avatar_url text, sessions_total integer,
               sessions_used integer, sessions_left integer, starts_on date, ends_on date, paid boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.package_templates t where t.id = p_template_id and t.trainer_id = auth.uid()) then
    raise exception 'not your package' using errcode = '42501';
  end if;
  return query
  select p.id, p.client_id, coalesce(nullif(btrim(pr.full_name), ''), 'Клиент'), pr.avatar_url, p.sessions_total,
         p.sessions_used, p.sessions_total - p.sessions_used, p.starts_on, p.ends_on, p.paid_at is not null
    from public.client_packages p
    join public.profiles pr on pr.id = p.client_id
   where p.template_id = p_template_id and p.trainer_id = auth.uid() and p.status = 'active'
     and exists (select 1 from public.trainer_clients tc
                  where tc.trainer_id = p.trainer_id and tc.client_id = p.client_id and tc.status = 'active')
   order by 3;
end;
$$;

revoke all on function public.assign_package(uuid, uuid[], text, integer, date, date, boolean, text, jsonb) from public, anon;
revoke all on function public.unassign_package(uuid) from public, anon;
revoke all on function public.list_package_template_clients(uuid) from public, anon;
grant execute on function public.assign_package(uuid, uuid[], text, integer, date, date, boolean, text, jsonb) to authenticated;
grant execute on function public.unassign_package(uuid) to authenticated;
grant execute on function public.list_package_template_clients(uuid) to authenticated;
