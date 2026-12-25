-- DBA-M11. Revision zero is a closed, stable baseline. Never replay data changes.
create table private.rollout_revisions (
  feature text not null check(feature='selfBooking'),
  revision bigint not null,
  mode text not null check(mode in ('off','test','pilot','all')),
  links uuid[] not null default '{}',
  stable_revision bigint not null,
  operation text not null,
  command_id uuid unique,
  affected_link uuid,
  actor uuid,
  changed_at timestamptz not null default clock_timestamp(),
  primary key(feature,revision)
);
insert into private.rollout_revisions(feature,revision,mode,stable_revision,operation)
values('selfBooking',0,'off',0,'initial');
alter table private.booking_settings add column revision bigint not null default 0;
update private.booking_settings set enabled=false,waitlist_enabled=false;

-- Blocks follow the pair across reconnections, independently of restored snapshots.
create table private.rollout_blocks (
  feature text not null check(feature='selfBooking'),
  trainer_id uuid references public.profiles on delete cascade,
  client_id uuid references public.profiles on delete cascade,
  primary key(feature,trainer_id,client_id)
);
alter table private.rollout_revisions enable row level security;
alter table private.rollout_blocks enable row level security;
revoke all on private.rollout_revisions,private.rollout_blocks from public,anon,authenticated;

create function private.block_ended_booking_pair() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if old.status='active' and (tg_op='DELETE' or new.status<>'active') then
    insert into private.rollout_blocks
      select 'selfBooking',old.trainer_id,old.client_id
      where exists(select from public.profiles where id=old.trainer_id)
        and exists(select from public.profiles where id=old.client_id)
      on conflict do nothing;
  end if;
  return null;
end $$;
create trigger block_ended_booking_pair after delete or update of status on public.trainer_clients
  for each row execute function private.block_ended_booking_pair();

create function private.test_pair(t uuid,c uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select count(*)=2 from auth.users where id in(t,c)
    and email ~ '^dba-e2e-test\+[a-zA-Z0-9._+-]+@example\.com$'
$$;

create function private.booking_allowed(t uuid,c uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(
    select from private.booking_settings s
    join private.rollout_revisions r on r.feature='selfBooking' and r.revision=s.revision
    where s.enabled and r.mode<>'off' and private.is_verified_trainer(t)
    and ((c is null and r.mode='all') or exists(
      select from public.trainer_clients l where l.trainer_id=t and l.status='active'
        and (c is null or l.client_id=c)
        and (r.mode='all' or l.id=any(r.links))
        and (r.mode<>'test' or private.test_pair(t,l.client_id))
        and not exists(select from private.rollout_blocks b where b.feature=r.feature
          and b.trainer_id=t and b.client_id=l.client_id)
    )))
$$;

-- UI hint only. Use the signed-in account, never accept a pair from the browser.
create function public.my_booking_access(p_session uuid default null) returns boolean
language sql stable security definer set search_path='' as $$
  select case when p_session is null then private.booking_allowed(auth.uid(),null)
    else exists(select from public.workout_sessions w where w.id=p_session and w.source='trainer'
      and auth.uid() in (w.client_id,w.trainer_id) and w.status='planned'
      and private.booking_allowed(w.trainer_id,w.client_id)) end
$$;

create function public.booking_rollout_state() returns jsonb
language plpgsql security definer set search_path='' as $$
declare cur private.rollout_revisions; stable_row private.rollout_revisions;
        cfg private.booking_settings; pairs jsonb; history jsonb;
begin
  if not private.is_platform_admin() then raise insufficient_privilege; end if;
  select * into strict cfg from private.booking_settings for share;
  select * into strict cur from private.rollout_revisions where feature='selfBooking' and revision=cfg.revision;
  select * into strict stable_row from private.rollout_revisions where feature=cur.feature and revision=cur.stable_revision;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',l.id,'trainer',t.full_name,'client',c.full_name,
    'test',private.test_pair(t.id,c.id),'blocked',b.client_id is not null,
    'allowed',private.booking_allowed(t.id,c.id),
    'bookings',(select count(*) from public.booking_slots k where k.trainer_id=t.id
      and k.client_id=c.id and k.ends_at>now() and k.session_id is not null)
    ) order by t.full_name,c.full_name,l.id),'[]') into pairs
    from public.trainer_clients l join public.profiles t on t.id=l.trainer_id
    join public.profiles c on c.id=l.client_id
    left join private.rollout_blocks b on b.feature=cur.feature and b.trainer_id=t.id and b.client_id=c.id
    where l.status='active' and private.is_verified_trainer(t.id);
  select jsonb_agg(jsonb_build_object('revision',revision,'mode',mode,'operation',operation,
    'time',changed_at,'actor',actor) order by revision desc) into history
    from (select * from private.rollout_revisions where feature=cur.feature order by revision desc limit 20) h;
  return jsonb_build_object('revision',cur.revision,'mode',case when cfg.enabled then cur.mode else 'off' end,
    'links',cur.links,'stable',stable_row.revision,'stableMode',stable_row.mode,'stableLinks',stable_row.links,
    'pairs',pairs,'history',history,'checked',clock_timestamp());
end $$;

create function public.change_booking_rollout(p_action text,p_revision bigint,p_command uuid,
  p_mode text default 'off',p_links uuid[] default '{}') returns bigint
language plpgsql security definer set search_path='' as $$
declare cur private.rollout_revisions; target private.rollout_revisions; cfg private.booking_settings;
        next_rev bigint; prior bigint; pair public.trainer_clients;
begin
  if not private.is_platform_admin() then raise insufficient_privilege; end if;
  if p_command is null or p_action is null then raise invalid_parameter_value; end if;
  select * into strict cfg from private.booking_settings for update;
  select revision into prior from private.rollout_revisions where command_id=p_command;
  if found then return prior; end if;
  if p_action<>'stop' and cfg.revision is distinct from p_revision then
    raise exception 'stale revision' using errcode='40001';
  end if;
  select * into strict cur from private.rollout_revisions where feature='selfBooking' and revision=cfg.revision;
  next_rev:=cur.revision+1;
  target:=cur;
  case p_action
    when 'stop' then target.mode:='off'; target.links:='{}';
    when 'stable' then
      if not cfg.enabled and cur.mode<>'off' then raise invalid_parameter_value; end if;
      target.stable_revision:=cur.revision;
    when 'restore' then
      select * into strict target from private.rollout_revisions where feature=cur.feature and revision=cur.stable_revision;
      target.stable_revision:=cur.stable_revision;
      target.links:=array(select l.id from public.trainer_clients l where l.id=any(target.links)
        and l.status='active' and private.is_verified_trainer(l.trainer_id)
        and (target.mode<>'test' or private.test_pair(l.trainer_id,l.client_id))
        and not exists(select from private.rollout_blocks b where b.feature=cur.feature
          and b.trainer_id=l.trainer_id and b.client_id=l.client_id));
    when 'apply' then
      if p_mode is null or p_mode not in ('test','pilot','all') or p_links is null then raise invalid_parameter_value; end if;
      target.mode:=p_mode;
      target.links:=p_links;
      if p_mode='all' then
        if cardinality(p_links)<>0 then raise invalid_parameter_value; end if;
      elsif cardinality(p_links)=0 or cardinality(p_links)<>(
        select count(*) from public.trainer_clients l where l.id=any(p_links) and l.status='active'
        and private.is_verified_trainer(l.trainer_id)
        and (p_mode<>'test' or private.test_pair(l.trainer_id,l.client_id))
        and not exists(select from private.rollout_blocks b where b.feature=cur.feature and
          b.trainer_id=l.trainer_id and b.client_id=l.client_id)
      ) then raise invalid_parameter_value; end if;
    when 'exclude','reinstate' then
      if cardinality(p_links) is distinct from 1 then raise invalid_parameter_value; end if;
      select * into strict pair from public.trainer_clients where id=p_links[1] and status='active';
      if p_action='exclude' then
        insert into private.rollout_blocks values(cur.feature,pair.trainer_id,pair.client_id) on conflict do nothing;
      else
        delete from private.rollout_blocks where feature=cur.feature
          and trainer_id=pair.trainer_id and client_id=pair.client_id;
      end if;
      if not cfg.enabled then target.mode:='off'; target.links:='{}'; end if;
    else raise invalid_parameter_value;
  end case;
  if target.mode in ('test','pilot') and cardinality(target.links)=0 then target.mode:='off'; end if;
  insert into private.rollout_revisions(feature,revision,mode,links,stable_revision,operation,command_id,affected_link,actor)
    values(cur.feature,next_rev,target.mode,target.links,target.stable_revision,p_action,p_command,pair.id,auth.uid());
  update private.booking_settings set revision=next_rev,enabled=target.mode<>'off',
    waitlist_enabled=waitlist_enabled and target.mode<>'off';
  delete from private.booking_offers o using public.workout_sessions w
    where o.session_id=w.id and not private.booking_allowed(w.trainer_id,w.client_id);
  return next_rev;
end $$;

revoke all on function private.block_ended_booking_pair(),private.test_pair(uuid,uuid),
 private.booking_allowed(uuid,uuid),public.my_booking_access(uuid),public.booking_rollout_state(),
 public.change_booking_rollout(text,bigint,uuid,text,uuid[]) from public,anon,authenticated;
grant execute on function public.my_booking_access(uuid),public.booking_rollout_state(),
 public.change_booking_rollout(text,bigint,uuid,text,uuid[]) to authenticated;

create or replace function private.booking_access(p_session uuid)
returns public.workout_sessions language plpgsql security definer set search_path='' as $$
declare s public.workout_sessions;
begin
  if not exists (select from private.booking_settings where enabled for share) then
    raise insufficient_privilege;
  end if;
  if p_session is null then
    if not private.booking_allowed(auth.uid(),null) then raise insufficient_privilege; end if;
  else
    select * into s from public.workout_sessions
      where id=p_session and client_id=auth.uid() and source='trainer' for update;
    if not found or not private.booking_allowed(s.trainer_id,s.client_id)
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

create or replace function public.set_booking_length(p_session uuid,p_minutes integer) returns void
language plpgsql security definer set search_path='' as $$
declare w public.workout_sessions;
begin
  perform private.booking_access(null);
  select * into w from public.workout_sessions where id=p_session and trainer_id=auth.uid()
    and status='planned' and scheduled_at is not null and private.is_trainer_of(client_id) for update;
  if not found or not private.booking_allowed(w.trainer_id,w.client_id) then raise insufficient_privilege; end if;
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

create or replace function private.sync_booking() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.source<>'trainer' or (new.scheduled_at is not distinct from old.scheduled_at
    and new.scheduled_on is not distinct from old.scheduled_on and new.status=old.status) then return new; end if;
  if not private.booking_allowed(new.trainer_id,new.client_id)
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
     and private.booking_allowed(new.trainer_id,new.client_id)
     and not exists(select from public.booking_slots where session_id=new.id)
     and exists(select from public.booking_slots k left join private.booking_lengths l on l.session_id=new.id
       where (k.trainer_id=new.trainer_id or (k.client_id=new.client_id and k.session_id is not null))
       and tstzrange(k.starts_at,k.ends_at) && tstzrange(new.scheduled_at,
         new.scheduled_at+make_interval(mins=>coalesce(l.minutes,1)))) then
    raise exclusion_violation;
  end if;
  return new;
end $$;

create or replace function private.can_wait(w public.workout_sessions,k public.booking_slots) returns boolean
language plpgsql stable set search_path='' as $$
begin
  if w.source<>'trainer' or w.status<>'planned' or w.started_at is not null
    or k.client_id=w.client_id or k.session_id=w.id or k.cutoff<=now()
    or not private.booking_allowed(w.trainer_id,w.client_id)
    or not exists(select from public.trainer_clients where trainer_id=w.trainer_id
      and client_id=w.client_id and status='active')
    or exists(select from public.session_sets st join public.session_exercises se on se.id=st.session_exercise_id
      where se.session_id=w.id and st.is_completed)
    or (w.scheduled_at is not null and not exists(select from public.booking_slots
      where session_id=w.id and cutoff>now())) then return false; end if;
  k.session_id:=null;
  return private.window_allowed(w,k);
end $$;
