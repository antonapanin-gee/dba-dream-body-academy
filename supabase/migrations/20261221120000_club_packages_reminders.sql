-- Раунд 3, этап 3 — DBA-M19-3 «Клубный режим»: club packages, the club cash desk, club reminder defaults.
--   * client_packages.club_id: a package of a club client belongs to the club too — taken from the
--     trainer–client link when the trainer creates it, and set on the active package when the client
--     agrees to train in the club (respond_club_link). Never taken from the app.
--   * Club staff (owner / admin) read the club's packages and mark payment exactly like the trainer
--     (owner's decision 4) — set_package_paid only; title, sessions, closing stay the trainer's. Only
--     while the client is still the club's (the link is in the club); a trainer who left takes the
--     clients and the cash desk with them, the old rows keep club_id as the club's history.
--   * club_reminder_defaults (club_id pk): staff set them (set_club_reminder_defaults); the club's
--     trainers read them. Effective reminders for a workout: the trainer's own settings if any, else
--     the defaults of the club the link is in, else off (private.effective_reminders). The queue and
--     the e-mail claim use it; solo trainers behave exactly as before.
--   * get_club_overview also returns the club's active packages (names, payment, who marked it)
--     and the reminder defaults.
-- Forward-only, additive.

alter table public.client_packages
  add column club_id uuid references public.clubs (id) on delete set null;
comment on column public.client_packages.club_id is
  'DBA-M19-3: the club of the trainer–client link when the package was made (or when the client agreed); set by triggers / RPCs only.';
create index client_packages_club_idx on public.client_packages (club_id) where club_id is not null;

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
  elsif new.club_id is distinct from old.club_id and coalesce(current_setting('dba.club_link_rpc', true), '') <> 'on' then
    new.club_id := old.club_id;
  end if;
  return new;
end;
$$;
create trigger client_packages_club before insert or update of club_id on public.client_packages
  for each row execute function private.client_package_club();

-- The package is the club's and its client is still the club's (link in the club).
create or replace function private.package_in_club(p public.client_packages)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select p.club_id is not null and exists (
    select 1 from public.trainer_clients tc
     where tc.trainer_id = p.trainer_id and tc.client_id = p.client_id
       and tc.club_id = p.club_id and tc.status = 'active');
$$;
revoke all on function private.package_in_club(public.client_packages) from public, anon;
grant execute on function private.package_in_club(public.client_packages) to authenticated, service_role;

create policy client_packages_club_select on public.client_packages
  for select to authenticated
  using (club_id is not null and private.is_club_staff(club_id) and private.package_in_club(client_packages));

-- set_package_paid: the trainer (as before) or the club's staff. Body of 20261220100000 + the club branch.
create or replace function public.set_package_paid(p_id uuid, p_paid boolean)
returns public.client_packages
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.client_packages;
begin
  select * into v from public.client_packages where id = p_id for update;
  if not found or not (v.trainer_id = auth.uid()
                       or (v.club_id is not null and private.is_club_staff(v.club_id) and private.package_in_club(v))) then
    raise exception 'not your package' using errcode = '42501';
  end if;
  if p_paid is null then
    raise exception 'p_paid is required' using errcode = '22023';
  end if;
  update public.client_packages
     set paid_at = case when p_paid then coalesce(paid_at, now()) end,
         paid_marked_by = case when p_paid then auth.uid() end
   where id = p_id
  returning * into v;
  return v;
end;
$$;

-- respond_club_link: body of 20261221110000 + the active package follows the client into the club.
create or replace function public.respond_club_link(p_link_id uuid, p_accept boolean)
returns public.trainer_clients
language plpgsql
security definer
set search_path = ''
as $$
declare
  t public.trainer_clients;
  v_club uuid;
begin
  select * into t from public.trainer_clients where id = p_link_id for update;
  if not found or t.client_id is distinct from auth.uid() then
    raise exception 'only the client answers' using errcode = '42501';
  end if;
  if t.club_proposed_id is null then
    raise exception 'there is no club proposal' using errcode = '22023';
  end if;
  v_club := t.club_proposed_id;
  if p_accept and not (t.status = 'active' and private.is_verified_club(v_club) and private.is_club_trainer(v_club, t.trainer_id)) then
    raise exception 'the proposal is no longer valid' using errcode = '22023';
  end if;
  perform set_config('dba.club_link_rpc', 'on', true);
  update public.trainer_clients
     set club_id = case when p_accept then v_club else club_id end,
         club_proposed_id = null, club_proposed_at = null
   where id = p_link_id
   returning * into t;
  if p_accept then
    update public.client_packages
       set club_id = v_club
     where trainer_id = t.trainer_id and client_id = t.client_id and status = 'active';
  end if;
  perform set_config('dba.club_link_rpc', '', true);
  return t;
end;
$$;

-- ---------------------------------------------------------------------------
-- Club reminder defaults
-- ---------------------------------------------------------------------------
create table public.club_reminder_defaults (
  club_id     uuid primary key references public.clubs (id) on delete cascade,
  day_before  boolean not null default true,
  hour_before boolean not null default true,
  email       boolean not null default true,
  updated_by  uuid references public.profiles (id) on delete set null,
  updated_at  timestamptz not null default now()
);
comment on table public.club_reminder_defaults is
  'DBA-M19-3: workout reminders for the club''s clients when their trainer has no own settings. No row = off.';
create trigger club_reminder_defaults_updated_at before update on public.club_reminder_defaults
  for each row execute function private.set_updated_at();
alter table public.club_reminder_defaults enable row level security;
revoke all on public.club_reminder_defaults from public, anon, authenticated;
grant select on public.club_reminder_defaults to authenticated;
grant select, insert, update, delete on public.club_reminder_defaults to service_role;
create policy club_reminder_defaults_select on public.club_reminder_defaults
  for select to authenticated
  using (private.is_club_staff(club_id) or private.is_club_trainer(club_id, (select auth.uid())));

create or replace function public.set_club_reminder_defaults(p_club_id uuid, p_day_before boolean, p_hour_before boolean, p_email boolean)
returns public.club_reminder_defaults
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.club_reminder_defaults;
begin
  if not private.is_club_staff(p_club_id) then
    raise exception 'club staff only' using errcode = '42501';
  end if;
  if p_day_before is null or p_hour_before is null or p_email is null then
    raise exception 'all three settings are required' using errcode = '22023';
  end if;
  insert into public.club_reminder_defaults (club_id, day_before, hour_before, email, updated_by)
  values (p_club_id, p_day_before, p_hour_before, p_email, auth.uid())
  on conflict (club_id) do update
    set day_before = excluded.day_before, hour_before = excluded.hour_before, email = excluded.email,
        updated_by = excluded.updated_by
  returning * into v;
  return v;
end;
$$;
revoke all on function public.set_club_reminder_defaults(uuid, boolean, boolean, boolean) from public, anon;
grant execute on function public.set_club_reminder_defaults(uuid, boolean, boolean, boolean) to authenticated;

-- The reminders a trainer's workout for this client gets: own settings, else the link's club, else none.
create or replace function private.effective_reminders(p_trainer_id uuid, p_client_id uuid)
returns table (day_before boolean, hour_before boolean, email boolean)
language sql stable security definer set search_path = ''
as $$
  select r.day_before, r.hour_before, r.email
    from public.trainer_reminder_settings r where r.trainer_id = p_trainer_id
  union all
  select d.day_before, d.hour_before, d.email
    from public.trainer_clients tc
    join public.club_reminder_defaults d on d.club_id = tc.club_id
   where tc.trainer_id = p_trainer_id and tc.client_id = p_client_id and tc.status = 'active'
     and not exists (select 1 from public.trainer_reminder_settings r2 where r2.trainer_id = p_trainer_id)
  limit 1;
$$;
revoke all on function private.effective_reminders(uuid, uuid) from public, anon, authenticated;
grant execute on function private.effective_reminders(uuid, uuid) to service_role;

-- Body of 20261220110000; the settings come from private.effective_reminders.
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
      cross join lateral private.effective_reminders(ws.trainer_id, ws.client_id) r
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

-- Body of 20261220110000; the e-mail switch comes from private.effective_reminders.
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
      cross join lateral private.effective_reminders(ws.trainer_id, ws.client_id) r
     where n.kind = 'workout_reminder' and n.emailed_at is null and n.read_at is null
       and n.created_at > now() - interval '6 hours' and n.reminder_for > now()
       and r.email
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

-- ---------------------------------------------------------------------------
-- get_club_overview: body of 20261221110000 + packages and reminder defaults.
-- ---------------------------------------------------------------------------
create or replace function public.get_club_overview(p_club_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_role text;
begin
  select m.role::text into v_role
    from public.club_memberships m
   where m.club_id = p_club_id and m.user_id = auth.uid() and m.status = 'active' and m.role in ('owner', 'admin');
  if v_role is null then
    raise exception 'club staff only' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'club', (select jsonb_build_object('id', c.id, 'name', c.name, 'city', c.city, 'district', c.district,
                                       'verified_at', c.verified_at, 'is_active', c.is_active)
               from public.clubs c where c.id = p_club_id),
    'my_role', v_role,
    'members', coalesce((
      select jsonb_agg(jsonb_build_object(
               'membership_id', m.id, 'user_id', m.user_id, 'full_name', p.full_name, 'avatar_url', p.avatar_url,
               'role', m.role, 'status', m.status, 'created_at', m.created_at, 'joined_at', m.joined_at, 'ended_at', m.ended_at)
             order by m.role, m.status, p.full_name)
        from public.club_memberships m join public.profiles p on p.id = m.user_id
       where m.club_id = p_club_id), '[]'::jsonb),
    'clients', coalesce((
      select jsonb_agg(jsonb_build_object(
               'link_id', tc.id, 'client_id', tc.client_id, 'client_name', pc.full_name, 'client_avatar', pc.avatar_url,
               'trainer_id', tc.trainer_id, 'trainer_name', pt.full_name, 'status', tc.status, 'started_at', tc.started_at)
             order by pt.full_name, pc.full_name)
        from public.trainer_clients tc
        join public.profiles pc on pc.id = tc.client_id
        join public.profiles pt on pt.id = tc.trainer_id
       where tc.club_id = p_club_id and tc.status in ('pending', 'active')), '[]'::jsonb),
    'pending_proposals', (select count(*) from public.trainer_clients tc
                           where tc.club_proposed_id = p_club_id and tc.status = 'active'),
    'packages', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', k.id, 'client_id', k.client_id, 'client_name', pc.full_name, 'trainer_id', k.trainer_id,
               'trainer_name', pt.full_name, 'title', k.title, 'sessions_total', k.sessions_total,
               'sessions_used', k.sessions_used, 'starts_on', k.starts_on, 'ends_on', k.ends_on,
               'paid_at', k.paid_at, 'paid_by_name', pm.full_name)
             order by (k.paid_at is not null), k.ends_on nulls last, pc.full_name)
        from public.client_packages k
        join public.profiles pc on pc.id = k.client_id
        join public.profiles pt on pt.id = k.trainer_id
        left join public.profiles pm on pm.id = k.paid_marked_by
       where k.club_id = p_club_id and k.status = 'active' and private.package_in_club(k)), '[]'::jsonb),
    'reminder_defaults', (select jsonb_build_object('day_before', d.day_before, 'hour_before', d.hour_before, 'email', d.email)
                            from public.club_reminder_defaults d where d.club_id = p_club_id)
  );
end;
$$;

revoke all on function private.client_package_club() from public, anon, authenticated;
