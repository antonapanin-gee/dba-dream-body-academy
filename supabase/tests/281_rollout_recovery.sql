begin;
\set ON_ERROR_STOP 1
\ir waitlist_fixture.sql
\set owner 00000000-0000-0000-0000-000000002781
\set client 00000000-0000-0000-0000-000000002783
select id as link from public.trainer_clients where client_id=:'client' \gset
insert into private.platform_admins(user_id) values (:'owner');
update private.booking_settings set waitlist_enabled=true;
select tests.login(:'client');
select public.set_waitlist(:'b',:'slot',true);
reset role;
select tests.login('00000000-0000-0000-0000-000000002784');
select public.set_waitlist(:'c',:'slot',true);
reset role;
select tests.login('00000000-0000-0000-0000-000000002782');
select public.book_window(:'a',null,:'slot');
reset role;
set constraints all immediate;
select tests.ok((select count(*)=2 from private.booking_offers),'both offers active');
select tests.login(:'owner');
select public.change_booking_rollout('stable',1,gen_random_uuid());
select public.change_booking_rollout('exclude',2,gen_random_uuid(),'off',array[:'link'::uuid]);
reset role;
select tests.ok((select count(*)=1 and bool_and(session_id=:'c') from private.booking_offers),'only excluded offer removed');
select tests.login(:'client');
select tests.fails_with(format('select public.waitlist_windows(%L)',:'b'),'42501','excluded from waitlist');
reset role;
select tests.login(:'owner');
select public.change_booking_rollout('reinstate',3,gen_random_uuid(),'off',array[:'link'::uuid]);
reset role;
select tests.ok((select count(*)=1 from private.booking_offers),'no replay of old offer');
select tests.login(:'client');
select public.end_trainer_client(:'link');
reset role;
insert into public.trainer_clients(trainer_id,client_id,requested_by,status,started_at)
values(:'owner',:'client',:'owner','active',now());
select tests.login(:'owner');
select public.change_booking_rollout('restore',4,gen_random_uuid());
reset role;
select tests.login(:'client');
select tests.ok(not public.my_booking_access(:'b'),'reconnection requires fresh grant even in all mode');
reset role;
-- A failed journal entry must not leave a partially applied mode.
create function pg_temp.reject_entry() returns trigger language plpgsql as $$
begin raise exception 'journal unavailable'; end $$;
create trigger reject_entry before insert on private.rollout_revisions for each row execute function pg_temp.reject_entry();
select tests.login(:'owner');
select tests.fails_with($$select public.change_booking_rollout('stop',5,gen_random_uuid())$$,'P0001','journal failure');
reset role;
select tests.ok((select enabled and revision=5 from private.booking_settings),'failure leaves last committed version');
set local role anon;
select tests.fails_with('select public.booking_rollout_state()','42501','guest');
reset role;
rollback;
