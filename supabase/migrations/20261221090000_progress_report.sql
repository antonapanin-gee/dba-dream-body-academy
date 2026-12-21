-- Раунд 3, этап 3 — DBA-M18 «PDF-отчёт прогресса клиента» (owner-approved 2026-12-21).
--   * public.get_progress_report(client, from, to, photos default false, package default false)
--     -> jsonb: header, summary (due / done / skipped / % / tonnage / weight change), weight points,
--     working weights (up to 8 exercises: first -> last execution, best, plan), weeks of the period,
--     photos (first and last of the period — only when ticked, and for the trainer only while the
--     client shows photos to the trainer), the active package (only when ticked).
--     NEVER anything from the questionnaire (medical block, goals) or the chat.
--     Who: the client himself or his ACTIVE trainer (private.can_view_progress_report — M19 adds the
--     club branch with the client's consent). Period: from <= to, at most 366 days (22023).
--   * public.report_exports — who exported whose report, for which period and which sections;
--     written only by log_report_export (same access rule); read by the client and the author.
--     The files themselves are never stored on the server.

create or replace function private.can_view_progress_report(p_client_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select auth.uid() is not null and (p_client_id = auth.uid() or private.is_trainer_of(p_client_id));
$$;
revoke all on function private.can_view_progress_report(uuid) from public, anon;
grant execute on function private.can_view_progress_report(uuid) to authenticated, service_role;

create or replace function private.check_report_period(p_from date, p_to date)
returns void
language plpgsql immutable set search_path = ''
as $$
begin
  if p_from is null or p_to is null or p_to < p_from then
    raise exception 'the period must start before it ends' using errcode = '22023';
  end if;
  if p_to - p_from > 366 then
    raise exception 'the period is at most 366 days' using errcode = '22023';
  end if;
end;
$$;
revoke all on function private.check_report_period(date, date) from public, anon;

create or replace function public.get_progress_report(
  p_client_id uuid, p_from date, p_to date, p_photos boolean default false, p_package boolean default false)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_self boolean := p_client_id = auth.uid();
  v_client jsonb;
  v_trainer jsonb;
  v_summary jsonb;
  v_weight jsonb;
  v_exercises jsonb;
  v_weeks jsonb;
  v_photos jsonb := 'null'::jsonb;
  v_photos_hidden boolean := false;
  v_package jsonb := 'null'::jsonb;
  v_due integer;
  v_done integer;
  v_skipped integer;
  v_tonnage numeric;
  v_w_start numeric;
  v_w_end numeric;
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  if not private.can_view_progress_report(p_client_id) then
    raise exception 'only the client or their active trainer can build the report' using errcode = '42501';
  end if;
  perform private.check_report_period(p_from, p_to);

  select jsonb_build_object('id', p.id, 'full_name', p.full_name) into v_client
    from public.profiles p where p.id = p_client_id;
  select jsonb_build_object('id', p.id, 'full_name', p.full_name) into v_trainer
    from public.trainer_clients tc join public.profiles p on p.id = tc.trainer_id
   where tc.client_id = p_client_id and tc.status = 'active'
     and (v_self or tc.trainer_id = auth.uid())
   order by (tc.trainer_id = auth.uid()) desc, tc.started_at
   limit 1;

  -- workouts due in the period (by date; not cancelled), done, skipped; tonnage of the done ones
  select count(*) filter (where s.status <> 'cancelled'),
         count(*) filter (where s.status = 'completed'),
         count(*) filter (where s.status = 'skipped')
    into v_due, v_done, v_skipped
    from public.workout_sessions s
   where s.client_id = p_client_id
     and coalesce(s.scheduled_on, s.completed_at::date) between p_from and p_to;
  select coalesce(sum(ss.reps * ss.weight_kg), 0) into v_tonnage
    from public.workout_sessions s
    join public.session_exercises se on se.session_id = s.id
    join public.session_sets ss on ss.session_exercise_id = se.id
   where s.client_id = p_client_id and s.status = 'completed'
     and ss.is_completed and ss.reps is not null and ss.weight_kg is not null
     and coalesce(s.scheduled_on, s.completed_at::date) between p_from and p_to;

  select coalesce(jsonb_agg(jsonb_build_object('measured_at', m.measured_at, 'weight_kg', m.weight_kg) order by m.measured_at), '[]'::jsonb),
         (array_agg(m.weight_kg order by m.measured_at))[1],
         (array_agg(m.weight_kg order by m.measured_at desc))[1]
    into v_weight, v_w_start, v_w_end
    from public.body_measurements m
   where m.client_id = p_client_id and m.measured_at::date between p_from and p_to;

  v_summary := jsonb_build_object(
    'planned', v_due, 'completed', v_done, 'skipped', v_skipped,
    'adherence_pct', case when v_due > 0 then round(v_done * 100.0 / v_due) end,
    'tonnage_kg', v_tonnage,
    'weight_start', v_w_start, 'weight_end', v_w_end,
    'weight_delta', case when v_w_start is not null and v_w_end is not null then v_w_end - v_w_start end);

  -- working weights: exercises done in completed workouts of the period, most frequent first
  with execs as (
    select coalesce(se.exercise_id::text, lower(btrim(se.name))) as k, se.name, s.id as session_id,
           coalesce(s.scheduled_on, s.completed_at::date) as on_date, s.completed_at,
           count(*) filter (where ss.is_completed) as sets_done,
           max(ss.weight_kg) filter (where ss.is_completed) as top_weight,
           (array_agg(ss.reps order by ss.weight_kg desc nulls last, ss.set_number) filter (where ss.is_completed))[1] as top_reps,
           max(ss.target_weight_kg) as plan_weight
      from public.workout_sessions s
      join public.session_exercises se on se.session_id = s.id
      join public.session_sets ss on ss.session_exercise_id = se.id
     where s.client_id = p_client_id and s.status = 'completed'
       and coalesce(s.scheduled_on, s.completed_at::date) between p_from and p_to
     group by 1, se.name, s.id, 4, s.completed_at
    having count(*) filter (where ss.is_completed) > 0
  ), agg as (
    select x.k,
           (array_agg(x.name order by x.on_date desc, x.completed_at desc nulls last))[1] as name,
           count(distinct x.session_id) as times,
           (array_agg(jsonb_build_object('on', x.on_date, 'sets', x.sets_done, 'top_weight', x.top_weight, 'top_reps', x.top_reps, 'plan_weight', x.plan_weight)
              order by x.on_date, x.completed_at nulls first))[1] as first,
           (array_agg(jsonb_build_object('on', x.on_date, 'sets', x.sets_done, 'top_weight', x.top_weight, 'top_reps', x.top_reps, 'plan_weight', x.plan_weight)
              order by x.on_date desc, x.completed_at desc nulls last))[1] as last,
           (array_agg(jsonb_build_object('on', x.on_date, 'weight', x.top_weight, 'reps', x.top_reps)
              order by x.top_weight desc nulls last, x.on_date desc))[1] as best,
           max(x.on_date) as last_on
      from execs x group by x.k
  )
  select coalesce(jsonb_agg(jsonb_build_object('name', a.name, 'times', a.times, 'first', a.first, 'last', a.last, 'best', a.best)
                            order by a.times desc, a.last_on desc), '[]'::jsonb)
    into v_exercises
    from (select * from agg order by times desc, last_on desc limit 8) a;

  -- weeks of the period (Monday starts), zero weeks included
  select coalesce(jsonb_agg(jsonb_build_object('week_start', w.ws, 'planned', w.planned, 'completed', w.completed, 'tonnage_kg', w.tonnage)
                            order by w.ws), '[]'::jsonb)
    into v_weeks
    from (
      select g.ws::date as ws,
             (select count(*) from public.workout_sessions s
               where s.client_id = p_client_id and s.status <> 'cancelled'
                 and coalesce(s.scheduled_on, s.completed_at::date) between greatest(g.ws::date, p_from) and least(g.ws::date + 6, p_to)) as planned,
             (select count(*) from public.workout_sessions s
               where s.client_id = p_client_id and s.status = 'completed'
                 and coalesce(s.scheduled_on, s.completed_at::date) between greatest(g.ws::date, p_from) and least(g.ws::date + 6, p_to)) as completed,
             (select coalesce(sum(ss.reps * ss.weight_kg), 0)
                from public.workout_sessions s
                join public.session_exercises se on se.session_id = s.id
                join public.session_sets ss on ss.session_exercise_id = se.id
               where s.client_id = p_client_id and s.status = 'completed'
                 and ss.is_completed and ss.reps is not null and ss.weight_kg is not null
                 and coalesce(s.scheduled_on, s.completed_at::date) between greatest(g.ws::date, p_from) and least(g.ws::date + 6, p_to)) as tonnage
        from generate_series(date_trunc('week', p_from), date_trunc('week', p_to), interval '1 week') as g(ws)
    ) w;

  if p_photos then
    if v_self or coalesce((select p.photos_visible_to_trainer from public.profiles p where p.id = p_client_id), false) then
      select case when count(*) = 0 then 'null'::jsonb else jsonb_build_object(
               'count', count(*),
               'first', (array_agg(jsonb_build_object('id', ph.id, 'taken_on', ph.taken_on, 'angle', ph.angle, 'storage_path', ph.storage_path)
                           order by ph.taken_on, ph.created_at))[1],
               'last',  (array_agg(jsonb_build_object('id', ph.id, 'taken_on', ph.taken_on, 'angle', ph.angle, 'storage_path', ph.storage_path)
                           order by ph.taken_on desc, ph.created_at desc))[1]) end
        into v_photos
        from public.progress_photos ph
       where ph.client_id = p_client_id and ph.taken_on between p_from and p_to;
    else
      v_photos_hidden := true;
    end if;
  end if;

  if p_package then
    select jsonb_build_object('title', cp.title, 'sessions_total', cp.sessions_total, 'sessions_used', cp.sessions_used,
                              'starts_on', cp.starts_on, 'ends_on', cp.ends_on, 'paid_at', cp.paid_at)
      into v_package
      from public.client_packages cp
     where cp.client_id = p_client_id and cp.status = 'active' and (v_self or cp.trainer_id = auth.uid())
     order by cp.created_at desc limit 1;
    v_package := coalesce(v_package, 'null'::jsonb);
  end if;

  return jsonb_build_object(
    'client', v_client, 'trainer', coalesce(v_trainer, 'null'::jsonb),
    'period', jsonb_build_object('from', p_from, 'to', p_to),
    'generated_at', now(),
    'summary', v_summary, 'weight', v_weight, 'exercises', v_exercises, 'weeks', v_weeks,
    'photos', v_photos, 'photos_hidden', v_photos_hidden, 'package', v_package);
end;
$$;
revoke all on function public.get_progress_report(uuid, date, date, boolean, boolean) from public, anon;
grant execute on function public.get_progress_report(uuid, date, date, boolean, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- The export journal
-- ---------------------------------------------------------------------------
create table public.report_exports (
  id                uuid primary key default gen_random_uuid(),
  client_id         uuid not null references public.profiles (id) on delete cascade,
  generated_by      uuid references public.profiles (id) on delete set null,
  generated_by_name text check (char_length(generated_by_name) <= 200),
  period_from       date not null,
  period_to         date not null,
  sections          text[] not null default '{}'
    check (sections <@ array['summary', 'weight', 'exercises', 'weeks', 'photos', 'package']::text[]),
  created_at        timestamptz not null default now(),
  constraint report_exports_period_chk check (period_to >= period_from)
);
create index report_exports_client_idx on public.report_exports (client_id, created_at desc);
create index report_exports_author_idx on public.report_exports (generated_by, created_at desc);
comment on table public.report_exports is
  'DBA-M18: who exported whose progress report (PDF), for which period and sections. Written by log_report_export only.';
alter table public.report_exports enable row level security;
revoke all on public.report_exports from public, anon, authenticated;
grant select on public.report_exports to authenticated;
grant select, insert, update, delete on public.report_exports to service_role;
create policy report_exports_select on public.report_exports
  for select to authenticated
  using (client_id = (select auth.uid()) or generated_by = (select auth.uid()));

create or replace function public.log_report_export(p_client_id uuid, p_from date, p_to date, p_sections text[])
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if not private.can_view_progress_report(p_client_id) then
    raise exception 'only the client or their active trainer can export the report' using errcode = '42501';
  end if;
  perform private.check_report_period(p_from, p_to);
  if p_sections is null or not (p_sections <@ array['summary', 'weight', 'exercises', 'weeks', 'photos', 'package']::text[]) then
    raise exception 'unknown report section' using errcode = '22023';
  end if;
  insert into public.report_exports (client_id, generated_by, generated_by_name, period_from, period_to, sections)
  select p_client_id, auth.uid(), p.full_name, p_from, p_to, p_sections
    from public.profiles p where p.id = auth.uid()
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.log_report_export(uuid, date, date, text[]) from public, anon;
grant execute on function public.log_report_export(uuid, date, date, text[]) to authenticated;
