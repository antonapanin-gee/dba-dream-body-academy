-- DBA-M09 chat (step B of the client-card plan, 2026-12-17): live access
-- rules, inbox RPC and the notifications Realtime feed.
--
-- Access to a conversation now ends WITH the relationship: being a
-- participant is no longer enough. A direct thread is readable only while
-- the two users may message each other (private.can_message: an active
-- trainer-client link or a shared active club); a club group — while the
-- caller is an active member of that club; a plain group — while at least
-- one other participant is still messageable. When a link ends, history
-- becomes invisible to BOTH sides (the rows stay in the database).
--
-- Also: public.get_chat_inbox() for the messages screen, marking the
-- in-app notifications read together with the conversation, and the
-- notifications table joins the Realtime publication (badges + toasts).

-- ---------------------------------------------------------------------------
-- Access predicate
-- ---------------------------------------------------------------------------

create or replace function private.can_access_conversation(p_conversation_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from public.conversation_participants cp
    join public.conversations c on c.id = cp.conversation_id
    where cp.conversation_id = p_conversation_id
      and cp.user_id = auth.uid()
      and (
        -- A club group lives and dies with club membership alone.
        (c.kind = 'group' and c.club_id is not null and private.is_club_member(c.club_id))
        -- Direct threads and plain groups: at least one other participant
        -- must still be messageable (active link or shared active club).
        or (c.club_id is null and exists (
          select 1 from public.conversation_participants o
          where o.conversation_id = c.id and o.user_id <> auth.uid()
            and private.can_message(o.user_id)))
      ));
$$;

comment on function private.can_access_conversation(uuid) is
  'DBA-M09: the caller participates AND the relationship behind the conversation is still valid (active link / shared club / active club membership).';

-- ---------------------------------------------------------------------------
-- Policies: participant -> can_access_conversation
-- ---------------------------------------------------------------------------

drop policy "conversations_select" on public.conversations;
create policy "conversations_select" on public.conversations
  for select to authenticated using (private.can_access_conversation(id));

drop policy "conversations_update_title" on public.conversations;
create policy "conversations_update_title" on public.conversations
  for update to authenticated
  using (kind = 'group' and private.can_access_conversation(id) and exists (
    select 1 from public.conversation_participants cp
    where cp.conversation_id = id and cp.user_id = auth.uid() and cp.role = 'admin'))
  with check (kind = 'group');

drop policy "conversation_participants_select" on public.conversation_participants;
create policy "conversation_participants_select" on public.conversation_participants
  for select to authenticated using (private.can_access_conversation(conversation_id));

drop policy "conversation_participants_update_own" on public.conversation_participants;
create policy "conversation_participants_update_own" on public.conversation_participants
  for update to authenticated
  using (user_id = auth.uid() and private.can_access_conversation(conversation_id))
  with check (user_id = auth.uid());

drop policy "messages_select" on public.messages;
create policy "messages_select" on public.messages
  for select to authenticated using (private.can_access_conversation(conversation_id));

drop policy "messages_insert" on public.messages;
create policy "messages_insert" on public.messages
  for insert to authenticated
  with check (sender_id = auth.uid() and private.can_access_conversation(conversation_id));

drop policy "voice_messages_select" on storage.objects;
create policy "voice_messages_select" on storage.objects
  for select to authenticated
  using (bucket_id = 'voice-messages'
    and private.can_access_conversation(((storage.foldername(name))[1])::uuid));

drop policy "voice_messages_insert" on storage.objects;
create policy "voice_messages_insert" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'voice-messages'
    and (storage.foldername(name))[2] = (auth.uid())::text
    and private.can_access_conversation(((storage.foldername(name))[1])::uuid));

drop policy "voice_messages_delete_own" on storage.objects;
create policy "voice_messages_delete_own" on storage.objects
  for delete to authenticated
  using (bucket_id = 'voice-messages'
    and (storage.foldername(name))[2] = (auth.uid())::text
    and private.can_access_conversation(((storage.foldername(name))[1])::uuid));

-- ---------------------------------------------------------------------------
-- Inbox for the messages screen (DBA-M09): one row per accessible
-- conversation with the other party, a preview and unread counters.
-- SECURITY INVOKER: the RLS policies above do the filtering.
-- ---------------------------------------------------------------------------

create or replace function public.get_chat_inbox()
returns table (
  conversation_id uuid, kind text, title text, club_id uuid,
  other_user_id uuid, other_name text,
  last_message_at timestamptz, last_message_kind text, last_message_preview text,
  unread_count bigint, unread_voice_count bigint, muted boolean
)
language sql stable security invoker set search_path = ''
as $$
  select c.id, c.kind, c.title, c.club_id,
    (select o.user_id from public.conversation_participants o
      where o.conversation_id = c.id and c.kind = 'direct' and o.user_id <> auth.uid() limit 1),
    (select p.full_name from public.conversation_participants o
      join public.profiles p on p.id = o.user_id
      where o.conversation_id = c.id and c.kind = 'direct' and o.user_id <> auth.uid() limit 1),
    c.last_message_at,
    lm.kind,
    case when lm.id is null then null
         when lm.kind = 'voice' then 'Голосовое сообщение'
         else left(lm.body, 120) end,
    (select count(*) from public.messages m
      where m.conversation_id = c.id and m.sender_id <> auth.uid() and m.deleted_at is null
        and m.created_at > coalesce(me.last_read_at, 'epoch'::timestamptz)),
    (select count(*) from public.messages m
      where m.conversation_id = c.id and m.sender_id <> auth.uid() and m.deleted_at is null
        and m.kind = 'voice'
        and m.created_at > coalesce(me.last_read_at, 'epoch'::timestamptz)),
    coalesce(me.muted, false)
  from public.conversations c
  join public.conversation_participants me
    on me.conversation_id = c.id and me.user_id = auth.uid()
  left join lateral (
    select m.id, m.kind, m.body from public.messages m
    where m.conversation_id = c.id and m.deleted_at is null
    order by m.created_at desc limit 1
  ) lm on true
  order by c.last_message_at desc nulls last, c.created_at desc;
$$;

revoke all on function public.get_chat_inbox() from public;
grant execute on function public.get_chat_inbox() to authenticated;

comment on function public.get_chat_inbox() is
  'DBA-M09: the caller''s accessible conversations with previews and unread counters (RLS-filtered).';

-- ---------------------------------------------------------------------------
-- mark_conversation_read: same contract, but gated by can_access and it
-- also marks the caller's in-app notifications for the conversation read
-- (DBA-M12), so badges and the bell agree with the chat.
-- ---------------------------------------------------------------------------

create or replace function public.mark_conversation_read(p_conversation_id uuid, p_up_to timestamptz default null)
returns timestamptz
language plpgsql security definer set search_path = ''
as $$
declare
  v_read_at timestamptz;
begin
  if not private.can_access_conversation(p_conversation_id) then
    raise exception 'not a participant of this conversation' using errcode = '42501';
  end if;

  select coalesce(max(created_at), now()) into v_read_at
  from public.messages
  where conversation_id = p_conversation_id
    and (p_up_to is null or created_at <= p_up_to);

  update public.conversation_participants
  set last_read_at = greatest(coalesce(last_read_at, 'epoch'::timestamptz), v_read_at)
  where conversation_id = p_conversation_id and user_id = auth.uid()
  returning last_read_at into v_read_at;

  update public.notifications n
  set read_at = now()
  where n.user_id = auth.uid() and n.conversation_id = p_conversation_id and n.read_at is null;

  return v_read_at;
end;
$$;

-- ---------------------------------------------------------------------------
-- Realtime: notifications feed the global badge + toasts (DBA-M12).
-- ---------------------------------------------------------------------------

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'notifications') then
    alter publication supabase_realtime add table public.notifications;
  end if;
end $$;
