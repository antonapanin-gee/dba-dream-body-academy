-- DBA-M11. Off until explicitly enabled by the database owner.
create table private.booking_settings (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default false
);
insert into private.booking_settings default values;
create table private.booking_lengths (
  session_id uuid primary key references public.workout_sessions on delete cascade,
  minutes integer not null check (minutes between 1 and 1440)
);
alter table private.booking_settings enable row level security;
alter table private.booking_lengths enable row level security;
revoke all on private.booking_settings, private.booking_lengths from public, anon, authenticated;

-- One row per window. A null session means free. Only RPCs expose data.
create table public.booking_slots (
  id uuid primary key default gen_random_uuid(),
  trainer_id uuid not null references public.profiles on delete cascade,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  zone text not null,
  cutoff timestamptz not null check (cutoff <= starts_at),
  session_id uuid unique references public.workout_sessions on delete set null,
  client_id uuid references public.profiles on delete set null,
  check (ends_at > starts_at and ends_at <= starts_at + interval '24 hours'),
  exclude using gist (trainer_id with =, tstzrange(starts_at,ends_at,'[)') with &&),
  exclude using gist (client_id with =, tstzrange(starts_at,ends_at,'[)') with &&)
    where (session_id is not null)
);
alter table public.booking_slots enable row level security;
revoke all on public.booking_slots from public, anon, authenticated;

create function private.booking_access(p_session uuid)
returns public.workout_sessions language plpgsql security definer set search_path='' as $$
declare s public.workout_sessions;
begin
  if not exists (select from private.booking_settings where enabled for share) then
    raise insufficient_privilege;
  end if;
  if p_session is null then
    if not private.is_verified_trainer(auth.uid()) then raise insufficient_privilege; end if;
  else
    select * into s from public.workout_sessions
      where id=p_session and client_id=auth.uid() and source='trainer' for update;
    if not found or not private.is_verified_trainer(s.trainer_id)
      or not exists (select from public.trainer_clients where trainer_id=s.trainer_id
        and client_id=s.client_id and status='active' for share) then
      raise insufficient_privilege;
    end if;
    if s.status <> 'planned' or s.started_at is not null or exists (
      select from public.session_sets st join public.session_exercises se on se.id=st.session_exercise_id
        where se.session_id=s.id and st.is_completed) then
      raise exception using errcode='55000';
    end if;
  end if;
  return s;
end $$;

-- Serialize changes to manual times with availability updates. GiST also protects
-- independent trainers competing for the same client's time.
create function private.booking_lock(p_id uuid) returns void
language sql set search_path='' as $$
  select pg_advisory_xact_lock(hashtextextended('m11:'||p_id,0))
$$;

create function private.booking_conflict(t uuid,c uuid,except_id uuid,a timestamptz,b timestamptz,z text)
returns boolean language sql stable set search_path='' as $$
  select exists (
    select from public.workout_sessions w
    left join private.booking_lengths l on l.session_id=w.id
    where (w.trainer_id=t or w.client_id=c) and w.id is distinct from except_id
      and w.status in ('planned','in_progress') and w.scheduled_at is not null
      and exists(select from public.trainer_clients tc where tc.trainer_id=w.trainer_id
        and tc.client_id=w.client_id and tc.status='active')
      and not exists(select from public.booking_slots k where k.session_id=w.id)
      and case when l.minutes is null then
        (w.scheduled_at at time zone z)::date between (a at time zone z)::date
          and ((b-interval '1 microsecond') at time zone z)::date
      else tstzrange(w.scheduled_at,w.scheduled_at+make_interval(mins=>l.minutes)) && tstzrange(a,b) end)
$$;

create function public.publish_window(p_start timestamptz,p_end timestamptz,p_zone text,p_notice integer)
returns uuid language plpgsql security definer set search_path='' as $$
declare k uuid;
begin
  perform private.booking_access(null);
  perform private.booking_lock(auth.uid());
  if p_notice is null or p_notice not between 0 and 43200 or p_start is null or p_end is null
    or not isfinite(p_start) or not isfinite(p_end) or p_start<=now()+make_interval(mins=>p_notice)
    or p_end<=p_start or p_end>p_start+interval '24 hours'
    or not exists(select from pg_timezone_names where name=p_zone) then raise invalid_parameter_value; end if;
  if private.booking_conflict(auth.uid(),null,null,p_start,p_end,p_zone) then
    raise exception 'manual time' using errcode='23P01';
  end if;
  insert into public.booking_slots(trainer_id,starts_at,ends_at,zone,cutoff)
    values(auth.uid(),p_start,p_end,p_zone,p_start-make_interval(mins=>p_notice)) returning id into k;
  return k;
end $$;

create function public.remove_window(p_slot uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
  perform private.booking_access(null);
  delete from public.booking_slots where id=p_slot and trainer_id=auth.uid() and session_id is null;
  if not found then raise insufficient_privilege; end if;
end $$;

create function public.set_booking_length(p_session uuid,p_minutes integer) returns void
language plpgsql security definer set search_path='' as $$
declare w public.workout_sessions;
begin
  perform private.booking_access(null);
  select * into w from public.workout_sessions where id=p_session and trainer_id=auth.uid()
    and status='planned' and scheduled_at is not null and private.is_trainer_of(client_id) for update;
  if not found then raise insufficient_privilege; end if;
  perform private.booking_lock(auth.uid());
  perform private.booking_lock(w.client_id);
  if p_minutes is null or p_minutes not between 1 and 1440 then raise invalid_parameter_value; end if;
  if exists(select from public.booking_slots k where (k.trainer_id=auth.uid() or k.client_id=w.client_id)
    and tstzrange(k.starts_at,k.ends_at) && tstzrange(w.scheduled_at,w.scheduled_at+make_interval(mins=>p_minutes))) then
    raise exclusion_violation;
  end if;
  insert into private.booking_lengths values(p_session,p_minutes)
    on conflict(session_id) do update set minutes=excluded.minutes;
end $$;

create function private.window_allowed(w public.workout_sessions,k public.booking_slots)
returns boolean language sql stable set search_path='' as $$
  select k.trainer_id=w.trainer_id and k.session_id is null and k.cutoff>now()
    and (w.assigned_package_id is null or exists (
      select from public.client_packages p where p.id=w.assigned_package_id and p.status='active'
      and p.sessions_used<p.sessions_total and (k.starts_at at time zone k.zone)::date
        between p.starts_on and coalesce(p.ends_on,'infinity'::date)
      and coalesce(p.ends_on,'infinity'::date)>=(now() at time zone k.zone)::date))
    and not exists(select from public.booking_slots b where b.client_id=w.client_id
      and b.session_id<>w.id and tstzrange(b.starts_at,b.ends_at) && tstzrange(k.starts_at,k.ends_at))
    and not private.booking_conflict(w.trainer_id,w.client_id,w.id,k.starts_at,k.ends_at,k.zone)
$$;

create function public.booking_windows(p_session uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare w public.workout_sessions; result jsonb;
begin
  w:=private.booking_access(p_session);
  select coalesce(jsonb_agg(jsonb_build_object('id',k.id,'start',k.starts_at,'end',k.ends_at,
    'cutoff',k.cutoff,'busy',k.session_id is not null,'locked',k.cutoff<=now()) order by k.starts_at),'[]')
    into result from public.booking_slots k
    where k.trainer_id=coalesce(w.trainer_id,auth.uid())
      and ((p_session is null and k.ends_at>now()) or k.session_id=p_session
        or (p_session is not null and private.window_allowed(w,k)));
  return result;
end $$;

create function public.book_window(p_session uuid,p_slot uuid,p_previous uuid) returns void
language plpgsql security definer set search_path='' as $$
declare w public.workout_sessions; prev public.booking_slots; target public.booking_slots;
begin
  if p_session is null then raise insufficient_privilege; end if;
  w:=private.booking_access(p_session);
  perform private.booking_lock(w.trainer_id);
  perform private.booking_lock(w.client_id);
  select * into prev from public.booking_slots where session_id=w.id for update;
  if prev.id is not distinct from p_slot then return; end if;
  if prev.id is distinct from p_previous or prev.cutoff<=now()
     or (prev.id is null and w.scheduled_at is not null) then
    raise exception 'stale or locked' using errcode='55000';
  end if;
  if p_slot is not null then
    if w.assigned_package_id is not null then
      perform 1 from public.client_packages where id=w.assigned_package_id for share;
    end if;
    select * into target from public.booking_slots where id=p_slot and trainer_id=w.trainer_id for update;
    if not found or not private.window_allowed(w,target) then
      raise exception 'unavailable' using errcode='55000';
    end if;
  end if;
  update public.booking_slots set session_id=null,client_id=null where id=prev.id;
  update public.booking_slots set session_id=w.id,client_id=w.client_id where id=p_slot;
  perform set_config('dba.session_time','on',true);
  update public.workout_sessions set scheduled_at=target.starts_at,
    scheduled_on=coalesce((target.starts_at at time zone target.zone)::date,w.scheduled_on) where id=w.id;
  perform set_config('dba.session_time','off',true);
end $$;

-- Keep pre-existing trainer edits and cancellations authoritative, even on rollback.
create function private.sync_booking() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.source<>'trainer' or (new.scheduled_at is not distinct from old.scheduled_at
    and new.scheduled_on is not distinct from old.scheduled_on and new.status=old.status) then return new; end if;
  if not exists(select from private.booking_settings where enabled)
    and not exists(select from public.booking_slots where session_id=new.id) then return new; end if;
  perform private.booking_lock(new.trainer_id);
  perform private.booking_lock(new.client_id);
  if new.status in ('cancelled','skipped') or new.scheduled_at is distinct from old.scheduled_at
     or new.scheduled_on is distinct from old.scheduled_on then
    update public.booking_slots set session_id=null,client_id=null where session_id=new.id
      and (new.status in ('cancelled','skipped') or starts_at is distinct from new.scheduled_at);
    delete from public.notifications where kind='workout_reminder' and workout_session_id=new.id
      and emailed_at is null and read_at is null;
  end if;
  if new.status='planned' and new.scheduled_at is not null
     and exists(select from private.booking_settings where enabled)
     and not exists(select from public.booking_slots where session_id=new.id)
     and exists(select from public.booking_slots k left join private.booking_lengths l on l.session_id=new.id
       where (k.trainer_id=new.trainer_id or (k.client_id=new.client_id and k.session_id is not null))
       and tstzrange(k.starts_at,k.ends_at) && tstzrange(new.scheduled_at,
         new.scheduled_at+make_interval(mins=>coalesce(l.minutes,1)))) then
    raise exclusion_violation;
  end if;
  return new;
end $$;
create trigger sync_booking after update on public.workout_sessions
  for each row execute function private.sync_booking();

create function private.release_bookings() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  update public.booking_slots set session_id=null,client_id=null
    where trainer_id=old.trainer_id and client_id=old.client_id and ends_at>now();
  return null;
end $$;
create trigger release_bookings after update of status on public.trainer_clients
  for each row when (old.status='active' and new.status<>'active') execute function private.release_bookings();
create trigger release_deleted_bookings after delete on public.trainer_clients
  for each row when (old.status='active') execute function private.release_bookings();

revoke all on function private.booking_access(uuid),private.booking_lock(uuid),
  private.booking_conflict(uuid,uuid,uuid,timestamptz,timestamptz,text),
  private.window_allowed(public.workout_sessions,public.booking_slots),
  private.sync_booking(),private.release_bookings() from public,anon,authenticated;
revoke all on function public.publish_window(timestamptz,timestamptz,text,integer),
  public.remove_window(uuid),public.set_booking_length(uuid,integer),public.booking_windows(uuid),
  public.book_window(uuid,uuid,uuid) from public,anon;
grant execute on function public.publish_window(timestamptz,timestamptz,text,integer),
  public.remove_window(uuid),public.set_booking_length(uuid,integer),public.booking_windows(uuid),
  public.book_window(uuid,uuid,uuid) to authenticated;
