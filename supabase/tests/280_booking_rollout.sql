begin;
\set ON_ERROR_STOP 1
\ir waitlist_fixture.sql
\set owner 00000000-0000-0000-0000-000000002781
select id as link from public.trainer_clients where client_id='00000000-0000-0000-0000-000000002782' \gset
insert into private.platform_admins(user_id) values (:'owner');
select tests.login(:'owner');
select public.change_booking_rollout('stop',0,gen_random_uuid());
reset role;
update private.booking_settings set enabled=true;
select tests.login('00000000-0000-0000-0000-000000002783');
select tests.fails_with(format('select public.booking_windows(%L)',:'b'),'42501','old switch insufficient');
select tests.fails_with('select public.booking_rollout_state()','42501','admin only');
select tests.fails_with($$select public.change_booking_rollout('stop',0,gen_random_uuid())$$,'42501','no client stop');
select tests.fails_with('delete from private.rollout_revisions','42501','private audit');
reset role;
select tests.login(:'owner');
select gen_random_uuid() as cmd \gset
select public.change_booking_rollout('apply',2,:'cmd','test',array[:'link'::uuid]);
select tests.ok(public.change_booking_rollout('apply',2,:'cmd','test',array[:'link'::uuid])=3,'idempotent');
select public.change_booking_rollout('stable',3,gen_random_uuid());
select public.change_booking_rollout('apply',4,gen_random_uuid(),'pilot',array[:'link'::uuid]);
reset role;
select tests.login('00000000-0000-0000-0000-000000002783');
select tests.fails_with(format('select public.booking_windows(%L)',:'b'),'42501','outside pilot');
select tests.fails_with(format('select public.book_window(%L,%L,null)',:'b',:'later'),'42501','cannot write');
select tests.ok(not public.my_booking_access(:'b'),'hidden outside pilot');
reset role;
select tests.login('00000000-0000-0000-0000-000000002782');
select tests.ok(public.my_booking_access(:'a'),'included pair');
reset role;
-- The same client has a second, active trainer outside the pilot.
\set other 00000000-0000-0000-0000-000000002786
insert into auth.users(id,email,raw_user_meta_data) values(:'other','dba-e2e-test+rollout@example.com',
  '{"account_role":"trainer","full_name":"Другой тренер"}');
update public.profiles set trainer_verified_at=now() where id=:'other';
insert into public.trainer_clients(trainer_id,client_id,requested_by,status,started_at)
  values(:'other','00000000-0000-0000-0000-000000002782',:'other','active',now());
select tests.login(:'other');
select tests.fails_with('select public.booking_windows(null)','42501','other trainer excluded');
insert into public.workout_sessions(trainer_id,client_id,title,scheduled_on)
  values(auth.uid(),'00000000-0000-0000-0000-000000002782','Второе занятие',current_date+2)
  returning id as other_session \gset
reset role;
select tests.login('00000000-0000-0000-0000-000000002782');
select tests.fails_with(format('select public.booking_windows(%L)',:'other_session'),'42501','second trainer not in pilot');
reset role;
select tests.login(:'owner');
select public.change_booking_rollout('apply',5,gen_random_uuid(),'all');
select public.change_booking_rollout('exclude',6,gen_random_uuid(),'off',array[:'link'::uuid]);
select public.change_booking_rollout('restore',7,gen_random_uuid());
select tests.ok(public.booking_rollout_state()->>'mode'='off','excluded pair not restored');
select public.change_booking_rollout('reinstate',8,gen_random_uuid(),'off',array[:'link'::uuid]);
select public.change_booking_rollout('restore',9,gen_random_uuid());
select tests.ok(public.booking_rollout_state()->>'mode'='test','restored stable');
select public.change_booking_rollout('stop',0,gen_random_uuid());
select tests.fails_with($$select public.change_booking_rollout('apply',10,gen_random_uuid(),'all')$$,'40001','stale tab');
reset role;
select tests.ok((select session_id=:'a' from public.booking_slots where id=:'slot'),'confirmed slot retained');
select tests.ok((select not enabled and not waitlist_enabled from private.booking_settings),'both stopped');
rollback;
