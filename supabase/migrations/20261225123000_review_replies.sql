-- DBA-M20. The reply is a normal chat message, never a second copy of its contents.
alter table public.messages
 add column review_workout_id uuid references public.workout_sessions on delete set null,
 add column review_checkin_id uuid references public.checkin_responses on delete set null,
 add constraint one_review_target check (num_nonnulls(review_workout_id,review_checkin_id)<=1);
grant insert (review_workout_id,review_checkin_id) on public.messages to authenticated;
create index review_workout_messages on public.messages(review_workout_id) where review_workout_id is not null;
create index review_checkin_messages on public.messages(review_checkin_id) where review_checkin_id is not null;

create function private.validate_review_reply() returns trigger
language plpgsql security definer set search_path='' as $$
declare client uuid;
begin
 if new.review_workout_id is null and new.review_checkin_id is null then return new; end if;
 if tg_op='UPDATE' then
   if (new.review_workout_id,new.review_checkin_id,new.conversation_id,new.sender_id)
      is distinct from (old.review_workout_id,old.review_checkin_id,old.conversation_id,old.sender_id)
      and new.sender_id is not null then raise insufficient_privilege; end if;
   return new;
 end if;
 if new.review_workout_id is not null then
   select client_id into client from public.workout_sessions
    where id=new.review_workout_id and trainer_id=auth.uid() and source='trainer' and status='completed';
 else
   select r.client_id into client from public.checkin_responses r join public.checkin_schedules s on s.id=r.schedule_id
    where r.id=new.review_checkin_id and s.trainer_id=auth.uid() and r.client_id=s.client_id;
 end if;
 if client is null or not private.is_trainer_of(client) or new.sender_id is distinct from auth.uid()
    or new.kind not in ('text','voice') or not exists(
     select 1 from public.conversations c join public.conversation_participants p on p.conversation_id=c.id
      where c.id=new.conversation_id and c.kind='direct' and p.user_id=client
    ) then raise insufficient_privilege; end if;
 return new;
end $$;
revoke all on function private.validate_review_reply() from public,anon,authenticated;
create trigger validate_review_reply before insert or update on public.messages
 for each row execute function private.validate_review_reply();

create function public.undo_review(p_kind text,p_id uuid,p_at timestamptz)
returns void language plpgsql security definer set search_path='' as $$
begin
 if p_kind='workout' then
   update public.workout_sessions w set reviewed_at=null,reviewed_by=null
    where w.id=p_id and w.status='completed' and w.reviewed_by=auth.uid()
    and w.reviewed_at=p_at and private.is_trainer_of(w.client_id);
 elsif p_kind='checkin' then
   update public.checkin_responses r set reviewed_at=null,reviewed_by=null
    from public.checkin_schedules s where r.id=p_id and s.id=r.schedule_id and s.trainer_id=auth.uid()
    and r.reviewed_by=auth.uid() and r.reviewed_at=p_at and private.is_trainer_of(r.client_id);
 else raise insufficient_privilege;
 end if;
 if not found then raise insufficient_privilege; end if;
end $$;
revoke all on function public.undo_review(text,uuid,timestamptz) from public,anon;
grant execute on function public.undo_review(text,uuid,timestamptz) to authenticated;
