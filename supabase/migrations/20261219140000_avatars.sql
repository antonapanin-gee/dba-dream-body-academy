-- Раунд 2, правка 6 (owner-approved 2026-12-19), DBA-M01/M02: the profile photo (avatar).
-- The user uploads a photo (gallery / camera), crops it square in the browser; the page
-- shrinks it to 512 × 512 (webp, jpeg as the fallback) and stores it in Storage, then
-- profiles.avatar_url points to it. Replace = a new object + the old one removed; delete =
-- avatar_url null + the object removed. Everywhere a name is shown, the avatar (or initials).
--
-- Bucket `avatars`: PUBLIC read (an avatar is shown next to the name to everyone who already
-- sees that name: trainer ↔ client, chat), 1 MB per object (the page sends ~30–80 KB),
-- jpeg / png / webp only. Path: <user_id>/<random uuid>.<ext> — a user writes and deletes only
-- inside their own folder. [ASSUMPTION] like a messenger avatar, the picture is reachable by
-- its unguessable link; progress photos (правка 7) are private, in another bucket.
-- profiles.avatar_url: at most 1024 characters, http(s) only (null = initials).
-- get_chat_inbox() also returns other_avatar_url (the chat list shows the avatar). Forward-only.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', true, 1048576, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = true,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

create policy avatars_insert_own on storage.objects
  for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy avatars_update_own on storage.objects
  for update to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- Listing / removing through the API needs SELECT; the public URL does not.
create policy avatars_select_own on storage.objects
  for select to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy avatars_delete_own on storage.objects
  for delete to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- Existing rows: anything that is not a short http(s) link becomes null (initials).
update public.profiles
   set avatar_url = null
 where avatar_url is not null
   and (avatar_url !~* '^https?://' or length(avatar_url) > 1024);

alter table public.profiles
  add constraint profiles_avatar_url_chk
  check (avatar_url is null or (avatar_url ~* '^https?://' and length(avatar_url) <= 1024));

-- The chat list shows the other party's avatar: same rows and order as 20261217092000,
-- one more column at the end (a new return type needs drop + create).
drop function public.get_chat_inbox();
create function public.get_chat_inbox()
returns table (
  conversation_id uuid, kind text, title text, club_id uuid,
  other_user_id uuid, other_name text,
  last_message_at timestamptz, last_message_kind text, last_message_preview text,
  unread_count bigint, unread_voice_count bigint, muted boolean,
  other_avatar_url text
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
    coalesce(me.muted, false),
    (select p.avatar_url from public.conversation_participants o
      join public.profiles p on p.id = o.user_id
      where o.conversation_id = c.id and c.kind = 'direct' and o.user_id <> auth.uid() limit 1)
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
  'DBA-M09: the caller''s accessible conversations with previews, unread counters and the other party''s avatar (RLS-filtered).';
