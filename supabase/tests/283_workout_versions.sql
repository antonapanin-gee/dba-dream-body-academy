\set ON_ERROR_STOP 1
begin;
set client_min_messages=warning;
select tests.ok((select count(*)=1 and bool_and(enabled) from private.workout_version_settings),'capture enabled for new assignments');
-- Exercise the closed path inside this rolled-back fixture.
update private.workout_version_settings set enabled=false where singleton;
\set trainer 00000000-0000-0000-0000-000000002821
\set client 00000000-0000-0000-0000-000000002822
\set other 00000000-0000-0000-0000-000000002823
\set command 00000000-0000-0000-0000-00000000282a
insert into auth.users(id,email,raw_user_meta_data)
select id, 'dba-e2e-test+ver'||n||'@example.com',
 jsonb_build_object('account_role',case when n=2 then 'client' else 'trainer' end,'full_name','Тест версии '||n)
from unnest(array[:'trainer'::uuid,:'client'::uuid,:'other'::uuid]) with ordinality a(id,n);
update public.profiles set trainer_verified_at=now() where id in (:'trainer',:'other');
insert into public.trainer_clients(trainer_id,client_id,requested_by,status,started_at)
select id,:'client',id,'active',now() from public.profiles where id in (:'trainer',:'other');
insert into public.exercises(id,owner_id,name,equipment) values
 ('00000000-0000-0000-0000-00000000282e',null,'Тяга версии','Штанга');
select tests.login(:'trainer');
select public.save_workout_template(null,'Сила','[{"exercise_id":"00000000-0000-0000-0000-00000000282e","target_sets":2,"target_reps":8,"target_weight_kg":42.55,"rest_seconds":75}]') as tpl \gset
select jsonb_build_array(jsonb_build_object('template',:'tpl','day',current_date+1,'percent',80),jsonb_build_object('template',:'tpl','day',current_date+8,'percent',100)) as days \gset
select tests.fails_with(format('select public.versioned_program(%L,%L)',:'client',:'days'),'42501','server off');
reset role;
update private.workout_version_settings set enabled=true;
select tests.login(:'trainer');
select public.versioned_program(:'client',:'days') as preview \gset
select tests.ok(not exists(select from public.workout_sessions where client_id=:'client'),'preview creates no workout');
select tests.ok(:'preview'::jsonb->'workouts'->:'tpl'->'exercises'->0->>'equipment'='Штанга','equipment preview');
select public.versioned_program(:'client',:'days',:'command',:'preview')->>'plan_id' as plan \gset
select tests.ok((select count(*)=2 from public.workout_sessions where plan_id=:'plan'),'two assigned');
select tests.ok((select count(*)=2 from public.session_sets s join public.session_exercises e on e.id=s.session_exercise_id
 join public.workout_sessions w on w.id=e.session_id where w.plan_id=:'plan' and s.target_weight_kg=34.04),'scaled once');
select jsonb_build_array(jsonb_build_object('template',:'tpl','day',current_date+10,'percent',100)) as later \gset
select public.versioned_program(:'client',:'later') as old_preview \gset
select public.save_workout_template(:'tpl','Новая сила','[{"exercise_id":"00000000-0000-0000-0000-00000000282e","target_sets":3,"target_weight_kg":99,"rest_seconds":90}]');
select tests.ok(public.versioned_program(:'client',:'days',:'command',:'preview')->>'plan_id'=:'plan','retry returns first plan after edit');
select tests.fails_with(format('select public.versioned_program(%L,%L,%L,%L)',:'client',:'later',:'command',:'old_preview'),'22023','changed retry');
select tests.fails_with(format('select public.versioned_program(%L,%L,%L,%L)',:'client',:'later',gen_random_uuid(),:'old_preview'),'40001','preview expired');
select tests.ok(not exists(select from public.workout_sessions where scheduled_on=current_date+10),'no partial writes');
select public.versioned_program(:'client',:'later',gen_random_uuid(),public.versioned_program(:'client',:'later'))->>'plan_id' as second \gset
select tests.fails_with('select * from private.workout_revisions','42501','private contents');
reset role;
select tests.ok((select count(*)=2 from private.workout_revisions where template_id=:'tpl'),'reuse A then create B');
select tests.ok((select count(*)=2 from private.session_revisions sr join private.workout_revisions r on r.id=sr.revision_id
 where r.template_id=:'tpl' and r.content->'exercises'->0->>'rest_seconds'='75'),'original rest retained');
select tests.ok((select count(*)=1 from public.workout_sessions where plan_id=:'second' and title='Новая сила'),'new title');
select tests.ok((select count(*)=2 from public.workout_sessions where plan_id=:'plan' and title='Сила'),'unchanged A');
select tests.login(:'other');
select tests.fails_with(format('select public.versioned_program(%L,%L)',:'client',:'days'),'42501','foreign template');
reset role;
select tests.login(:'client');
select tests.fails_with('update private.workout_version_settings set enabled=false','42501','client cannot change version capture');
select tests.fails_with('select * from private.session_revisions','42501','client cannot read originals');
select tests.fails_with(format('select public.versioned_program(%L,%L)',:'client',:'days'),'42501','client cannot assign');
reset role;
select tests.fails_with('update private.workout_revisions set content=content','55000','append-only versions');
select tests.ok((select days->0->>'offset_days'='0' and days->1->>'offset_days'='7'
  and days::text not like '%'||:'client'||'%' from private.program_revisions r join private.program_commands c
  on c.revision_id=r.id where c.plan_id=:'plan'),'relative days without recipient');
select tests.login(:'trainer');
select public.create_session_from_template(:'tpl',:'client',current_date+11) as single_id \gset
select public.save_package_template(null,'Пакет',1,null,null,array[:'tpl']::uuid[]) as pkg \gset
select public.assign_package(:'pkg',array[:'client']::uuid[],'Пакет',1,current_date,null,false,null,
  jsonb_build_array(jsonb_build_object('workout_template_id',:'tpl','scheduled_on',current_date+12)));
select tests.fails_with(format('select public.versioned_program(%L,%L)',:'client',:'days'),'23P01','dates taken');
select public.save_workout_template(:'tpl','Предел','[{"exercise_id":"00000000-0000-0000-0000-00000000282e","target_sets":1,"target_weight_kg":900}]');
select tests.fails_with(format('select public.versioned_program(%L,%L)',:'client',
 jsonb_build_array(jsonb_build_object('template',:'tpl','day',current_date+20,'percent',150))),'22003','weight above allowed limit in preview');
update public.workout_templates set is_archived=true where id=:'tpl';
select tests.fails_with(format('select public.versioned_program(%L,%L)',:'client',:'later'),'42501','archive blocks new use');
select tests.ok(public.versioned_program(:'client',:'days',:'command',:'preview')->>'plan_id'=:'plan','replay survives archive');
reset role;
select tests.ok((select count(*)=3 from private.session_revisions s join private.workout_revisions r
 on s.revision_id=r.id where template_id=:'tpl' and revision=2),'one B for program, direct and package');
select tests.ok((select count(*)=1 from public.workout_sessions w join private.session_revisions s on s.session_id=w.id
 where w.client_id=:'client' and assigned_package_id is not null),'package reference retained');
update private.workout_version_settings set enabled=false;
select tests.login(:'client');
select tests.ok((select count(*)=5 from public.workout_sessions where client_id=auth.uid()),'rollback keeps copies');
rollback;
