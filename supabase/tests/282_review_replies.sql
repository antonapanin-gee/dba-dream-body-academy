begin;
\set ON_ERROR_STOP 1
set client_min_messages = warning;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000002771', 'dba-e2e-test+cal-trainer@example.com',  '{"account_role":"trainer","full_name":"Тренер Календаря"}'),
  ('00000000-0000-0000-0000-000000002772', 'dba-e2e-test+cal-client@example.com',   '{"account_role":"client","full_name":"Клиент Календаря"}'),
  ('00000000-0000-0000-0000-000000002773', 'dba-e2e-test+cal-client2@example.com',  '{"account_role":"client","full_name":"Бывший Клиент"}'),
  ('00000000-0000-0000-0000-000000002774', 'dba-e2e-test+cal-trainer2@example.com', '{"account_role":"trainer","full_name":"Другой Тренер"}');
update public.profiles set trainer_verified_at = now() where id in ('00000000-0000-0000-0000-000000002771','00000000-0000-0000-0000-000000002774');
select tests.login('00000000-0000-0000-0000-000000002771');
insert into public.trainer_clients (trainer_id, client_id, requested_by) values
  ('00000000-0000-0000-0000-000000002771', '00000000-0000-0000-0000-000000002772', '00000000-0000-0000-0000-000000002771'),
  ('00000000-0000-0000-0000-000000002771', '00000000-0000-0000-0000-000000002773', '00000000-0000-0000-0000-000000002771');
reset role;
select tests.login('00000000-0000-0000-0000-000000002774');
insert into public.trainer_clients (trainer_id, client_id, requested_by) values
  ('00000000-0000-0000-0000-000000002774', '00000000-0000-0000-0000-000000002772', '00000000-0000-0000-0000-000000002774');
reset role;
select tests.login('00000000-0000-0000-0000-000000002772');
select public.respond_trainer_client(id, true) from public.trainer_clients where client_id = auth.uid();
reset role;
select tests.login('00000000-0000-0000-0000-000000002773');
select public.respond_trainer_client(id, true) from public.trainer_clients where client_id = auth.uid();
reset role;

insert into public.workout_sessions(id,trainer_id,client_id,title,scheduled_on)
 values('00000000-0000-0000-0000-0000000282a1','00000000-0000-0000-0000-000000002771','00000000-0000-0000-0000-000000002772','Тренировка',current_date);
update public.workout_sessions set status='completed' where id='00000000-0000-0000-0000-0000000282a1';
insert into public.checkin_schedules(id,trainer_id,client_id,title,questions_snapshot,frequency,starts_on)
 values('00000000-0000-0000-0000-0000000282a2','00000000-0000-0000-0000-000000002771','00000000-0000-0000-0000-000000002772','Чек-ин','[{"id":"q1","type":"scale5","label":"Оценка","required":true}]','daily',current_date);
insert into public.checkin_responses(id,schedule_id,client_id,due_on,answers)
 values('00000000-0000-0000-0000-0000000282a3','00000000-0000-0000-0000-0000000282a2','00000000-0000-0000-0000-000000002772',current_date,'{"q1":3}');
select tests.login('00000000-0000-0000-0000-000000002771');
select public.start_direct_conversation('00000000-0000-0000-0000-000000002772') as conv \gset
select public.start_direct_conversation('00000000-0000-0000-0000-000000002773') as wrong_chat \gset
insert into public.messages(conversation_id,kind,body,review_workout_id)
 values(:'conv','text','Ответ','00000000-0000-0000-0000-0000000282a1');
insert into public.messages(conversation_id,kind,body,review_checkin_id)
 values(:'conv','text','Ответ','00000000-0000-0000-0000-0000000282a3');
select tests.ok((select reviewed_at is null from public.workout_sessions where id='00000000-0000-0000-0000-0000000282a1'),'reply does not mark reviewed');
select tests.fails_with(format($q$insert into public.messages(conversation_id,kind,body,review_workout_id) values(%L,'text','x','00000000-0000-0000-0000-0000000282a1')$q$,:'wrong_chat'),'42501','wrong client');
select public.mark_reviewed('workout','00000000-0000-0000-0000-0000000282a1') as stamp \gset
select public.mark_reviewed('checkin','00000000-0000-0000-0000-0000000282a3') as stamp2 \gset
select public.undo_review('checkin','00000000-0000-0000-0000-0000000282a3',:'stamp2');
reset role;
select tests.login('00000000-0000-0000-0000-000000002774');
select tests.fails_with(format($q$select public.undo_review('workout','00000000-0000-0000-0000-0000000282a1',%L)$q$,:'stamp'),'42501','not author');
reset role;
select tests.login('00000000-0000-0000-0000-000000002772');
select tests.ok((select count(*)=2 from public.messages where conversation_id=:'conv'),'client sees both replies');
select tests.fails_with(format($q$insert into public.messages(conversation_id,kind,body,review_workout_id) values(%L,'text','x','00000000-0000-0000-0000-0000000282a1')$q$,:'conv'),'42501','client cannot attach review');
reset role;
select tests.login('00000000-0000-0000-0000-000000002771');
select public.undo_review('workout','00000000-0000-0000-0000-0000000282a1',:'stamp');
select tests.ok((select reviewed_at is null from public.workout_sessions where id='00000000-0000-0000-0000-0000000282a1'),'back in queue');
select tests.fails_with(format($q$select public.undo_review('workout','00000000-0000-0000-0000-0000000282a1',%L)$q$,:'stamp'),'42501','stale undo');
reset role;
insert into storage.objects(bucket_id,name,owner_id) values
 ('voice-messages',:'conv'||'/00000000-0000-0000-0000-000000002771/demo.mp4','00000000-0000-0000-0000-000000002771');
select tests.login('00000000-0000-0000-0000-000000002771');
insert into public.messages(conversation_id,kind,voice_storage_path,voice_duration_ms,voice_mime_type,voice_size_bytes,review_checkin_id)
 values(:'conv','voice',:'conv'||'/'||auth.uid()||'/demo.mp4',2000,'audio/mp4',1024,'00000000-0000-0000-0000-0000000282a3');
select public.mark_reviewed('workout','00000000-0000-0000-0000-0000000282a1') as again \gset
select public.end_trainer_client(id) from public.trainer_clients where client_id='00000000-0000-0000-0000-000000002772' and trainer_id=auth.uid();
select tests.fails_with(format($q$select public.undo_review('workout','00000000-0000-0000-0000-0000000282a1',%L)$q$,:'again'),'42501','ended link cannot undo');
select tests.fails_with(format($q$insert into public.messages(conversation_id,kind,body,review_checkin_id) values(%L,'text','x','00000000-0000-0000-0000-0000000282a3')$q$,:'conv'),'42501','ended link cannot answer');
select tests.ok(not exists(select 1 from public.messages where conversation_id=:'conv'),'ended link hides chat');
rollback;
