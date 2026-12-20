-- Раунд 2, правка 6 (DBA-M01/M02): the avatars bucket (migration 20261219140000).
-- 2001 / 2002 = two users. A user writes, lists and deletes only inside <own id>/;
-- profiles.avatar_url accepts only a short http(s) link or null.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000002001', 'avatar-a@test.local', '{"account_role":"client","full_name":"Аватар А"}'),
  ('00000000-0000-0000-0000-000000002002', 'avatar-b@test.local', '{"account_role":"trainer","full_name":"Аватар Б"}');
-- Fixture trainers are verified (round 3 stage 1, migration 20261220090000; tested in 220).
update public.profiles set trainer_verified_at = now() where account_role = 'trainer' and trainer_verified_at is null;

select tests.ok((select public and file_size_limit = 1048576
                   and allowed_mime_types @> array['image/jpeg', 'image/png', 'image/webp']
                   and cardinality(allowed_mime_types) = 3
                   from storage.buckets where id = 'avatars'), 'bucket avatars: public read, 1 MB, jpeg/png/webp');

select tests.login('00000000-0000-0000-0000-000000002001');
insert into storage.objects (bucket_id, name, owner_id)
  values ('avatars', '00000000-0000-0000-0000-000000002001/a1.webp', '00000000-0000-0000-0000-000000002001');
select tests.fails($$insert into storage.objects (bucket_id, name) values ('avatars', '00000000-0000-0000-0000-000000002002/spoof.webp')$$,
  'cannot upload into another user''s folder');
select tests.fails($$insert into storage.objects (bucket_id, name) values ('avatars', 'top-level.webp')$$,
  'cannot upload outside a user folder');
select tests.ok(tests.count_rows($$select 1 from storage.objects where bucket_id = 'avatars'$$) = 1, 'the owner lists their avatar');
update public.profiles set avatar_url = 'https://example.supabase.co/storage/v1/object/public/avatars/00000000-0000-0000-0000-000000002001/a1.webp'
 where id = auth.uid();
select tests.ok((select avatar_url like 'https://%/avatars/%' from public.profiles where id = auth.uid()), 'avatar_url saved');
select tests.fails($$update public.profiles set avatar_url = 'data:image/png;base64,AAAA' where id = auth.uid()$$,
  'a data: URL is refused');
select tests.fails(format($$update public.profiles set avatar_url = %L where id = auth.uid()$$, 'https://x/' || repeat('a', 1100)),
  'a link longer than 1024 is refused');
reset role;

select tests.login('00000000-0000-0000-0000-000000002002');
select tests.ok(tests.count_rows($$select 1 from storage.objects where bucket_id = 'avatars'$$) = 0, 'another user does not list it (public URL only)');
with d as (delete from storage.objects where bucket_id = 'avatars' returning 1)
select tests.ok(count(*) = 0, 'another user cannot delete it') from d;
with u as (update storage.objects set name = '00000000-0000-0000-0000-000000002002/x.webp' where bucket_id = 'avatars' returning 1)
select tests.ok(count(*) = 0, 'another user cannot move it') from u;
reset role;

select tests.login('00000000-0000-0000-0000-000000002001');
update public.profiles set avatar_url = null where id = auth.uid();
with d as (delete from storage.objects where bucket_id = 'avatars' returning 1)
select tests.ok(count(*) = 1, 'the owner removes their avatar') from d;
select tests.ok((select avatar_url is null from public.profiles where id = auth.uid()), 'avatar_url back to null (initials)');
reset role;

-- The chat list carries the other party's avatar.
select tests.ok((select count(*) from pg_proc p, unnest(p.proargnames) as a(n)
                  where p.proname = 'get_chat_inbox' and a.n = 'other_avatar_url') = 1, 'get_chat_inbox returns other_avatar_url');

select 'All avatar assertions passed' as result;
