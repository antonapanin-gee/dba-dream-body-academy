-- DBA-M09 chat and DBA-M10 voice messages (voice is first-class).
--
-- Voice upload contract (see docs/VOICE_MESSAGES.md):
--   1. Upload audio to the PRIVATE bucket "voice-messages" at
--      <conversation_id>/<sender_id>/<uuid>.<ext>
--   2. Insert a messages row with kind = 'voice' and voice_* metadata.
--      The row is rejected unless the object exists and the path matches.
--   3. Recipients list messages and fetch a short-lived signed URL to play.

create type public.conversation_kind as enum ('direct', 'group');
create type public.message_kind as enum ('text', 'voice', 'system');
create type public.transcript_status as enum ('none', 'pending', 'completed', 'failed');

create table public.conversations (
  id               uuid primary key default gen_random_uuid(),
  kind             public.conversation_kind not null default 'direct',
  title            text check (char_length(title) <= 120),
  club_id          uuid references public.clubs (id) on delete set null,
  created_by       uuid references public.profiles (id) on delete set null default auth.uid(),
  -- For direct chats: '<smaller uuid>:<larger uuid>' so a pair has one thread.
  direct_key       text unique,
  last_message_at  timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint conversations_direct_key_chk check ((kind = 'direct') = (direct_key is not null))
);
create index conversations_last_message_idx on public.conversations (last_message_at desc nulls last);

create table public.conversation_participants (
  conversation_id       uuid not null references public.conversations (id) on delete cascade,
  user_id               uuid not null references public.profiles (id) on delete cascade,
  role                  text not null default 'member' check (role in ('member', 'admin')),
  joined_at             timestamptz not null default now(),
  last_read_at          timestamptz,
  last_read_message_id  uuid,
  muted                 boolean not null default false,
  primary key (conversation_id, user_id)
);
create index conversation_participants_user_idx on public.conversation_participants (user_id);

create table public.messages (
  id                   uuid primary key default gen_random_uuid(),
  conversation_id      uuid not null references public.conversations (id) on delete cascade,
  sender_id            uuid references public.profiles (id) on delete set null default auth.uid(),
  kind                 public.message_kind not null,
  body                 text check (char_length(body) <= 4000),
  reply_to_id          uuid references public.messages (id) on delete set null,
  -- Voice metadata
  voice_storage_path   text unique check (char_length(voice_storage_path) <= 512),
  voice_duration_ms    integer check (voice_duration_ms between 1 and 600000),
  voice_mime_type      text check (voice_mime_type in
                         ('audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg', 'audio/aac', 'audio/wav', 'audio/x-m4a')),
  voice_size_bytes     integer check (voice_size_bytes between 1 and 20971520),
  voice_waveform       smallint[] check (voice_waveform is null or cardinality(voice_waveform) <= 256),
  transcript           text check (char_length(transcript) <= 20000),
  transcript_status    public.transcript_status not null default 'none',
  transcript_language  text check (char_length(transcript_language) <= 16),
  created_at           timestamptz not null default now(),
  edited_at            timestamptz,
  deleted_at           timestamptz,
  constraint messages_payload_chk check (
    deleted_at is not null
    or (kind = 'text' and body is not null and char_length(btrim(body)) > 0 and voice_storage_path is null)
    or (kind = 'voice' and voice_storage_path is not null and voice_duration_ms is not null
        and voice_mime_type is not null and voice_size_bytes is not null)
    or (kind = 'system' and body is not null and voice_storage_path is null)
  ),
  constraint messages_transcript_chk check (transcript is null or kind = 'voice')
);
create index messages_conversation_created_idx on public.messages (conversation_id, created_at desc);
create index messages_sender_idx on public.messages (sender_id);
create index messages_transcript_pending_idx on public.messages (created_at) where transcript_status = 'pending';

alter table public.conversation_participants
  add constraint conversation_participants_last_read_fk
  foreign key (last_read_message_id) references public.messages (id) on delete set null;

create trigger conversations_updated_at before update on public.conversations
  for each row execute function private.set_updated_at();

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create or replace function private.is_conversation_participant(p_conversation_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.conversation_participants cp
    where cp.conversation_id = p_conversation_id and cp.user_id = auth.uid());
$$;

-- Validates and normalises a message before insert. SECURITY INVOKER on
-- purpose: the storage.objects / reply lookups run under the caller's own RLS
-- (a participant can see the objects and messages of their conversation;
-- service_role bypasses RLS), so no owner privileges on storage are needed.
create or replace function private.before_message_insert()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if private.is_end_user() then
    new.sender_id := auth.uid();
    new.created_at := now();
    new.edited_at := null;
    new.deleted_at := null;
    if new.kind = 'system' then
      raise exception 'system messages can only be created by the backend' using errcode = '42501';
    end if;
    if new.transcript is not null or new.transcript_status not in ('none', 'pending') then
      raise exception 'transcripts are written by the backend only' using errcode = '42501';
    end if;
  end if;

  if new.kind = 'voice' then
    if new.voice_storage_path not like new.conversation_id::text || '/' || new.sender_id::text || '/%' then
      raise exception 'voice_storage_path must start with <conversation_id>/<sender_id>/' using errcode = '23514';
    end if;
    if not exists (
      select 1 from storage.objects o
      where o.bucket_id = 'voice-messages' and o.name = new.voice_storage_path
    ) then
      raise exception 'voice object % not found in bucket voice-messages', new.voice_storage_path
        using errcode = '23503';
    end if;
  else
    new.transcript_status := 'none';
  end if;

  if new.reply_to_id is not null and not exists (
    select 1 from public.messages r where r.id = new.reply_to_id and r.conversation_id = new.conversation_id
  ) then
    raise exception 'reply_to_id must reference a message in the same conversation' using errcode = '23503';
  end if;
  return new;
end;
$$;

create trigger messages_before_insert before insert on public.messages
  for each row execute function private.before_message_insert();

create or replace function private.after_message_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.conversations
     set last_message_at = greatest(coalesce(last_message_at, new.created_at), new.created_at)
   where id = new.conversation_id;

  -- The sender has obviously read their own message.
  update public.conversation_participants
     set last_read_at = new.created_at, last_read_message_id = new.id
   where conversation_id = new.conversation_id and user_id = new.sender_id
     and (last_read_at is null or last_read_at <= new.created_at);
  return new;
end;
$$;

create trigger messages_after_insert after insert on public.messages
  for each row execute function private.after_message_insert();

grant execute on all functions in schema private to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table public.conversations enable row level security;
alter table public.conversation_participants enable row level security;
alter table public.messages enable row level security;

revoke all on public.conversations, public.conversation_participants, public.messages from anon, authenticated;
grant select on public.conversations to authenticated;
grant update (title) on public.conversations to authenticated;
grant select on public.conversation_participants to authenticated;
grant update (muted) on public.conversation_participants to authenticated;
grant select on public.messages to authenticated;
grant insert (id, conversation_id, kind, body, reply_to_id, voice_storage_path, voice_duration_ms,
              voice_mime_type, voice_size_bytes, voice_waveform, transcript_status)
  on public.messages to authenticated;

create policy conversations_select on public.conversations
  for select to authenticated
  using (private.is_conversation_participant(id));

create policy conversations_update_title on public.conversations
  for update to authenticated
  using (kind = 'group' and exists (
    select 1 from public.conversation_participants cp
    where cp.conversation_id = conversations.id and cp.user_id = (select auth.uid()) and cp.role = 'admin'))
  with check (kind = 'group');

create policy conversation_participants_select on public.conversation_participants
  for select to authenticated
  using (private.is_conversation_participant(conversation_id));

create policy conversation_participants_update_own on public.conversation_participants
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy messages_select on public.messages
  for select to authenticated
  using (private.is_conversation_participant(conversation_id));

create policy messages_insert on public.messages
  for insert to authenticated
  with check (
    sender_id = (select auth.uid())
    and private.is_conversation_participant(conversation_id)
  );
-- No direct UPDATE/DELETE on messages: use delete_message(); transcripts are
-- written by a backend worker with the service role.

-- ---------------------------------------------------------------------------
-- RPCs
-- ---------------------------------------------------------------------------
create or replace function public.start_direct_conversation(p_other_user_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_key text;
  v_id uuid;
begin
  if v_me is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  if not private.can_message(p_other_user_id) then
    raise exception 'you cannot start a conversation with this user' using errcode = '42501';
  end if;

  v_key := least(v_me::text, p_other_user_id::text) || ':' || greatest(v_me::text, p_other_user_id::text);

  insert into public.conversations (kind, direct_key, created_by)
  values ('direct', v_key, v_me)
  on conflict (direct_key) do nothing
  returning id into v_id;

  if v_id is null then
    select id into v_id from public.conversations where direct_key = v_key;
  end if;

  insert into public.conversation_participants (conversation_id, user_id)
  values (v_id, v_me), (v_id, p_other_user_id)
  on conflict do nothing;

  return v_id;
end;
$$;

create or replace function public.create_group_conversation(p_title text, p_member_ids uuid[], p_club_id uuid default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := auth.uid();
  v_id uuid;
  v_member uuid;
begin
  if v_me is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  if coalesce(cardinality(p_member_ids), 0) = 0 or cardinality(p_member_ids) > 100 then
    raise exception 'a group needs between 1 and 100 other members' using errcode = '22023';
  end if;
  if p_club_id is not null and not private.is_club_admin(p_club_id) then
    raise exception 'only club admins can create club groups' using errcode = '42501';
  end if;
  foreach v_member in array p_member_ids loop
    if v_member <> v_me and not private.can_message(v_member) then
      raise exception 'you cannot add user % to a conversation', v_member using errcode = '42501';
    end if;
  end loop;

  insert into public.conversations (kind, title, club_id, created_by)
  values ('group', left(nullif(btrim(p_title), ''), 120), p_club_id, v_me)
  returning id into v_id;

  insert into public.conversation_participants (conversation_id, user_id, role)
  values (v_id, v_me, 'admin');
  insert into public.conversation_participants (conversation_id, user_id)
  select v_id, m from unnest(p_member_ids) as m where m <> v_me
  on conflict do nothing;

  return v_id;
end;
$$;

-- Marks the conversation read up to p_up_to (default: now) for the caller.
create or replace function public.mark_conversation_read(p_conversation_id uuid, p_up_to timestamptz default null)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_at timestamptz := least(coalesce(p_up_to, now()), now());
  v_msg uuid;
begin
  if not private.is_conversation_participant(p_conversation_id) then
    raise exception 'not a participant' using errcode = '42501';
  end if;

  select id into v_msg from public.messages
   where conversation_id = p_conversation_id and created_at <= v_at
   order by created_at desc, id desc limit 1;

  update public.conversation_participants
     set last_read_at = greatest(coalesce(last_read_at, v_at), v_at),
         last_read_message_id = case when last_read_at is null or last_read_at <= v_at then v_msg else last_read_message_id end
   where conversation_id = p_conversation_id and user_id = auth.uid();
  return v_at;
end;
$$;

-- Unread counts for the caller across all their conversations.
create or replace function public.get_unread_counts()
returns table (conversation_id uuid, unread_count bigint, unread_voice_count bigint, last_message_at timestamptz)
language sql
stable
security invoker
set search_path = ''
as $$
  select cp.conversation_id,
         count(m.id) as unread_count,
         count(m.id) filter (where m.kind = 'voice') as unread_voice_count,
         c.last_message_at
    from public.conversation_participants cp
    join public.conversations c on c.id = cp.conversation_id
    left join public.messages m
      on m.conversation_id = cp.conversation_id
     and m.deleted_at is null
     and m.sender_id is distinct from cp.user_id
     and m.created_at > coalesce(cp.last_read_at, '-infinity'::timestamptz)
   where cp.user_id = auth.uid()
   group by cp.conversation_id, c.last_message_at;
$$;

-- Soft delete by the sender. The client also removes the audio object through
-- the Storage API (storage policy allows the sender to delete their own file).
create or replace function public.delete_message(p_message_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.messages
     set deleted_at = now(), body = null, transcript = null, voice_waveform = null,
         transcript_status = 'none'
   where id = p_message_id and sender_id = auth.uid() and deleted_at is null;
  if not found then
    raise exception 'message not found or not yours' using errcode = '42501';
  end if;
end;
$$;

revoke execute on function public.start_direct_conversation(uuid),
  public.create_group_conversation(text, uuid[], uuid),
  public.mark_conversation_read(uuid, timestamptz),
  public.get_unread_counts(),
  public.delete_message(uuid)
  from public, anon;
grant execute on function public.start_direct_conversation(uuid),
  public.create_group_conversation(text, uuid[], uuid),
  public.mark_conversation_read(uuid, timestamptz),
  public.get_unread_counts(),
  public.delete_message(uuid)
  to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Storage: private bucket for voice messages + policies
-- Path: <conversation_id>/<sender_id>/<file>
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'voice-messages', 'voice-messages', false, 20971520,
  array['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg', 'audio/aac', 'audio/wav', 'audio/x-m4a']
)
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

create policy voice_messages_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'voice-messages'
    and (storage.foldername(name))[2] = (select auth.uid())::text
    and private.is_conversation_participant(private.try_uuid((storage.foldername(name))[1]))
  );

create policy voice_messages_select on storage.objects
  for select to authenticated
  using (
    bucket_id = 'voice-messages'
    and private.is_conversation_participant(private.try_uuid((storage.foldername(name))[1]))
  );

create policy voice_messages_delete_own on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'voice-messages'
    and (storage.foldername(name))[2] = (select auth.uid())::text
  );

-- ---------------------------------------------------------------------------
-- Realtime: stream new messages and read pointers to subscribed clients.
-- (Realtime respects RLS for postgres_changes.)
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.messages, public.conversation_participants;
  end if;
end;
$$;
