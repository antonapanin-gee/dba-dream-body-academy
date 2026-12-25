-- Called within a rolled-back transaction. One trainer, three clients and an unrelated club.
insert into auth.users(id,email,raw_user_meta_data)
select ('00000000-0000-0000-0000-00000000278'||i)::uuid,
 'dba-e2e-test+wait'||i||'@example.com',
 jsonb_build_object('account_role',case i when 1 then 'trainer' when 5 then 'club' else 'client' end,'full_name','Тест '||i)
from generate_series(1,5) i;
update public.profiles set trainer_verified_at=now() where id='00000000-0000-0000-0000-000000002781';
insert into public.trainer_clients(trainer_id,client_id,requested_by,status,started_at)
select '00000000-0000-0000-0000-000000002781',('00000000-0000-0000-0000-00000000278'||i)::uuid,
 '00000000-0000-0000-0000-000000002781','active',now() from generate_series(2,4) i;
insert into private.platform_admins(user_id) values ('00000000-0000-0000-0000-000000002781');
select tests.login('00000000-0000-0000-0000-000000002781');
select public.change_booking_rollout('apply',(public.booking_rollout_state()->>'revision')::bigint,gen_random_uuid(),'all');
reset role;
delete from private.platform_admins where user_id='00000000-0000-0000-0000-000000002781';
select tests.login('00000000-0000-0000-0000-000000002781');
insert into public.workout_sessions(id,trainer_id,client_id,title,scheduled_on)
select ('00000000-0000-0000-0000-0000000278a'||i)::uuid,auth.uid(),
 ('00000000-0000-0000-0000-00000000278'||i)::uuid,'Тренировка',current_date+1 from generate_series(2,4) i;
select public.publish_window(now()+interval '2 days',now()+interval '2 days 1 hour','UTC',60) as slot \gset
select public.publish_window(now()+interval '3 days',now()+interval '3 days 1 hour','UTC',60) as later \gset
reset role;
\set a 00000000-0000-0000-0000-0000000278a2
\set b 00000000-0000-0000-0000-0000000278a3
\set c 00000000-0000-0000-0000-0000000278a4
select tests.login('00000000-0000-0000-0000-000000002782');
select public.book_window(:'a',:'slot',null);
reset role;
