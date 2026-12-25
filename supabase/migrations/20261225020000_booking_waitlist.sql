-- DBA-M11. A subscription never holds a slot. Only book_window confirms it.
alter table private.booking_settings add column waitlist_enabled boolean not null default false;
alter table public.booking_slots add column release_no bigint not null default 0;
create table private.booking_waitlist (
  session_id uuid references public.workout_sessions on delete cascade,
  slot_id uuid references public.booking_slots on delete cascade,
  last_release bigint not null,
  primary key(session_id,slot_id)
);
create index booking_waitlist_slot on private.booking_waitlist(slot_id);
create table private.booking_offers (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null,
  slot_id uuid not null,
  unique(session_id,slot_id),
  foreign key(session_id,slot_id) references private.booking_waitlist on delete cascade
);
alter table private.booking_waitlist enable row level security;
alter table private.booking_offers enable row level security;
revoke all on private.booking_waitlist,private.booking_offers from public,anon,authenticated;

create function private.waitlist_access(p_session uuid) returns public.workout_sessions
language plpgsql security definer set search_path='' as $$
begin
  if p_session is null or not exists(select from private.booking_settings where enabled and waitlist_enabled for share)
    then raise insufficient_privilege; end if;
  return private.booking_access(p_session);
end $$;

-- Simulate a free slot only for eligibility. Never expose its occupant.
create function private.can_wait(w public.workout_sessions,k public.booking_slots) returns boolean
language plpgsql stable set search_path='' as $$
begin
  if w.source<>'trainer' or w.status<>'planned' or w.started_at is not null
    or k.client_id=w.client_id or k.session_id=w.id or k.cutoff<=now()
    or not private.is_verified_trainer(w.trainer_id)
    or not exists(select from public.trainer_clients where trainer_id=w.trainer_id
      and client_id=w.client_id and status='active')
    or exists(select from public.session_sets st join public.session_exercises se on se.id=st.session_exercise_id
      where se.session_id=w.id and st.is_completed)
    or (w.scheduled_at is not null and not exists(select from public.booking_slots
      where session_id=w.id and cutoff>now())) then return false; end if;
  k.session_id:=null;
  return private.window_allowed(w,k);
end $$;

create function public.waitlist_windows(p_session uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare w public.workout_sessions;
begin
  w:=private.waitlist_access(p_session);
  return (select coalesce(jsonb_agg(jsonb_build_object(
    'id',k.id,'start',k.starts_at,'end',k.ends_at,'cutoff',k.cutoff,
    'waiting',q.session_id is not null,'available',k.session_id is null) order by k.starts_at),'[]')
    from public.booking_slots k left join private.booking_waitlist q on q.slot_id=k.id and q.session_id=w.id
    where k.trainer_id=w.trainer_id and k.cutoff>now()
      and (q.session_id is not null or (k.session_id is not null and private.can_wait(w,k))));
end $$;

create function public.set_waitlist(p_session uuid,p_slot uuid,p_wait boolean) returns void
language plpgsql security definer set search_path='' as $$
declare w public.workout_sessions; k public.booking_slots;
begin
  w:=private.waitlist_access(p_session);
  perform private.booking_lock(w.trainer_id);
  select * into k from public.booking_slots where id=p_slot and trainer_id=w.trainer_id for update;
  if not found then raise insufficient_privilege; end if;
  if p_wait then
    if k.session_id is null or not private.can_wait(w,k) then
      raise exception 'unavailable' using errcode='55000';
    end if;
    insert into private.booking_waitlist values(w.id,k.id,k.release_no) on conflict do nothing;
  else
    delete from private.booking_waitlist where session_id=w.id and slot_id=k.id;
  end if;
end $$;

create function private.waitlist_slot_change() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.session_id is null then
    new.release_no:=old.release_no+1;
  else
    delete from private.booking_offers where slot_id=new.id;
    delete from private.booking_waitlist where slot_id=new.id and session_id=new.session_id;
  end if;
  return new;
end $$;
create trigger waitlist_slot_change before update of session_id on public.booking_slots
  for each row when (old.session_id is distinct from new.session_id)
  execute function private.waitlist_slot_change();

-- book_window updates workout_sessions after releasing the previous slot.
-- Check final availability at commit, including rebooking in the same transaction.
create function private.waitlist_release() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if not exists(select from private.booking_settings where enabled and waitlist_enabled for share)
    then return null; end if;
  with eligible as (
    update private.booking_waitlist q set last_release=new.release_no
    from public.workout_sessions w, public.booking_slots k
    where q.slot_id=new.id and k.id=q.slot_id and k.session_id is null
      and k.release_no=new.release_no and q.last_release<new.release_no
      and w.id=q.session_id and private.can_wait(w,k)
    returning q.session_id,q.slot_id
  )
  insert into private.booking_offers(session_id,slot_id) select * from eligible on conflict do nothing;
  return null;
end $$;
create constraint trigger waitlist_release after update on public.booking_slots
  deferrable initially deferred for each row
  when (old.session_id is not null and new.session_id is null)
  execute function private.waitlist_release();

create function private.clear_waitlist_offers() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  delete from private.booking_offers;
  return null;
end $$;
create trigger clear_waitlist_offers after update on private.booking_settings
  for each row when (not new.enabled or not new.waitlist_enabled)
  execute function private.clear_waitlist_offers();

create function private.waitlist_unlink() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  delete from private.booking_waitlist q using public.workout_sessions w
    where w.id=q.session_id and w.trainer_id=old.trainer_id and w.client_id=old.client_id;
  return null;
end $$;
create trigger waitlist_unlink after update of status on public.trainer_clients
  for each row when (old.status='active' and new.status<>'active') execute function private.waitlist_unlink();
create trigger waitlist_delete after delete on public.trainer_clients
  for each row when (old.status='active') execute function private.waitlist_unlink();

revoke all on function private.waitlist_access(uuid),private.can_wait(public.workout_sessions,public.booking_slots),
 private.waitlist_slot_change(),private.waitlist_release(),private.clear_waitlist_offers(),private.waitlist_unlink()
 from public,anon,authenticated;
revoke all on function public.waitlist_windows(uuid),public.set_waitlist(uuid,uuid,boolean) from public,anon;
grant execute on function public.waitlist_windows(uuid),public.set_waitlist(uuid,uuid,boolean) to authenticated;
