-- Раунд 2, правка 7 (DBA-M08 / M12 / M09): «Мои фотографии» (migration 20261219150000).
-- Fixtures: 2101 = client; 2102 = their active trainer; 2103 = a former trainer (ended);
-- 2104 = another client; 2105 = a pending trainer (invitation not accepted).
\set ON_ERROR_STOP 1
set client_min_messages = warning;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000002101', 'photo-client@test.local',  '{"account_role":"client","full_name":"Клиент Фото"}'),
  ('00000000-0000-0000-0000-000000002102', 'photo-trainer@test.local', '{"account_role":"trainer","full_name":"Тренер Фото"}'),
  ('00000000-0000-0000-0000-000000002103', 'photo-former@test.local',  '{"account_role":"trainer","full_name":"Бывший Фото"}'),
  ('00000000-0000-0000-0000-000000002104', 'photo-other@test.local',   '{"account_role":"client","full_name":"Другой Фото"}'),
  ('00000000-0000-0000-0000-000000002105', 'photo-pending@test.local', '{"account_role":"trainer","full_name":"Ожидающий Фото"}');
-- Fixture trainers are verified (round 3 stage 1, migration 20261220090000; tested in 220).
update public.profiles set trainer_verified_at = now() where account_role = 'trainer' and trainer_verified_at is null;
select tests.login('00000000-0000-0000-0000-000000002102');
insert into public.trainer_clients (trainer_id, client_id, requested_by) values
  ('00000000-0000-0000-0000-000000002102', '00000000-0000-0000-0000-000000002101', '00000000-0000-0000-0000-000000002102');
reset role;
select tests.login('00000000-0000-0000-0000-000000002103');
insert into public.trainer_clients (trainer_id, client_id, requested_by) values
  ('00000000-0000-0000-0000-000000002103', '00000000-0000-0000-0000-000000002101', '00000000-0000-0000-0000-000000002103');
reset role;
select tests.login('00000000-0000-0000-0000-000000002101');
select public.respond_trainer_client(id, true) from public.trainer_clients where client_id = auth.uid();
select public.start_direct_conversation('00000000-0000-0000-0000-000000002102') as conv \gset
select public.start_direct_conversation('00000000-0000-0000-0000-000000002103') as oldconv \gset
reset role;
select tests.login('00000000-0000-0000-0000-000000002103');
select public.end_trainer_client(id) from public.trainer_clients where trainer_id = auth.uid() and client_id = '00000000-0000-0000-0000-000000002101';
reset role;
select tests.login('00000000-0000-0000-0000-000000002105');
insert into public.trainer_clients (trainer_id, client_id, requested_by) values
  ('00000000-0000-0000-0000-000000002105', '00000000-0000-0000-0000-000000002101', '00000000-0000-0000-0000-000000002105');
reset role;

select tests.ok((select not public and file_size_limit = 3145728
                   and allowed_mime_types @> array['image/jpeg', 'image/png', 'image/webp'] and cardinality(allowed_mime_types) = 3
                   from storage.buckets where id = 'progress-photos'), 'bucket progress-photos: private, 3 MB, jpeg/png/webp');
select tests.ok((select photos_visible_to_trainer from public.profiles where id = '00000000-0000-0000-0000-000000002101'),
  'the switch «Показывать тренеру» is on by default');

-- ------------------------------------------------ the client uploads two photos
select tests.login('00000000-0000-0000-0000-000000002101');
insert into storage.objects (bucket_id, name, owner_id) values
  ('progress-photos', '00000000-0000-0000-0000-000000002101/p1.webp', '00000000-0000-0000-0000-000000002101'),
  ('progress-photos', '00000000-0000-0000-0000-000000002101/p2.webp', '00000000-0000-0000-0000-000000002101');
select tests.fails($$insert into storage.objects (bucket_id, name) values ('progress-photos', '00000000-0000-0000-0000-000000002104/spoof.webp')$$,
  'the client cannot upload into another client''s folder');
insert into public.progress_photos (id, taken_on, angle, storage_path, width, height) values
  ('00000000-0000-0000-0000-0000000021a1', current_date - 30, 'front', '00000000-0000-0000-0000-000000002101/p1.webp', 1200, 1600),
  ('00000000-0000-0000-0000-0000000021a2', current_date, 'front', '00000000-0000-0000-0000-000000002101/p2.webp', 1200, 1600);
select tests.ok((select count(*) from public.progress_photos) = 2 and (select client_id = auth.uid() from public.progress_photos limit 1),
  'the client added two photos (client_id defaults to themself)');
select tests.fails($$insert into public.progress_photos (angle, storage_path) values ('diagonal', '00000000-0000-0000-0000-000000002101/x.webp')$$,
  'an unknown angle is refused');
select tests.fails($$insert into public.progress_photos (angle, storage_path) values ('front', '00000000-0000-0000-0000-000000002104/x.webp')$$,
  'a path outside the own folder is refused');
select tests.fails($$insert into public.progress_photos (client_id, angle, storage_path) values ('00000000-0000-0000-0000-000000002104', 'front', '00000000-0000-0000-0000-000000002104/x.webp')$$,
  'a photo cannot be added for another client');
select tests.fails($$insert into public.progress_photos (taken_on, angle, storage_path) values (current_date + 10, 'front', '00000000-0000-0000-0000-000000002101/f.webp')$$,
  'a date in the future is refused');
update public.progress_photos set taken_on = current_date - 1, angle = 'side' where id = '00000000-0000-0000-0000-0000000021a2';
select tests.ok((select taken_on = current_date - 1 and angle = 'side' from public.progress_photos where id = '00000000-0000-0000-0000-0000000021a2'),
  'the client changes the date and the angle');
select tests.fails($$update public.progress_photos set storage_path = 'x' where id = '00000000-0000-0000-0000-0000000021a2'$$,
  'the storage path cannot be changed');
reset role;

-- ------------------------------------------------ the active trainer
select tests.ok((select count(*) from public.notifications where user_id = '00000000-0000-0000-0000-000000002102' and kind = 'progress_photo') = 2,
  'the active trainer got one notification per new photo');
select tests.ok((select count(*) from public.notifications where user_id in ('00000000-0000-0000-0000-000000002103', '00000000-0000-0000-0000-000000002105')
                   and kind = 'progress_photo') = 0, 'former / pending trainers are not notified');
select tests.login('00000000-0000-0000-0000-000000002102');
select tests.ok(tests.count_rows($$select 1 from public.progress_photos$$) = 2, 'the active trainer sees the photos');
select tests.ok(tests.count_rows($$select 1 from storage.objects where bucket_id = 'progress-photos'$$) = 2, 'the active trainer can read the objects (signed links)');
with d as (delete from public.progress_photos returning 1) select tests.ok(count(*) = 0, 'the trainer cannot delete photos') from d;
with u as (update public.progress_photos set angle = 'back' returning 1) select tests.ok(count(*) = 0, 'the trainer cannot change photos') from u;
with d as (delete from storage.objects where bucket_id = 'progress-photos' returning 1) select tests.ok(count(*) = 0, 'the trainer cannot delete objects') from d;
select tests.fails($$insert into storage.objects (bucket_id, name) values ('progress-photos', '00000000-0000-0000-0000-000000002101/t.webp')$$,
  'the trainer cannot upload into the client''s folder');
select tests.fails($$insert into storage.objects (bucket_id, name) values ('progress-photos', '00000000-0000-0000-0000-000000002102/t.webp')$$,
  'a trainer cannot upload photos at all');
-- the «seen» mark
insert into public.progress_photo_seen (client_id) values ('00000000-0000-0000-0000-000000002101')
  on conflict (trainer_id, client_id) do update set seen_at = now();
select tests.ok(tests.count_rows($$select 1 from public.progress_photo_seen$$) = 1, 'the trainer marks the photos seen');
select tests.fails($$insert into public.progress_photo_seen (client_id) values ('00000000-0000-0000-0000-000000002104')$$,
  'no «seen» mark for someone else''s client');
-- «Обсудить в чате»: the trainer can start it too
insert into public.messages (conversation_id, kind, body, progress_photo_id)
  values (:'conv', 'text', 'Фото прогресса: спереди', '00000000-0000-0000-0000-0000000021a1');
select tests.ok((select count(*) from public.messages where progress_photo_id = '00000000-0000-0000-0000-0000000021a1') = 1,
  'the trainer discusses a photo in the thread with the client');
select tests.fails(format($$insert into public.messages (conversation_id, kind, body, progress_photo_id) values (%L, 'voice', 'x', %L)$$,
  :'conv', '00000000-0000-0000-0000-0000000021a1'), 'a discussed photo must be a text message');
reset role;

-- ------------------------------------------------ nobody else
select tests.login('00000000-0000-0000-0000-000000002103');
select tests.ok(tests.count_rows($$select 1 from public.progress_photos$$) = 0, 'a former trainer sees nothing');
select tests.ok(tests.count_rows($$select 1 from storage.objects where bucket_id = 'progress-photos'$$) = 0, 'a former trainer reads no objects');
reset role;
select tests.login('00000000-0000-0000-0000-000000002105');
select tests.ok(tests.count_rows($$select 1 from public.progress_photos$$) = 0, 'a pending trainer sees nothing');
reset role;
select tests.login('00000000-0000-0000-0000-000000002104');
select tests.ok(tests.count_rows($$select 1 from public.progress_photos$$) = 0, 'another client sees nothing');
select tests.ok(tests.count_rows($$select 1 from storage.objects where bucket_id = 'progress-photos'$$) = 0, 'another client reads no objects');
select tests.ok(tests.count_rows($$select 1 from public.messages where progress_photo_id is not null$$) = 0, 'another client does not see the discussion');
reset role;

-- ------------------------------------------------ the client discusses; a former trainer's thread is refused
select tests.login('00000000-0000-0000-0000-000000002101');
insert into public.messages (conversation_id, kind, body, progress_photo_id)
  values (:'conv', 'text', 'Фото прогресса: сбоку', '00000000-0000-0000-0000-0000000021a2');
select tests.ok((select count(*) from public.messages where conversation_id = :'conv' and progress_photo_id is not null) = 2,
  'the client discusses a photo with the active trainer');
select tests.fails(format($$insert into public.messages (conversation_id, kind, body, progress_photo_id) values (%L, 'text', 'x', %L)$$,
  :'oldconv', '00000000-0000-0000-0000-0000000021a1'), 'not in the thread with a former trainer');

-- ------------------------------------------------ the switch off: the trainer loses sight, no notifications
update public.profiles set photos_visible_to_trainer = false where id = auth.uid();
insert into storage.objects (bucket_id, name, owner_id) values
  ('progress-photos', '00000000-0000-0000-0000-000000002101/p3.webp', '00000000-0000-0000-0000-000000002101');
insert into public.progress_photos (id, angle, storage_path) values
  ('00000000-0000-0000-0000-0000000021a3', 'back', '00000000-0000-0000-0000-000000002101/p3.webp');
select tests.ok(tests.count_rows($$select 1 from public.progress_photos$$) = 3, 'the client still sees all their photos');
reset role;
select tests.ok((select count(*) from public.notifications where kind = 'progress_photo') = 2, 'no notification while the switch is off');
select tests.login('00000000-0000-0000-0000-000000002102');
select tests.ok(tests.count_rows($$select 1 from public.progress_photos$$) = 0, 'switch off: the trainer sees no photos');
select tests.ok(tests.count_rows($$select 1 from storage.objects where bucket_id = 'progress-photos'$$) = 0, 'switch off: no signed links for the trainer');
select tests.ok((select not photos_visible_to_trainer from public.profiles where id = '00000000-0000-0000-0000-000000002101'),
  'the trainer can read the switch (to say «клиент скрыл фото»)');
select tests.fails(format($$insert into public.messages (conversation_id, kind, body, progress_photo_id) values (%L, 'text', 'x', %L)$$,
  :'conv', '00000000-0000-0000-0000-0000000021a1'), 'switch off: the trainer cannot start a photo discussion');
reset role;

-- ------------------------------------------------ the client deletes a photo: row, object, notification, chat link
select tests.login('00000000-0000-0000-0000-000000002101');
update public.profiles set photos_visible_to_trainer = true where id = auth.uid();
with d as (delete from public.progress_photos where id = '00000000-0000-0000-0000-0000000021a1' returning 1)
select tests.ok(count(*) = 1, 'the client deletes a photo') from d;
with d as (delete from storage.objects where bucket_id = 'progress-photos' and name like '%/p1.webp' returning 1)
select tests.ok(count(*) = 1, 'the client deletes its object') from d;
reset role;
select tests.ok((select count(*) from public.notifications where progress_photo_id = '00000000-0000-0000-0000-0000000021a1') = 0,
  'its notification is gone');
select tests.ok((select count(*) from public.messages where body = 'Фото прогресса: спереди' and progress_photo_id is null) = 1,
  'the chat message stays, without the photo link');

\echo 'All progress photo assertions passed'
