-- DBA-M12 notifications + unread e-mail digest (migration 20261217090000).
-- Runs after 010..090. Own fixtures:
--   1711 = trainer, 1712 = client (active link), 1713 = client (active link, muted dialogue)
-- Covers: the message trigger (recipient only, kind mapping, mute), the
-- notify_email flag, the digest candidates (min age, opt-out, read rows),
-- mark_digest_emailed + the 1-e-mail-per-hour-per-conversation limit, and
-- that end users cannot call the digest RPCs.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000001711', 'digest-trainer@test.local', '{"account_role":"trainer","full_name":"Тренер Дайджест"}'),
  ('00000000-0000-0000-0000-000000001712', 'digest-client@test.local',  '{"account_role":"client","full_name":"Клиент Дайджест"}'),
  ('00000000-0000-0000-0000-000000001713', 'digest-muted@test.local',   '{"account_role":"client","full_name":"Клиент Без Звука"}');
-- Fixture trainers are verified (round 3 stage 1, migration 20261220090000; tested in 220).
update public.profiles set trainer_verified_at = now() where account_role = 'trainer' and trainer_verified_at is null;

-- Active links trainer -> both clients (real flow, as in 090).
select tests.login('00000000-0000-0000-0000-000000001711');
insert into public.trainer_clients (trainer_id, client_id, requested_by) values
  ('00000000-0000-0000-0000-000000001711', '00000000-0000-0000-0000-000000001712', '00000000-0000-0000-0000-000000001711'),
  ('00000000-0000-0000-0000-000000001711', '00000000-0000-0000-0000-000000001713', '00000000-0000-0000-0000-000000001711');
reset role;

select tests.login('00000000-0000-0000-0000-000000001712');
select public.respond_trainer_client(
  (select id from public.trainer_clients where client_id = auth.uid()), true);
reset role;
select tests.login('00000000-0000-0000-0000-000000001713');
select public.respond_trainer_client(
  (select id from public.trainer_clients where client_id = auth.uid()), true);
reset role;

-- Conversations (fixtures with fixed ids; the RPC path is covered by 010).
insert into public.conversations (id, kind, direct_key, created_by) values
  ('d0000000-0000-0000-0000-000000000105', 'direct',
   '00000000-0000-0000-0000-000000001711:00000000-0000-0000-0000-000000001712',
   '00000000-0000-0000-0000-000000001711'),
  ('d0000000-0000-0000-0000-000000000106', 'direct',
   '00000000-0000-0000-0000-000000001711:00000000-0000-0000-0000-000000001713',
   '00000000-0000-0000-0000-000000001711');
insert into public.conversation_participants (conversation_id, user_id, muted) values
  ('d0000000-0000-0000-0000-000000000105', '00000000-0000-0000-0000-000000001711', false),
  ('d0000000-0000-0000-0000-000000000105', '00000000-0000-0000-0000-000000001712', false),
  ('d0000000-0000-0000-0000-000000000106', '00000000-0000-0000-0000-000000001711', false),
  ('d0000000-0000-0000-0000-000000000106', '00000000-0000-0000-0000-000000001713', true);

-- ------------------------------------------------------------ the trigger
-- Client writes in dialogue A: the trainer gets a 'message' notification,
-- the sender gets none.
select tests.login('00000000-0000-0000-0000-000000001712');
insert into public.messages (conversation_id, kind, body)
  values ('d0000000-0000-0000-0000-000000000105', 'text', 'Привет, тренер!');
reset role;
select tests.ok((select count(*) from public.notifications
                  where user_id = '00000000-0000-0000-0000-000000001711'
                    and kind = 'message'
                    and conversation_id = 'd0000000-0000-0000-0000-000000000105') = 1,
  'text message notifies the other participant');
select tests.ok((select count(*) from public.notifications
                  where user_id = '00000000-0000-0000-0000-000000001712') = 0,
  'the sender is not notified');

-- Trainer answers with a voice message: kind maps to 'voice_message'.
insert into storage.objects (bucket_id, name, owner_id) values
  ('voice-messages', 'd0000000-0000-0000-0000-000000000105/00000000-0000-0000-0000-000000001711/v1.mp4',
   '00000000-0000-0000-0000-000000001711');
select tests.login('00000000-0000-0000-0000-000000001711');
insert into public.messages (conversation_id, kind, voice_storage_path, voice_duration_ms, voice_mime_type, voice_size_bytes)
  values ('d0000000-0000-0000-0000-000000000105', 'voice',
          'd0000000-0000-0000-0000-000000000105/00000000-0000-0000-0000-000000001711/v1.mp4',
          4200, 'audio/mp4', 51234);
reset role;
select tests.ok((select count(*) from public.notifications
                  where user_id = '00000000-0000-0000-0000-000000001712'
                    and kind = 'voice_message') = 1,
  'voice message notifies as voice_message');

-- Muted dialogue: the trainer writes, the muted client gets nothing.
select tests.login('00000000-0000-0000-0000-000000001711');
insert into public.messages (conversation_id, kind, body)
  values ('d0000000-0000-0000-0000-000000000106', 'text', 'Ты тут?');
reset role;
select tests.ok((select count(*) from public.notifications
                  where user_id = '00000000-0000-0000-0000-000000001713') = 0,
  'a muted participant is not notified');

-- ------------------------------------------------------------ RLS on rows
select tests.login('00000000-0000-0000-0000-000000001712');
select tests.ok(tests.count_rows('select 1 from public.notifications') = 1,
  'a user sees only own notifications');
select tests.fails($$insert into public.notifications (user_id, kind, conversation_id, message_id)
  select auth.uid(), 'message', conversation_id, id from public.messages limit 1$$,
  'end users cannot create notifications');
update public.notifications set read_at = now();
select tests.ok((select count(*) from public.notifications where read_at is not null) = 1,
  'the recipient can mark own notifications read');
reset role;
-- Undo the read mark: the digest assertions below need the row unread.
update public.notifications set read_at = null
 where user_id = '00000000-0000-0000-0000-000000001712';

-- ------------------------------------------------------- notify_email flag
select tests.login('00000000-0000-0000-0000-000000001713');
update public.profiles set notify_email = false where id = auth.uid();
select tests.ok((select not notify_email from public.profiles where id = auth.uid()),
  'the user can turn the digest off on own profile');
update public.profiles set notify_email = true where id = auth.uid();
reset role;

-- ------------------------------------------------------ digest candidates
-- (tests.ok is not granted to service_role: capture under the role, assert after.)
set role service_role;
select (select count(*) from public.get_digest_candidates(120, 100)
         where user_id in ('00000000-0000-0000-0000-000000001711', '00000000-0000-0000-0000-000000001712')) as fresh_groups,
       (select count(*) from public.get_digest_candidates(0, 100)
         where user_id in ('00000000-0000-0000-0000-000000001711', '00000000-0000-0000-0000-000000001712')) as all_groups,
       (select unread_count from public.get_digest_candidates(0, 100)
         where user_id = '00000000-0000-0000-0000-000000001711'
           and conversation_id = 'd0000000-0000-0000-0000-000000000105') as trainer_count
\gset
reset role;
select tests.ok(:fresh_groups = 0, 'fresh notifications are below the default min age');
select tests.ok(:all_groups = 2, 'two pending groups: trainer/text and client/voice');
select tests.ok(:trainer_count = 1, 'the trainer group counts the client text message');

-- Opt-out removes the group even though an unread notification exists.
update public.profiles set notify_email = false
 where id = '00000000-0000-0000-0000-000000001712';
set role service_role;
select (select count(*) from public.get_digest_candidates(0, 100)
         where user_id = '00000000-0000-0000-0000-000000001712') as opted_out_groups \gset
reset role;
select tests.ok(:opted_out_groups = 0, 'notify_email = false removes the group from the digest');
update public.profiles set notify_email = true
 where id = '00000000-0000-0000-0000-000000001712';

-- ------------------------------------------- mark + the 1-per-hour limit
set role service_role;
select notification_ids as trainer_ids from public.get_digest_candidates(0, 100)
 where user_id = '00000000-0000-0000-0000-000000001711' \gset
select public.mark_digest_emailed(:'trainer_ids'::uuid[]) as marked \gset
select (select count(*) from public.get_digest_candidates(0, 100)
         where user_id = '00000000-0000-0000-0000-000000001711') as trainer_groups_after \gset
reset role;
select tests.ok(:marked = 1, 'mark_digest_emailed stamps the sent rows');
select tests.ok(:trainer_groups_after = 0, 'the stamped group leaves the candidates');

-- A new message arrives in the same dialogue: the notification exists, but
-- the hourly limit keeps the dialogue out of the digest.
select tests.login('00000000-0000-0000-0000-000000001712');
insert into public.messages (conversation_id, kind, body)
  values ('d0000000-0000-0000-0000-000000000105', 'text', 'Ещё одно сообщение');
reset role;
select tests.ok((select count(*) from public.notifications
                  where user_id = '00000000-0000-0000-0000-000000001711'
                    and emailed_at is null and read_at is null) = 1,
  'the new notification is pending');
set role service_role;
select (select count(*) from public.get_digest_candidates(0, 100)
         where user_id = '00000000-0000-0000-0000-000000001711'
           and conversation_id = 'd0000000-0000-0000-0000-000000000105') as limited_groups,
       (select count(*) from public.get_digest_candidates(0, 100)
         where user_id = '00000000-0000-0000-0000-000000001712') as other_groups
\gset
reset role;
select tests.ok(:limited_groups = 0, 'one e-mail per hour per conversation: the dialogue waits');
select tests.ok(:other_groups = 1, 'other dialogues are unaffected by the limit');

-- Read rows leave the digest as well.
select tests.login('00000000-0000-0000-0000-000000001712');
update public.notifications set read_at = now() where user_id = auth.uid();
reset role;
set role service_role;
select (select count(*) from public.get_digest_candidates(0, 100)
         where user_id in ('00000000-0000-0000-0000-000000001711', '00000000-0000-0000-0000-000000001712')) as groups_after_read \gset
reset role;
select tests.ok(:groups_after_read = 0, 'read notifications are not digested');

-- ------------------------------------------------- end users cannot digest
select tests.login('00000000-0000-0000-0000-000000001712');
select tests.fails($$select public.get_digest_candidates(0, 10)$$,
  'end users cannot read digest candidates');
select tests.fails($$select public.mark_digest_emailed(array[]::uuid[])$$,
  'end users cannot stamp digest rows');
reset role;

select 'All notification / digest assertions passed' as result;
