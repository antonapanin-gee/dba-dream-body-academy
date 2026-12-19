-- Раунд 2, правка 7 (owner-approved 2026-12-19), DBA-M08 (+M12 notifications, M09 chat):
-- «Мои фотографии» — progress photos before / after.
--
--   * The client uploads a photo with a date (today by default, editable) and an angle
--     (front / side / back); the page shrinks it (≤ 1600 px, webp / jpeg) before upload.
--   * Storage bucket `progress-photos`: PRIVATE, 3 MB per object, jpeg / png / webp; path
--     <client id>/<random uuid>.<ext>. The page shows a photo by a short-lived signed link.
--   * Who sees a client's photos: the client, and their ACTIVE trainer while the client's
--     switch «Показывать мои фотографии тренеру» (profiles.photos_visible_to_trainer,
--     default true) is on. Nobody else: not former / pending trainers, not club admins.
--     One rule, private.can_view_progress_photos(), for the table and for Storage.
--   * Only the client writes: adds, changes the date / angle, deletes (row + object).
--   * The active trainer gets a notification (kind progress_photo) on each new photo while
--     the switch is on; the trainer's tile shows «новое» for photos newer than
--     progress_photo_seen.seen_at (the trainer's own mark, per client).
--   * «Обсудить в чате»: messages.progress_photo_id — a text message in the direct thread
--     between the client and their active trainer, sent by either of them.
-- Forward-only, additive.

-- ---------------------------------------------------------------------------
-- The client's switch.
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column photos_visible_to_trainer boolean not null default true;
comment on column public.profiles.photos_visible_to_trainer is
  'DBA-M08 правка 7: false = the active trainer does not see the client''s progress photos.';
grant update (photos_visible_to_trainer) on public.profiles to authenticated;

-- ---------------------------------------------------------------------------
-- Who may see the photos of p_client_id.
-- ---------------------------------------------------------------------------
create or replace function private.can_view_progress_photos(p_client_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select p_client_id is not null and (
    p_client_id = auth.uid()
    or exists (
      select 1
        from public.trainer_clients tc
        join public.profiles p on p.id = tc.client_id
       where tc.trainer_id = auth.uid() and tc.client_id = p_client_id and tc.status = 'active'
         and p.photos_visible_to_trainer));
$$;
comment on function private.can_view_progress_photos(uuid) is
  'DBA-M08 правка 7: the client themself, or their active trainer while photos_visible_to_trainer is on.';

-- The same for a Storage object name <client id>/<file>; anything else is false.
create or replace function private.can_view_progress_photo_object(p_name text)
returns boolean
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_folder text := (storage.foldername(p_name))[1];
begin
  if v_folder is null or v_folder !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return false;
  end if;
  return private.can_view_progress_photos(v_folder::uuid);
end;
$$;

revoke all on function private.can_view_progress_photos(uuid), private.can_view_progress_photo_object(text) from public, anon;
grant execute on function private.can_view_progress_photos(uuid), private.can_view_progress_photo_object(text)
  to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- progress_photos
-- ---------------------------------------------------------------------------
create table public.progress_photos (
  id            uuid primary key default gen_random_uuid(),
  client_id     uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  taken_on      date not null default current_date,
  angle         text not null check (angle in ('front', 'side', 'back')),
  storage_path  text not null unique,
  width         integer check (width between 1 and 10000),
  height        integer check (height between 1 and 10000),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint progress_photos_taken_on_chk check (taken_on between date '2000-01-01' and current_date + 1),
  constraint progress_photos_path_chk check (
    storage_path like client_id::text || '/%' and length(storage_path) <= 200 and storage_path !~ '\.\.')
);
create index progress_photos_client_idx on public.progress_photos (client_id, taken_on desc, created_at desc);
comment on table public.progress_photos is
  'DBA-M08 правка 7: the client''s progress photos (date, angle, object in the private bucket progress-photos).';

alter table public.progress_photos enable row level security;
revoke all on public.progress_photos from anon, authenticated;
grant select, delete on public.progress_photos to authenticated;
grant insert (id, client_id, taken_on, angle, storage_path, width, height) on public.progress_photos to authenticated;
grant update (taken_on, angle) on public.progress_photos to authenticated;
grant select, insert, update, delete on public.progress_photos to service_role;

create policy progress_photos_select on public.progress_photos
  for select to authenticated
  using (private.can_view_progress_photos(client_id));

create policy progress_photos_insert_own on public.progress_photos
  for insert to authenticated
  with check (client_id = (select auth.uid()) and private.current_account_role() = 'client');

create policy progress_photos_update_own on public.progress_photos
  for update to authenticated
  using (client_id = (select auth.uid()))
  with check (client_id = (select auth.uid()));

create policy progress_photos_delete_own on public.progress_photos
  for delete to authenticated
  using (client_id = (select auth.uid()));

create or replace function private.touch_progress_photo()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
create trigger progress_photos_touch before update on public.progress_photos
  for each row execute function private.touch_progress_photo();

-- ---------------------------------------------------------------------------
-- The trainer's «seen» mark per client («новое» on the tile).
-- ---------------------------------------------------------------------------
create table public.progress_photo_seen (
  trainer_id  uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  client_id   uuid not null references public.profiles (id) on delete cascade,
  seen_at     timestamptz not null default now(),
  primary key (trainer_id, client_id)
);
comment on table public.progress_photo_seen is
  'DBA-M08 правка 7: when the trainer last opened the client''s photos; newer photos are «новое».';
alter table public.progress_photo_seen enable row level security;
revoke all on public.progress_photo_seen from anon, authenticated;
grant select, insert, update on public.progress_photo_seen to authenticated;
grant select, insert, update, delete on public.progress_photo_seen to service_role;

create policy progress_photo_seen_select_own on public.progress_photo_seen
  for select to authenticated
  using (trainer_id = (select auth.uid()));
create policy progress_photo_seen_insert_own on public.progress_photo_seen
  for insert to authenticated
  with check (trainer_id = (select auth.uid()) and private.is_trainer_of(client_id));
create policy progress_photo_seen_update_own on public.progress_photo_seen
  for update to authenticated
  using (trainer_id = (select auth.uid()))
  with check (trainer_id = (select auth.uid()) and private.is_trainer_of(client_id));

-- ---------------------------------------------------------------------------
-- Storage: the private bucket.
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('progress-photos', 'progress-photos', false, 3145728, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

create policy progress_photos_objects_insert_own on storage.objects
  for insert to authenticated
  with check (bucket_id = 'progress-photos' and (storage.foldername(name))[1] = (select auth.uid())::text
              and private.current_account_role() = 'client');

-- Reading (signed links, download) — the same rule as the table.
create policy progress_photos_objects_select on storage.objects
  for select to authenticated
  using (bucket_id = 'progress-photos' and private.can_view_progress_photo_object(name));

create policy progress_photos_objects_delete_own on storage.objects
  for delete to authenticated
  using (bucket_id = 'progress-photos' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- ---------------------------------------------------------------------------
-- M12: the active trainer is notified of a new photo (while the switch is on).
-- ---------------------------------------------------------------------------
alter table public.notifications
  add column progress_photo_id uuid references public.progress_photos (id) on delete cascade;
alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('message', 'voice_message', 'assigned_workout', 'workout_completed', 'progress_photo'));
alter table public.notifications drop constraint notifications_payload_chk;
alter table public.notifications add constraint notifications_payload_chk check (
  (kind in ('message', 'voice_message') and conversation_id is not null and message_id is not null)
  or (kind in ('assigned_workout', 'workout_completed') and workout_session_id is not null)
  or (kind = 'progress_photo' and progress_photo_id is not null));
create unique index notifications_progress_photo_uidx
  on public.notifications (progress_photo_id, user_id) where kind = 'progress_photo';

create or replace function private.notify_progress_photo()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.notifications (user_id, kind, progress_photo_id)
  select tc.trainer_id, 'progress_photo', new.id
    from public.trainer_clients tc
    join public.profiles p on p.id = tc.client_id
   where tc.client_id = new.client_id and tc.status = 'active' and p.photos_visible_to_trainer
  on conflict do nothing;
  return new;
end;
$$;
create trigger progress_photos_notify after insert on public.progress_photos
  for each row execute function private.notify_progress_photo();
revoke execute on function private.notify_progress_photo() from public, anon, authenticated;
grant execute on function private.notify_progress_photo() to service_role;

-- ---------------------------------------------------------------------------
-- M09: «Обсудить в чате» — a message that points at a photo.
-- ---------------------------------------------------------------------------
alter table public.messages
  add column progress_photo_id uuid references public.progress_photos (id) on delete set null;
create index messages_progress_photo_idx on public.messages (progress_photo_id) where progress_photo_id is not null;
comment on column public.messages.progress_photo_id is
  'DBA-M09 правка 7: «Обсудить в чате» — the progress photo discussed, in the direct thread client ↔ active trainer.';
grant insert (progress_photo_id) on public.messages to authenticated;

create or replace function private.check_message_progress_photo()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_client uuid;
begin
  if new.progress_photo_id is null then
    return new;
  end if;
  if new.kind <> 'text' then
    raise exception 'a discussed photo must be a text message' using errcode = '22023';
  end if;
  select ph.client_id into v_client from public.progress_photos ph where ph.id = new.progress_photo_id;
  if v_client is null then
    raise exception 'photo not found' using errcode = '42501';
  end if;
  -- The sender is the client or their active trainer (who may see the photo now) …
  if not (new.sender_id = v_client
          or (exists (select 1 from public.trainer_clients tc
                       where tc.trainer_id = new.sender_id and tc.client_id = v_client and tc.status = 'active')
              and (select p.photos_visible_to_trainer from public.profiles p where p.id = v_client))) then
    raise exception 'only the client or their active trainer can discuss this photo' using errcode = '42501';
  end if;
  -- … and the thread is the direct one between the client and an active trainer of theirs.
  if not exists (
    select 1
      from public.conversations c
      join public.conversation_participants o on o.conversation_id = c.id and o.user_id <> new.sender_id
      join public.trainer_clients tc on tc.client_id = v_client and tc.status = 'active'
                                    and tc.trainer_id in (o.user_id, new.sender_id)
                                    and v_client in (o.user_id, new.sender_id)
     where c.id = new.conversation_id and c.kind = 'direct'
  ) then
    raise exception 'a photo can be discussed only between the client and their active trainer' using errcode = '42501';
  end if;
  return new;
end;
$$;
comment on function private.check_message_progress_photo() is
  'DBA-M09 правка 7: messages.progress_photo_id only in the direct thread client ↔ active trainer.';
create trigger messages_progress_photo before insert on public.messages
  for each row execute function private.check_message_progress_photo();
grant execute on function private.check_message_progress_photo() to authenticated, service_role;
