-- DBA-M09 / DBA-M06 правка 2(в) (owner-approved 2026-12-18): «Показать тренеру».
-- The client shares their OWN workout (workout_sessions.source = 'client') with their
-- active trainer as a chat message that carries a link to the workout; the trainer
-- opens it read-only («создал сам») and answers with ordinary text / voice messages.
--
-- messages.workout_session_id: the shared workout. A trigger allows it only when
--   * the message is a text message (the card text is the body, so the inbox, the
--     digest e-mail and every old client keep working);
--   * the sender is the client of that workout and the workout is their own one;
--   * the conversation is a direct thread with the sender's ACTIVE trainer.
-- Forward-only, additive: old rows have NULL, nothing else changes.

alter table public.messages
  add column workout_session_id uuid references public.workout_sessions (id) on delete set null;

create index messages_workout_session_idx on public.messages (workout_session_id)
  where workout_session_id is not null;

comment on column public.messages.workout_session_id is
  'DBA-M09 «Показать тренеру»: the client''s own workout shared in a direct thread with their active trainer.';

grant insert (workout_session_id) on public.messages to authenticated;

create or replace function private.check_message_workout_share()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.workout_session_id is null then
    return new;
  end if;
  if new.kind <> 'text' then
    raise exception 'a shared workout must be a text message' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.workout_sessions s
    where s.id = new.workout_session_id
      and s.client_id = new.sender_id
      and s.source = 'client'
  ) then
    raise exception 'only the client can share their own workout' using errcode = '42501';
  end if;
  if not exists (
    select 1
    from public.conversations c
    join public.conversation_participants o on o.conversation_id = c.id and o.user_id <> new.sender_id
    join public.trainer_clients tc on tc.trainer_id = o.user_id and tc.client_id = new.sender_id and tc.status = 'active'
    where c.id = new.conversation_id and c.kind = 'direct'
  ) then
    raise exception 'a workout can be shared only with the client''s active trainer' using errcode = '42501';
  end if;
  return new;
end;
$$;

comment on function private.check_message_workout_share() is
  'DBA-M09: a message with workout_session_id = the sender''s own workout, in a direct thread with their active trainer.';

create trigger messages_workout_share before insert on public.messages
  for each row execute function private.check_message_workout_share();

grant execute on function private.check_message_workout_share() to authenticated, service_role;
