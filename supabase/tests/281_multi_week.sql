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

reset role;
insert into public.exercises(id,owner_id,name) values ('00000000-0000-0000-0000-00000000281e',null,'Присед программы');
select tests.login('00000000-0000-0000-0000-000000002771');
select public.save_workout_template(null,'Ноги','[{"exercise_id":"00000000-0000-0000-0000-00000000281e","target_sets":2,"target_weight_kg":50}]'::jsonb) as tpl \gset
select jsonb_agg(jsonb_build_object('template',:'tpl','day',current_date+i*7,'percent',case when i=4 then 80 else 100 end)) as days from generate_series(1,4) i \gset
select public.assign_program('00000000-0000-0000-0000-000000002772',:'days') as plan \gset
select tests.ok(public.assign_program('00000000-0000-0000-0000-000000002772',:'days')=:'plan','same version on retry');
select tests.ok((select count(*)=4 from public.workout_sessions where plan_id=:'plan'),'four weeks');
select tests.ok((select count(*)=2 from public.workout_sessions w join public.session_exercises e on e.session_id=w.id join public.session_sets t on t.session_exercise_id=e.id where w.plan_id=:'plan' and t.target_weight_kg=40),'only deload week adjusted');
select tests.fails_with(format('select public.assign_program(%L,%L)','00000000-0000-0000-0000-000000002772',jsonb_build_array(jsonb_build_object('template',:'tpl','day',current_date+1,'percent',100),:'days'::jsonb->3)),'23P01','conflict on last day');
select tests.ok(not exists(select 1 from public.workout_sessions where scheduled_on=current_date+1),'no partial assignment');
reset role;
select tests.login('00000000-0000-0000-0000-000000002774');
select tests.fails_with(format('select public.assign_program(%L,%L)','00000000-0000-0000-0000-000000002772',:'days'),'42501','foreign template');
select tests.fails_with('select * from public.program_versions','42501','version storage inaccessible');
reset role;
select tests.login('00000000-0000-0000-0000-000000002772');
select tests.fails_with(format('select public.assign_program(%L,%L)',auth.uid(),:'days'),'42501','client cannot assign');
rollback;
