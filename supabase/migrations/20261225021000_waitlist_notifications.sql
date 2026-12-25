-- DBA-M12. One app-only notification per active M11 offer. Revocation
-- cascades through the offer when the window is taken, removed or disabled.
alter table public.notifications add column booking_offer_id uuid unique
  references private.booking_offers(id) on delete cascade;
alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (
  kind in ('message','voice_message','assigned_workout','workout_completed','progress_photo',
           'workout_reminder','checkin_due','package_assigned','booking_available'));
alter table public.notifications drop constraint notifications_payload_chk;
alter table public.notifications add constraint notifications_payload_chk check (
  (kind in ('message','voice_message') and conversation_id is not null and message_id is not null)
  or (kind in ('assigned_workout','workout_completed','workout_reminder') and workout_session_id is not null)
  or (kind='progress_photo' and progress_photo_id is not null)
  or (kind='checkin_due' and checkin_schedule_id is not null and checkin_due_on is not null)
  or (kind='package_assigned' and client_package_id is not null)
  or (kind='booking_available' and booking_offer_id is not null and workout_session_id is not null
    and conversation_id is null and message_id is null and emailed_at is null));

create function private.notify_booking_offer() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  insert into public.notifications(user_id,kind,workout_session_id,booking_offer_id)
    select w.client_id,'booking_available',w.id,new.id from public.workout_sessions w
    where w.id=new.session_id
    on conflict(booking_offer_id) do nothing;
  return null;
end $$;
revoke all on function private.notify_booking_offer() from public,anon,authenticated;
create trigger notify_booking_offer after insert on private.booking_offers
  for each row execute function private.notify_booking_offer();

-- Recheck at read time. The window or the client's eligibility may have
-- changed between the realtime event, sign-in, and opening the dialog.
create function public.my_booking_offers() returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',n.id,'session',w.id,'slot',k.id,'start',k.starts_at,
    'cutoff',least(k.cutoff,b.cutoff)) order by k.starts_at),'[]')
  from public.notifications n
  join private.booking_offers o on o.id=n.booking_offer_id
  join public.workout_sessions w on w.id=o.session_id
  join public.booking_slots k on k.id=o.slot_id
  left join public.booking_slots b on b.session_id=w.id
  where n.user_id=auth.uid() and w.client_id=auth.uid() and n.read_at is null
    and n.kind='booking_available' and k.session_id is null
    and exists(select from private.booking_settings where enabled and waitlist_enabled)
    and private.can_wait(w,k)
$$;
revoke all on function public.my_booking_offers() from public,anon;
grant execute on function public.my_booking_offers() to authenticated;
