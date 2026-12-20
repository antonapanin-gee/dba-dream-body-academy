-- DBA-M09/M10/M12 (step B): live chat access — history is visible only
-- while the relationship is valid; the inbox RPC; read-state sync with
-- the in-app notifications; club-group access follows membership.
-- Own fixtures:
--   1741 = trainer, 1742 = client (active link), 1743 = client (active
--   link + club member), 1744 = stranger, 1745 = club owner, 1750 = club.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000001741', 'chat-trainer@test.local',  '{"account_role":"trainer","full_name":"Тренер Чата"}'),
  ('00000000-0000-0000-0000-000000001742', 'chat-client@test.local',   '{"account_role":"client","full_name":"Клиент Чата"}'),
  ('00000000-0000-0000-0000-000000001743', 'chat-clubber@test.local',  '{"account_role":"client","full_name":"Клубный Клиент"}'),
  ('00000000-0000-0000-0000-000000001744', 'chat-stranger@test.local', '{"account_role":"client","full_name":"Посторонний"}'),
  ('00000000-0000-0000-0000-000000001745', 'chat-club@test.local',     '{"account_role":"club","full_name":"Клуб Чата"}');
-- Fixture trainers are verified (round 3 stage 1, migration 20261220090000; tested in 220).
update public.profiles set trainer_verified_at = now() where account_role = 'trainer' and trainer_verified_at is null;

-- Active links trainer -> both clients (real flow, as in 090/105).
select tests.login('00000000-0000-0000-0000-000000001741');
insert into public.trainer_clients (trainer_id, client_id, requested_by) values
  ('00000000-0000-0000-0000-000000001741', '00000000-0000-0000-0000-000000001742', '00000000-0000-0000-0000-000000001741'),
  ('00000000-0000-0000-0000-000000001741', '00000000-0000-0000-0000-000000001743', '00000000-0000-0000-0000-000000001741');
reset role;
select tests.login('00000000-0000-0000-0000-000000001742');
select public.respond_trainer_client(
  (select id from public.trainer_clients where client_id = auth.uid()), true);
reset role;
select tests.login('00000000-0000-0000-0000-000000001743');
select public.respond_trainer_client(
  (select id from public.trainer_clients where client_id = auth.uid()), true);
reset role;

-- Club with the trainer and the second client as active members.
insert into public.clubs (id, created_by, name, slug)
values ('00000000-0000-0000-0000-000000001750', '00000000-0000-0000-0000-000000001745', 'Клуб Чата', 'chat-club');
insert into public.club_memberships (club_id, user_id, role, status, invited_by, joined_at)
values
  ('00000000-0000-0000-0000-000000001750', '00000000-0000-0000-0000-000000001741', 'trainer', 'active', '00000000-0000-0000-0000-000000001745', now()),
  ('00000000-0000-0000-0000-000000001750', '00000000-0000-0000-0000-000000001743', 'client', 'active', '00000000-0000-0000-0000-000000001745', now());

-- Direct conversation: the trainer writes a text and a voice message.
select tests.login('00000000-0000-0000-0000-000000001741');
select public.start_direct_conversation('00000000-0000-0000-0000-000000001742') as conv_id \gset
insert into public.messages (conversation_id, kind, body)
values (:'conv_id', 'text', 'Привет! Как тренировка?');
reset role;
insert into storage.objects (bucket_id, name, owner_id) values
  ('voice-messages', :'conv_id' || '/00000000-0000-0000-0000-000000001741/voice1.mp4',
   '00000000-0000-0000-0000-000000001741');
select tests.login('00000000-0000-0000-0000-000000001741');
insert into public.messages (conversation_id, kind, voice_storage_path, voice_duration_ms, voice_mime_type, voice_size_bytes)
values (:'conv_id', 'voice',
        :'conv_id' || '/00000000-0000-0000-0000-000000001741/voice1.mp4',
        4200, 'audio/mp4', 51234);
reset role;

-- The client sees everything, with counters.
select tests.login('00000000-0000-0000-0000-000000001742');
select tests.ok(tests.count_rows('select 1 from public.messages where conversation_id = ''' || :'conv_id' || '''') = 2,
  'client reads the history while the link is active');
select tests.ok((select unread_count from public.get_chat_inbox() where conversation_id = :'conv_id') = 2,
  'inbox: two unread for the client');
select tests.ok((select unread_voice_count from public.get_chat_inbox() where conversation_id = :'conv_id') = 1,
  'inbox: one unread voice message');
select tests.ok((select last_message_preview from public.get_chat_inbox() where conversation_id = :'conv_id') = 'Голосовое сообщение',
  'inbox preview names the voice message');
select tests.ok((select other_name from public.get_chat_inbox() where conversation_id = :'conv_id') = 'Тренер Чата',
  'inbox shows the other party name');

select public.mark_conversation_read(:'conv_id');
select tests.ok((select unread_count from public.get_chat_inbox() where conversation_id = :'conv_id') = 0,
  'after mark read the inbox counter is zero');
reset role;
select tests.ok((select count(*) from public.notifications
                  where user_id = '00000000-0000-0000-0000-000000001742'
                    and conversation_id = :'conv_id' and read_at is not null) = 2,
  'mark read also marks the in-app notifications read (DBA-M12)');

-- The client replies; the trainer sees it.
select tests.login('00000000-0000-0000-0000-000000001742');
insert into public.messages (conversation_id, kind, body)
values (:'conv_id', 'text', 'Всё отлично, спасибо!');
reset role;
select tests.login('00000000-0000-0000-0000-000000001741');
select tests.ok((select last_message_preview from public.get_chat_inbox() where conversation_id = :'conv_id') = 'Всё отлично, спасибо!',
  'trainer inbox preview is the reply text');
select tests.ok((select unread_count from public.get_chat_inbox() where conversation_id = :'conv_id') = 1,
  'trainer has one unread (the reply)');
reset role;

-- A stranger sees nothing.
select tests.login('00000000-0000-0000-0000-000000001744');
select tests.ok(tests.count_rows('select 1 from public.get_chat_inbox()') = 0,
  'stranger inbox is empty');
reset role;

-- Club group: access follows membership (club groups are created by a
-- club admin — here the owner — per create_group_conversation).
select tests.login('00000000-0000-0000-0000-000000001745');
select public.create_group_conversation('Группа клуба',
  array['00000000-0000-0000-0000-000000001741', '00000000-0000-0000-0000-000000001743']::uuid[],
  '00000000-0000-0000-0000-000000001750') as group_id \gset
reset role;
select tests.login('00000000-0000-0000-0000-000000001741');
insert into public.messages (conversation_id, kind, body)
values (:'group_id', 'text', 'Всем привет!');
reset role;
select tests.login('00000000-0000-0000-0000-000000001743');
select tests.ok(tests.count_rows('select 1 from public.messages where conversation_id = ''' || :'group_id' || '''') = 1,
  'active club member reads the group history');
reset role;
update public.club_memberships set status = 'left'
where club_id = '00000000-0000-0000-0000-000000001750' and user_id = '00000000-0000-0000-0000-000000001743';
select tests.login('00000000-0000-0000-0000-000000001743');
select tests.ok(tests.count_rows('select 1 from public.messages where conversation_id = ''' || :'group_id' || '''') = 0,
  'after leaving the club the group history is gone for that member');
reset role;

-- The link ends: BOTH sides lose the direct history.
select tests.login('00000000-0000-0000-0000-000000001741');
select public.end_trainer_client(
  (select id from public.trainer_clients
    where trainer_id = '00000000-0000-0000-0000-000000001741'
      and client_id = '00000000-0000-0000-0000-000000001742'));
select tests.ok(tests.count_rows('select 1 from public.messages where conversation_id = ''' || :'conv_id' || '''') = 0,
  'trainer loses the history when the link ends');
select tests.ok(tests.count_rows('select 1 from public.get_chat_inbox() where conversation_id = ''' || :'conv_id' || '''') = 0,
  'trainer inbox drops the closed conversation');
select tests.fails('insert into public.messages (conversation_id, kind, body) values (''' || :'conv_id' || ''', ''text'', ''ещё одно'')',
  'trainer cannot write into the closed thread');
reset role;

select tests.login('00000000-0000-0000-0000-000000001742');
select tests.ok(tests.count_rows('select 1 from public.conversations where id = ''' || :'conv_id' || '''') = 0,
  'client loses the conversation too');
select tests.ok(tests.count_rows('select 1 from public.get_chat_inbox()') = 0,
  'client inbox is empty after the link ended');
select tests.ok(tests.count_rows('select 1 from storage.objects where bucket_id = ''voice-messages'' and name = ''' || :'conv_id' || '/00000000-0000-0000-0000-000000001741/voice1.mp4''') = 0,
  'the voice file is not readable after the link ended');
reset role;
