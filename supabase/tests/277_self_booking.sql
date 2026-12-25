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

select tests.login('00000000-0000-0000-0000-000000002771');
insert into public.workout_sessions(id,trainer_id,client_id,title,scheduled_on) values
 ('00000000-0000-0000-0000-0000000277a1',auth.uid(),'00000000-0000-0000-0000-000000002772','Ноги',current_date+1),
 ('00000000-0000-0000-0000-0000000277a2',auth.uid(),'00000000-0000-0000-0000-000000002773','Спина',current_date+1);
select tests.fails_with($$select public.booking_windows(null)$$,'42501','server switch off');
reset role;
insert into private.platform_admins(user_id) values ('00000000-0000-0000-0000-000000002771');
select tests.login('00000000-0000-0000-0000-000000002771');
select public.change_booking_rollout('apply',(public.booking_rollout_state()->>'revision')::bigint,gen_random_uuid(),'all');
reset role;
delete from private.platform_admins where user_id='00000000-0000-0000-0000-000000002771';
select tests.login('00000000-0000-0000-0000-000000002771');
select public.publish_window(now()+interval '2 days',now()+interval '2 days 1 hour','UTC',60) as first_id \gset
select tests.fails_with($$select public.publish_window(now()+interval '2 days',now()+interval '2 days 2 hours','UTC',60)$$,'23P01','overlap');
select public.publish_window(now()+interval '2 days 1 hour',now()+interval '2 days 2 hours','UTC',60) as second_id \gset
reset role;
select tests.login('00000000-0000-0000-0000-000000002772');
select tests.fails_with($$select public.booking_windows(null)$$,'42501','client cannot manage');
select tests.fails_with($$select public.booking_windows('00000000-0000-0000-0000-0000000277a2')$$,'42501','another client');
select tests.fails_with($$delete from public.booking_slots$$,'42501','direct writes');
select tests.ok(jsonb_array_length(public.booking_windows('00000000-0000-0000-0000-0000000277a1'))=2,'available');
select public.book_window('00000000-0000-0000-0000-0000000277a1', :'first_id', null);
select public.book_window('00000000-0000-0000-0000-0000000277a1', :'first_id', null);
reset role;
select tests.login('00000000-0000-0000-0000-000000002773');
select tests.fails_with(format('select public.book_window(%L,%L,null)','00000000-0000-0000-0000-0000000277a2',:'first_id'),'55000','occupied');
select public.book_window('00000000-0000-0000-0000-0000000277a2', :'second_id', null);
reset role;
select tests.login('00000000-0000-0000-0000-000000002772');
select tests.fails_with(format('select public.book_window(%L,%L,%L)','00000000-0000-0000-0000-0000000277a1',:'second_id',:'first_id'),'55000','failed transfer');
select tests.ok((select scheduled_at=now()+interval '2 days' from public.workout_sessions where id='00000000-0000-0000-0000-0000000277a1'),'time preserved');
select public.book_window('00000000-0000-0000-0000-0000000277a1',null,:'first_id');
select tests.ok((select scheduled_at is null and status='planned' from public.workout_sessions where id='00000000-0000-0000-0000-0000000277a1'),'cancel keeps plan');
reset role;
select tests.login('00000000-0000-0000-0000-000000002773');
select public.book_window('00000000-0000-0000-0000-0000000277a2',:'first_id',:'second_id');
select public.end_trainer_client(id) from public.trainer_clients where client_id=auth.uid();
select tests.fails_with($$select public.booking_windows('00000000-0000-0000-0000-0000000277a2')$$,'42501','former client');
reset role;
select tests.ok(not exists(select from public.booking_slots where session_id is not null),'unlink releases slot');
select tests.login('00000000-0000-0000-0000-000000002771');
select public.remove_window(:'second_id');
select public.publish_window((current_date+8+time '23:45') at time zone 'Asia/Tbilisi',
  (current_date+9+time '00:30') at time zone 'Asia/Tbilisi','Asia/Tbilisi',0) as midnight_id \gset
select public.remove_window(:'midnight_id');
select (public.create_client_package('00000000-0000-0000-0000-000000002772','Пробный',3,current_date,current_date+3)).id as package_id \gset
select public.publish_window(now()+interval '6 days',now()+interval '6 days 1 hour','UTC',60) as late_id \gset
reset role;
set local dba.package_assign_rpc='on';
update public.workout_sessions set assigned_package_id=:'package_id' where id='00000000-0000-0000-0000-0000000277a1';
set local dba.package_assign_rpc='off';
insert into public.notifications(user_id,kind,workout_session_id,reminder_threshold,reminder_for)
values('00000000-0000-0000-0000-000000002772','workout_reminder','00000000-0000-0000-0000-0000000277a1','day',now()+interval '1 day');
select tests.login('00000000-0000-0000-0000-000000002772');
select tests.ok(jsonb_array_length(public.booking_windows('00000000-0000-0000-0000-0000000277a1'))=1,'released window is available again');
select tests.fails_with(format('select public.book_window(%L,%L,null)','00000000-0000-0000-0000-0000000277a1',:'late_id'),'55000','package ends before slot');
select public.book_window('00000000-0000-0000-0000-0000000277a1',:'first_id',null);
reset role;
select tests.ok(not exists(select from public.notifications where kind='workout_reminder' and workout_session_id='00000000-0000-0000-0000-0000000277a1'),'no pending reminder at old time');
-- A retry and an invalid transfer must preserve the confirmed booking and its reminder.
insert into public.notifications(user_id,kind,workout_session_id,reminder_threshold,reminder_for)
values('00000000-0000-0000-0000-000000002772','workout_reminder','00000000-0000-0000-0000-0000000277a1','day',now()+interval '2 days');
select tests.login('00000000-0000-0000-0000-000000002772');
select public.book_window('00000000-0000-0000-0000-0000000277a1',:'first_id',null);
select tests.fails_with(format('select public.book_window(%L,%L,%L)','00000000-0000-0000-0000-0000000277a1',:'late_id',:'first_id'),'55000','transfer outside package');
reset role;
select tests.ok((select scheduled_at=now()+interval '2 days' and assigned_package_id=:'package_id'
  from public.workout_sessions where id='00000000-0000-0000-0000-0000000277a1'),'retry keeps time and package');
select tests.ok((select count(*)=1 from public.notifications where kind='workout_reminder'
  and workout_session_id='00000000-0000-0000-0000-0000000277a1' and reminder_for=now()+interval '2 days'),'confirmed reminder kept');
update private.booking_settings set enabled=false;
select tests.login('00000000-0000-0000-0000-000000002772');
select tests.fails_with(format('select public.book_window(%L,null,%L)','00000000-0000-0000-0000-0000000277a1',:'first_id'),'42501','disabled after booking');
reset role;
select tests.ok((select session_id is not null from public.booking_slots where id=:'first_id'),'rollback keeps confirmed time');
insert into private.platform_admins(user_id) values ('00000000-0000-0000-0000-000000002771');
select tests.login('00000000-0000-0000-0000-000000002771');
select public.change_booking_rollout('apply',(public.booking_rollout_state()->>'revision')::bigint,gen_random_uuid(),'all');
reset role;
delete from private.platform_admins where user_id='00000000-0000-0000-0000-000000002771';
select tests.ok((select sessions_used=0 from public.client_packages where id=:'package_id'),'no charge');
update public.booking_slots set cutoff=now() where id=:'first_id';
select tests.login('00000000-0000-0000-0000-000000002772');
select tests.fails_with(format('select public.book_window(%L,null,%L)','00000000-0000-0000-0000-0000000277a1',:'first_id'),'55000','deadline');
reset role;
select tests.login('00000000-0000-0000-0000-000000002774');
select tests.fails_with(format('select public.remove_window(%L)',:'late_id'),'42501','other trainer');
reset role;
select tests.login('00000000-0000-0000-0000-000000002771');
select public.reschedule_assigned_session('00000000-0000-0000-0000-0000000277a1',current_date+3);
select tests.fails_with($$select public.publish_window(current_date+3+time '12:00',current_date+3+time '13:00','UTC',0)$$,'23P01','manual duration missing');
select public.set_booking_length('00000000-0000-0000-0000-0000000277a1',30);
reset role;
select tests.ok((select session_id is null from public.booking_slots where id=:'first_id'),'trainer move releases');
update public.workout_sessions set status='in_progress' where id='00000000-0000-0000-0000-0000000277a1';
select tests.login('00000000-0000-0000-0000-000000002772');
select tests.fails_with($$select public.booking_windows('00000000-0000-0000-0000-0000000277a1')$$,'55000','started');
reset role;
update public.workout_sessions set status='completed',completed_at=now()
  where id='00000000-0000-0000-0000-0000000277a1';
update public.workout_sessions set status='completed'
  where id='00000000-0000-0000-0000-0000000277a1';
select tests.ok((select sessions_used=1 from public.client_packages where id=:'package_id'),'only one charge on completion');
rollback;
