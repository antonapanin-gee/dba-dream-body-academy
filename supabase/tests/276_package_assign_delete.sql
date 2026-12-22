-- Раунд 5, DBA-M16, v1.26.1: an account with an assigned package can be deleted (migration 20261222130000).
-- The v1.26.0 guard put back template_id / assigned_package_id when the FK action «on delete set null» cleared
-- them, so deleting a trainer (his templates and copies cascade) or a copy failed on the foreign key.
-- Own fixtures: 2761 = verified trainer, 2762 / 2763 = his active clients, 2764 = a second verified trainer.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000002761', 'pd-trainer@test.local', '{"account_role":"trainer","full_name":"Тренер Удаления"}'),
  ('00000000-0000-0000-0000-000000002762', 'pd-anna@test.local',    '{"account_role":"client","full_name":"Анна Удаление"}'),
  ('00000000-0000-0000-0000-000000002763', 'pd-boris@test.local',   '{"account_role":"client","full_name":"Борис Удаление"}'),
  ('00000000-0000-0000-0000-000000002764', 'pd-trainer2@test.local', '{"account_role":"trainer","full_name":"Тренер Два"}');
update public.profiles set trainer_verified_at = now() where account_role = 'trainer' and trainer_verified_at is null;
insert into public.exercises (id, owner_id, name) values ('00000000-0000-0000-0000-00000002761e', null, 'Присед удаления');

select tests.login('00000000-0000-0000-0000-000000002761');
insert into public.trainer_clients (trainer_id, client_id, requested_by)
select '00000000-0000-0000-0000-000000002761', c, '00000000-0000-0000-0000-000000002761'
  from unnest(array['00000000-0000-0000-0000-000000002762', '00000000-0000-0000-0000-000000002763']::uuid[]) c;
reset role;
select tests.login('00000000-0000-0000-0000-000000002764');
insert into public.trainer_clients (trainer_id, client_id, requested_by) values
  ('00000000-0000-0000-0000-000000002764', '00000000-0000-0000-0000-000000002763', '00000000-0000-0000-0000-000000002764');
reset role;
update public.trainer_clients set status = 'active', started_at = now()
 where trainer_id in ('00000000-0000-0000-0000-000000002761', '00000000-0000-0000-0000-000000002764');

select tests.login('00000000-0000-0000-0000-000000002761');
select public.save_workout_template(null, 'Ноги', '[{"exercise_id":"00000000-0000-0000-0000-00000002761e","target_sets":3,"target_reps":10}]'::jsonb) as w1 \gset
select public.save_package_template(null, 'Старт', 2, null, null, array[:'w1']::uuid[]) as pk \gset
select format('[{"workout_template_id":"%s","scheduled_on":"2030-02-04"},{"workout_template_id":"%s","scheduled_on":"2030-02-06"}]', :'w1', :'w1') as sched \gset
select public.assign_package(:'pk', array['00000000-0000-0000-0000-000000002762', '00000000-0000-0000-0000-000000002763']::uuid[],
  'Старт', 2, '2030-02-04', null, false, null, :'sched'::jsonb) as res \gset
reset role;
select (select p ->> 'package_id' from jsonb_array_elements(:'res'::jsonb -> 'packages') p where p ->> 'client_id' = '00000000-0000-0000-0000-000000002762') as anna_pkg \gset

-- the guard still holds for a live link: a plain update cannot clear or move it
update public.workout_sessions set assigned_package_id = null where assigned_package_id = :'anna_pkg';
select tests.ok((select count(*) from public.workout_sessions where assigned_package_id = :'anna_pkg') = 2, 'a plain update cannot clear a live assigned_package_id');
update public.client_packages set template_id = null where id = :'anna_pkg';
select tests.ok((select template_id = :'pk'::uuid from public.client_packages where id = :'anna_pkg'), 'a plain update cannot clear a live template_id');

-- deleting a copy: its workouts stay, unlinked
delete from public.client_packages where id = :'anna_pkg';
select tests.ok((select count(*) from public.workout_sessions where client_id = '00000000-0000-0000-0000-000000002762' and assigned_package_id is null) = 2,
  'deleting a copy keeps its workouts, unlinked (on delete set null)');

-- deleting the trainer account: templates, copies and workouts of the trainer go, nothing blocks it
delete from auth.users where id = '00000000-0000-0000-0000-000000002761';
select tests.ok((select count(*) from public.package_templates where trainer_id = '00000000-0000-0000-0000-000000002761') = 0
  and (select count(*) from public.client_packages where trainer_id = '00000000-0000-0000-0000-000000002761') = 0,
  'the trainer with assigned packages can be deleted');

-- deleting a client account with an assigned copy
select tests.login('00000000-0000-0000-0000-000000002764');
select public.save_workout_template(null, 'Спина', '[{"exercise_id":"00000000-0000-0000-0000-00000002761e","target_sets":2,"target_reps":12}]'::jsonb) as w2 \gset
select public.save_package_template(null, 'Второй', 1, null, null, array[:'w2']::uuid[]) as pk2 \gset
select public.assign_package(:'pk2', array['00000000-0000-0000-0000-000000002763']::uuid[], 'Второй', 1, '2030-02-04', null, false, null,
  format('[{"workout_template_id":"%s","scheduled_on":"2030-02-04"}]', :'w2')::jsonb) as res2 \gset
reset role;
delete from auth.users where id = '00000000-0000-0000-0000-000000002763';
select tests.ok((select count(*) from public.client_packages where client_id = '00000000-0000-0000-0000-000000002763') = 0, 'the client with an assigned copy can be deleted');
