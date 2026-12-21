-- Раунд 3, этап 3 — DBA-M19-4 «Клубный режим», часть 4 (owner-approved 2026-12-21).
--   * club_client_consents: the CLIENT alone grants / revokes «Мой клуб видит мой прогресс»
--     (grant_club_consent / revoke_club_consent; scope 'progress'). Without it no club branch opens
--     anything about the client's body or health (owner's decision 3). The consent works only while
--     the client's link is in that club, and it is revoked when the link leaves the club.
--   * The progress report (M18) gets the club branch: the club's owner / admin with the consent —
--     workouts, weight, working weights, the club package; NEVER photos, the questionnaire or chat.
--     The export is logged in report_exports (the client sees who) and in the club journal.
--   * get_club_dashboard(club, from, to): staff only, aggregates only — trainers (clients, planned /
--     done workouts), active clients, packages (unpaid, ending), retention (4 weeks in a row).
--   * club_audit_log: memberships, club links, consents, club payments, reminder defaults, club
--     reports — written by triggers / RPCs only; read by the club's staff and the platform admin;
--     list_club_audit names the actor and the target.
--   * Fix of 20261221120000: deleting a club clears client_packages.club_id (the guard trigger kept
--     a reference to the deleted club).
-- Forward-only, additive.

-- ---------------------------------------------------------------------------
-- 0. client_packages.club_id follows the deletion of the club
-- ---------------------------------------------------------------------------
create or replace function private.client_package_club()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    select tc.club_id into new.club_id
      from public.trainer_clients tc
     where tc.trainer_id = new.trainer_id and tc.client_id = new.client_id and tc.status = 'active'
     limit 1;
  elsif new.club_id is distinct from old.club_id
        and coalesce(current_setting('dba.club_link_rpc', true), '') <> 'on'
        and not (new.club_id is null and not exists (select 1 from public.clubs c where c.id = old.club_id)) then
    new.club_id := old.club_id;
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 1. The club journal
-- ---------------------------------------------------------------------------
create table public.club_audit_log (
  id          bigint generated always as identity primary key,
  club_id     uuid not null references public.clubs (id) on delete cascade,
  actor_id    uuid references public.profiles (id) on delete set null,
  action      text not null check (action ~ '^[a-z_]{3,40}$'),
  target_id   uuid,
  created_at  timestamptz not null default now()
);
create index club_audit_log_club_idx on public.club_audit_log (club_id, created_at desc, id desc);
comment on table public.club_audit_log is
  'DBA-M19-4: what happened in a club (members, club clients, consents, club payments, reminder defaults, club reports). Written by triggers / RPCs only.';
alter table public.club_audit_log enable row level security;
revoke all on public.club_audit_log from public, anon, authenticated;
grant select on public.club_audit_log to authenticated;
grant select, insert, update, delete on public.club_audit_log to service_role;
create policy club_audit_log_select on public.club_audit_log
  for select to authenticated
  using (private.is_club_staff(club_id) or private.is_platform_admin());

-- Writes one journal line unless the club is gone (a club being deleted logs nothing).
create or replace function private.club_audit(p_club_id uuid, p_action text, p_target_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_club_id is null or not exists (select 1 from public.clubs c where c.id = p_club_id) then
    return;
  end if;
  insert into public.club_audit_log (club_id, actor_id, action, target_id)
  values (p_club_id,
          (select p.id from public.profiles p where p.id = auth.uid()),
          p_action, p_target_id);
end;
$$;
revoke all on function private.club_audit(uuid, text, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Consents
-- ---------------------------------------------------------------------------
create table public.club_client_consents (
  club_id     uuid not null references public.clubs (id) on delete cascade,
  client_id   uuid not null references public.profiles (id) on delete cascade,
  scope       text not null default 'progress' check (scope in ('progress')),
  granted_at  timestamptz not null default now(),
  revoked_at  timestamptz,
  primary key (club_id, client_id, scope),
  constraint club_client_consents_order_chk check (revoked_at is null or revoked_at >= granted_at)
);
create index club_client_consents_client_idx on public.club_client_consents (client_id);
comment on table public.club_client_consents is
  'DBA-M19-4: the client''s own, revocable consent that the club sees their progress (scope progress). Written by grant_club_consent / revoke_club_consent and the link triggers only.';
alter table public.club_client_consents enable row level security;
revoke all on public.club_client_consents from public, anon, authenticated;
grant select on public.club_client_consents to authenticated;
grant select, insert, update, delete on public.club_client_consents to service_role;
create policy club_client_consents_select on public.club_client_consents
  for select to authenticated
  using (client_id = (select auth.uid()) or private.is_club_staff(club_id));

-- The consent is in force: not revoked AND the client's active link is in that club.
create or replace function private.club_consent(p_client_id uuid, p_club_id uuid, p_scope text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.club_client_consents c
                  where c.club_id = p_club_id and c.client_id = p_client_id and c.scope = p_scope and c.revoked_at is null)
     and exists (select 1 from public.trainer_clients tc
                  where tc.client_id = p_client_id and tc.club_id = p_club_id and tc.status = 'active');
$$;
revoke all on function private.club_consent(uuid, uuid, text) from public, anon;
grant execute on function private.club_consent(uuid, uuid, text) to authenticated, service_role;

-- The caller is staff of a club of the client that has the client's progress consent.
create or replace function private.club_sees_progress(p_client_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.trainer_clients tc
                  where tc.client_id = p_client_id and tc.status = 'active' and tc.club_id is not null
                    and private.is_club_staff(tc.club_id)
                    and private.club_consent(p_client_id, tc.club_id, 'progress'));
$$;
revoke all on function private.club_sees_progress(uuid) from public, anon;
grant execute on function private.club_sees_progress(uuid) to authenticated, service_role;

create or replace function public.grant_club_consent(p_club_id uuid, p_scope text default 'progress')
returns public.club_client_consents
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.club_client_consents;
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  if p_scope is distinct from 'progress' then
    raise exception 'unknown consent scope' using errcode = '22023';
  end if;
  if not exists (select 1 from public.trainer_clients tc
                  where tc.client_id = auth.uid() and tc.club_id = p_club_id and tc.status = 'active') then
    raise exception 'only a client of the club gives this consent' using errcode = '42501';
  end if;
  insert into public.club_client_consents (club_id, client_id, scope)
  values (p_club_id, auth.uid(), p_scope)
  on conflict (club_id, client_id, scope) do update set granted_at = now(), revoked_at = null
  returning * into v;
  perform private.club_audit(p_club_id, 'consent_granted', auth.uid());
  return v;
end;
$$;
revoke all on function public.grant_club_consent(uuid, text) from public, anon;
grant execute on function public.grant_club_consent(uuid, text) to authenticated;

create or replace function public.revoke_club_consent(p_club_id uuid, p_scope text default 'progress')
returns public.club_client_consents
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.club_client_consents;
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  update public.club_client_consents
     set revoked_at = now()
   where club_id = p_club_id and client_id = auth.uid() and scope = coalesce(p_scope, 'progress') and revoked_at is null
  returning * into v;
  if found then
    perform private.club_audit(p_club_id, 'consent_revoked', auth.uid());
  end if;
  return v;
end;
$$;
revoke all on function public.revoke_club_consent(uuid, text) from public, anon;
grant execute on function public.revoke_club_consent(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Journal triggers
-- ---------------------------------------------------------------------------
create or replace function private.audit_club_membership()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' or new.status is distinct from old.status then
    perform private.club_audit(new.club_id, 'member_' || new.status::text, new.user_id);
  end if;
  return null;
end;
$$;
create trigger club_memberships_audit after insert or update of status on public.club_memberships
  for each row execute function private.audit_club_membership();

-- Club links: proposed / joined / left. Leaving the club (or the link ending) revokes the consent.
create or replace function private.audit_trainer_client_club()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_left uuid;
begin
  if tg_op = 'INSERT' then
    if new.club_id is not null then
      perform private.club_audit(new.club_id, 'client_joined', new.client_id);
    end if;
    return null;
  end if;
  if new.club_proposed_id is not null and new.club_proposed_id is distinct from old.club_proposed_id then
    perform private.club_audit(new.club_proposed_id, 'client_proposed', new.client_id);
  end if;
  if old.club_id is not null and (new.club_id is distinct from old.club_id or (old.status = 'active' and new.status <> 'active')) then
    v_left := old.club_id;
    perform private.club_audit(v_left, 'client_left', old.client_id);
    update public.club_client_consents
       set revoked_at = now()
     where club_id = v_left and client_id = old.client_id and revoked_at is null
       and not exists (select 1 from public.trainer_clients o
                        where o.client_id = old.client_id and o.club_id = v_left and o.status = 'active' and o.id <> old.id);
  end if;
  if new.club_id is not null and new.club_id is distinct from old.club_id then
    perform private.club_audit(new.club_id, 'client_joined', new.client_id);
  end if;
  return null;
end;
$$;
create trigger trainer_clients_club_audit after insert or update of club_id, club_proposed_id, status on public.trainer_clients
  for each row execute function private.audit_trainer_client_club();

create or replace function private.audit_club_package_paid()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.club_id is not null and (old.paid_at is null) <> (new.paid_at is null) then
    perform private.club_audit(new.club_id, case when new.paid_at is null then 'package_unpaid' else 'package_paid' end, new.id);
  end if;
  return null;
end;
$$;
create trigger client_packages_club_audit after update of paid_at on public.client_packages
  for each row execute function private.audit_club_package_paid();

create or replace function private.audit_club_reminder_defaults()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.club_audit(new.club_id, 'reminders_set', null);
  return null;
end;
$$;
create trigger club_reminder_defaults_audit after insert or update on public.club_reminder_defaults
  for each row execute function private.audit_club_reminder_defaults();

-- A report exported by the club (not by the client, not by the trainer) goes to the club journal.
create or replace function private.audit_club_report_export()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_club uuid;
begin
  if new.generated_by is null or new.generated_by = new.client_id or private.is_trainer_of(new.client_id) then
    return null;
  end if;
  for v_club in
    select distinct tc.club_id from public.trainer_clients tc
     where tc.client_id = new.client_id and tc.status = 'active' and tc.club_id is not null
       and private.is_club_staff(tc.club_id) and private.club_consent(new.client_id, tc.club_id, 'progress')
  loop
    perform private.club_audit(v_club, 'report_exported', new.client_id);
  end loop;
  return null;
end;
$$;
create trigger report_exports_club_audit after insert on public.report_exports
  for each row execute function private.audit_club_report_export();

-- ---------------------------------------------------------------------------
-- 4. The progress report: the club branch
-- ---------------------------------------------------------------------------
create or replace function private.can_view_progress_report(p_client_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select auth.uid() is not null
     and (p_client_id = auth.uid() or private.is_trainer_of(p_client_id) or private.club_sees_progress(p_client_id));
$$;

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
  v_club_view boolean := false;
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
    raise exception 'only the client, their active trainer or their club (with consent) can build the report' using errcode = '42501';
  end if;
  -- DBA-M19-4: the club's owner / admin with the client's consent (not the client, not the trainer)
  v_club_view := not v_self and not private.is_trainer_of(p_client_id);
  perform private.check_report_period(p_from, p_to);

  select jsonb_build_object('id', p.id, 'full_name', p.full_name) into v_client
    from public.profiles p where p.id = p_client_id;
  select jsonb_build_object('id', p.id, 'full_name', p.full_name) into v_trainer
    from public.trainer_clients tc join public.profiles p on p.id = tc.trainer_id
   where tc.client_id = p_client_id and tc.status = 'active'
     and (v_self or tc.trainer_id = auth.uid() or (v_club_view and tc.club_id is not null and private.is_club_staff(tc.club_id)))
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
    if v_club_view then
      v_photos_hidden := true; -- photos never go to the club
    elsif v_self or coalesce((select p.photos_visible_to_trainer from public.profiles p where p.id = p_client_id), false) then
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
     where cp.client_id = p_client_id and cp.status = 'active' and (v_self or cp.trainer_id = auth.uid() or (v_club_view and cp.club_id is not null and private.is_club_staff(cp.club_id)))
     order by cp.created_at desc limit 1;
    v_package := coalesce(v_package, 'null'::jsonb);
  end if;

  return jsonb_build_object(
    'client', v_client, 'trainer', coalesce(v_trainer, 'null'::jsonb),
    'period', jsonb_build_object('from', p_from, 'to', p_to),
    'generated_at', now(),
    'summary', v_summary, 'weight', v_weight, 'exercises', v_exercises, 'weeks', v_weeks,
    'photos', v_photos, 'photos_hidden', v_photos_hidden, 'package', v_package,
    'viewer', case when v_self then 'client' when v_club_view then 'club' else 'trainer' end);
end;
$$;
revoke all on function public.get_progress_report(uuid, date, date, boolean, boolean) from public, anon;
grant execute on function public.get_progress_report(uuid, date, date, boolean, boolean) to authenticated;
-- ---------------------------------------------------------------------------
-- 5. The journal with names, the dashboard
-- ---------------------------------------------------------------------------
create or replace function public.list_club_audit(p_club_id uuid, p_limit integer default 50)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (private.is_club_staff(p_club_id) or private.is_platform_admin()) then
    raise exception 'only the club''s owner or admin reads the journal' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', a.id, 'created_at', a.created_at, 'action', a.action,
             'actor_name', ap.full_name,
             'target_name', coalesce(tp.full_name, case when pk.id is not null then pk.title end))
           order by a.created_at desc, a.id desc)
      from (select * from public.club_audit_log l where l.club_id = p_club_id
             order by l.created_at desc, l.id desc limit least(greatest(coalesce(p_limit, 50), 1), 200)) a
      left join public.profiles ap on ap.id = a.actor_id
      left join public.profiles tp on tp.id = a.target_id
      left join public.client_packages pk on pk.id = a.target_id and pk.club_id = p_club_id), '[]'::jsonb);
end;
$$;
revoke all on function public.list_club_audit(uuid, integer) from public, anon;
grant execute on function public.list_club_audit(uuid, integer) to authenticated;

create or replace function public.get_club_dashboard(p_club_id uuid, p_from date default null, p_to date default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_to date := coalesce(p_to, current_date);
  v_from date := coalesce(p_from, coalesce(p_to, current_date) - 29);
  v_trainers jsonb;
  v_totals jsonb;
  v_packages jsonb;
  v_clients integer;
  v_retained integer;
begin
  if not private.is_club_staff(p_club_id) then
    raise exception 'only the club''s owner or admin sees the dashboard' using errcode = '42501';
  end if;
  perform private.check_report_period(v_from, v_to);

  -- active trainers of the club with their club clients and the club clients' workouts of the period
  with tr as (
    select m.user_id, p.full_name
      from public.club_memberships m join public.profiles p on p.id = m.user_id
     where m.club_id = p_club_id and m.role = 'trainer' and m.status = 'active'
  ), links as (
    select tc.trainer_id, tc.client_id from public.trainer_clients tc
     where tc.club_id = p_club_id and tc.status = 'active'
  ), ses as (
    select s.trainer_id, s.status from public.workout_sessions s
      join links l on l.trainer_id = s.trainer_id and l.client_id = s.client_id
     where coalesce(s.scheduled_on, s.completed_at::date) between v_from and v_to
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'trainer_id', t.user_id, 'full_name', t.full_name,
           'clients', (select count(*) from links l where l.trainer_id = t.user_id),
           'planned', (select count(*) from ses x where x.trainer_id = t.user_id and x.status <> 'cancelled'),
           'completed', (select count(*) from ses x where x.trainer_id = t.user_id and x.status = 'completed'))
         order by t.full_name), '[]'::jsonb),
         jsonb_build_object(
           'trainers', (select count(*) from tr),
           'planned', (select count(*) from ses x where x.status <> 'cancelled'),
           'completed', (select count(*) from ses x where x.status = 'completed'))
    into v_trainers, v_totals
    from tr t;

  select count(distinct tc.client_id) into v_clients
    from public.trainer_clients tc where tc.club_id = p_club_id and tc.status = 'active';

  -- retention: active club clients with a completed workout in each of the 4 weeks up to v_to
  select count(*) into v_retained
    from (select distinct tc.client_id, tc.trainer_id from public.trainer_clients tc
           where tc.club_id = p_club_id and tc.status = 'active') c
   where (select count(distinct (v_to - coalesce(s.scheduled_on, s.completed_at::date)) / 7)
            from public.workout_sessions s
           where s.client_id = c.client_id and s.trainer_id = c.trainer_id and s.status = 'completed'
             and coalesce(s.scheduled_on, s.completed_at::date) between v_to - 27 and v_to) = 4;

  select jsonb_build_object(
           'active', count(*),
           'unpaid', count(*) filter (where cp.paid_at is null),
           'ending', count(*) filter (where cp.sessions_total - cp.sessions_used <= 2
                                        or (cp.ends_on is not null and cp.ends_on <= current_date + 14)))
    into v_packages
    from public.client_packages cp
   where cp.club_id = p_club_id and cp.status = 'active' and private.package_in_club(cp);

  return jsonb_build_object(
    'period', jsonb_build_object('from', v_from, 'to', v_to),
    'trainers', v_trainers,
    'totals', v_totals || jsonb_build_object(
      'clients', v_clients,
      'adherence_pct', case when (v_totals->>'planned')::int > 0
                            then round((v_totals->>'completed')::int * 100.0 / (v_totals->>'planned')::int) end,
      'retained_4w', v_retained,
      'retention_pct', case when v_clients > 0 then round(v_retained * 100.0 / v_clients) end),
    'packages', v_packages);
end;
$$;
revoke all on function public.get_club_dashboard(uuid, date, date) from public, anon;
grant execute on function public.get_club_dashboard(uuid, date, date) to authenticated;
