-- Раунд 5 (owner-approved 2026-12-21), DBA-M16, v1.26.0: назначение пакета клиенту (migration 20261222120000).
-- Own fixtures: 2751 = verified trainer (active links to 2752, 2753, 2756; pending link to 2754);
-- 2752, 2753, 2756 = clients; 2754 = client with a pending link; 2755 = another verified trainer (active link to 2752).
\set ON_ERROR_STOP 1
set client_min_messages = warning;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000002751', 'pa-trainer@test.local',  '{"account_role":"trainer","full_name":"Тренер Назначений"}'),
  ('00000000-0000-0000-0000-000000002752', 'pa-anna@test.local',     '{"account_role":"client","full_name":"Анна Пакет"}'),
  ('00000000-0000-0000-0000-000000002753', 'pa-boris@test.local',    '{"account_role":"client","full_name":"Борис Пакет"}'),
  ('00000000-0000-0000-0000-000000002754', 'pa-pending@test.local',  '{"account_role":"client","full_name":"Ждёт Ответа"}'),
  ('00000000-0000-0000-0000-000000002755', 'pa-trainer2@test.local', '{"account_role":"trainer","full_name":"Другой Тренер"}'),
  ('00000000-0000-0000-0000-000000002756', 'pa-dina@test.local',     '{"account_role":"client","full_name":"Дина Пакет"}');
update public.profiles set trainer_verified_at = now() where account_role = 'trainer' and trainer_verified_at is null;
insert into public.exercises (id, owner_id, name) values ('00000000-0000-0000-0000-00000002751e', null, 'Присед назначений');

select tests.login('00000000-0000-0000-0000-000000002751');
insert into public.trainer_clients (trainer_id, client_id, requested_by)
select '00000000-0000-0000-0000-000000002751', c, '00000000-0000-0000-0000-000000002751'
  from unnest(array['00000000-0000-0000-0000-000000002752', '00000000-0000-0000-0000-000000002753',
                    '00000000-0000-0000-0000-000000002754', '00000000-0000-0000-0000-000000002756']::uuid[]) c;
reset role;
select tests.login('00000000-0000-0000-0000-000000002755');
insert into public.trainer_clients (trainer_id, client_id, requested_by) values
  ('00000000-0000-0000-0000-000000002755', '00000000-0000-0000-0000-000000002752', '00000000-0000-0000-0000-000000002755');
reset role;
update public.trainer_clients set status = 'active', started_at = now()
 where trainer_id in ('00000000-0000-0000-0000-000000002751', '00000000-0000-0000-0000-000000002755')
   and client_id <> '00000000-0000-0000-0000-000000002754';

-- the trainer's workouts and a package template: two workouts, three sessions
select tests.login('00000000-0000-0000-0000-000000002751');
select public.save_workout_template(null, 'Ноги', '[{"exercise_id":"00000000-0000-0000-0000-00000002751e","target_sets":3,"target_reps":10}]'::jsonb) as w1 \gset
select public.save_workout_template(null, 'Спина', '[{"exercise_id":"00000000-0000-0000-0000-00000002751e","target_sets":2,"target_reps":12}]'::jsonb) as w2 \gset
select public.save_package_template(null, 'Старт', 3, 10, 'Без пропусков', array[:'w1', :'w2']::uuid[]) as pk \gset
select format('[{"workout_template_id":"%s","scheduled_on":"2030-01-07"},{"workout_template_id":"%s","scheduled_on":"2030-01-09"},{"workout_template_id":"%s","scheduled_on":"2030-01-11"}]',
              :'w1', :'w2', :'w1') as sched \gset

-- ------------------------------------------------ assign to two clients at once
select public.assign_package(:'pk', array['00000000-0000-0000-0000-000000002752', '00000000-0000-0000-0000-000000002753']::uuid[],
  'Старт', 3, '2030-01-07', '2030-01-17', true, 'Без пропусков', :'sched'::jsonb) as res \gset
select tests.ok((:'res'::jsonb ->> 'sessions')::int = 6 and jsonb_array_length(:'res'::jsonb -> 'packages') = 2, 'two copies, three workouts each');
select (select p ->> 'package_id' from jsonb_array_elements(:'res'::jsonb -> 'packages') p where p ->> 'client_id' = '00000000-0000-0000-0000-000000002752') as anna_pkg \gset
select tests.ok((select template_id = :'pk'::uuid and status = 'active' and sessions_total = 3 and paid_at is not null and ends_on = '2030-01-17' and note = 'Без пропусков'
                   from public.client_packages where id = :'anna_pkg'), 'the copy keeps the template, the fields and the payment');
select tests.ok((select string_agg(title || '@' || scheduled_on, ',' order by scheduled_on) from public.workout_sessions where assigned_package_id = :'anna_pkg')
  = 'Ноги@2030-01-07,Спина@2030-01-09,Ноги@2030-01-11', 'the workouts are planned by the schedule, cycling through the template');
select tests.ok((select count(*) from public.session_sets ss join public.session_exercises se on se.id = ss.session_exercise_id
                   join public.workout_sessions ws on ws.id = se.session_id where ws.assigned_package_id = :'anna_pkg') = 8,
  'each workout is a snapshot with its sets (3 + 2 + 3)');
select tests.ok((select bool_and(trainer_id = auth.uid() and status = 'planned' and package_id is null) from public.workout_sessions where assigned_package_id = :'anna_pkg'),
  'the workouts are the trainer''s planned workouts; nothing is debited yet');
reset role;
select tests.ok((select count(*) from public.notifications where kind = 'package_assigned'
                   and user_id in ('00000000-0000-0000-0000-000000002752', '00000000-0000-0000-0000-000000002753')) = 2
  and (select client_package_id from public.notifications where kind = 'package_assigned' and user_id = '00000000-0000-0000-0000-000000002752') = :'anna_pkg'::uuid,
  'one package_assigned notification per client');
select tests.ok((select count(*) from public.notifications where kind = 'assigned_workout'
                   and user_id = '00000000-0000-0000-0000-000000002752') = 0, 'no separate notification per workout');

-- ------------------------------------------------ refusals; all or nothing
select tests.login('00000000-0000-0000-0000-000000002751');
select tests.fails_with(format($$select public.assign_package(%L, array['00000000-0000-0000-0000-000000002756', '00000000-0000-0000-0000-000000002752']::uuid[],
  'Старт', 3, '2030-01-07', null, false, null, %L::jsonb)$$, :'pk', :'sched'), 'P0001', 'a client with an active package of this trainer is refused');
select tests.ok((select count(*) from public.client_packages where client_id = '00000000-0000-0000-0000-000000002756') = 0
  and (select count(*) from public.workout_sessions where client_id = '00000000-0000-0000-0000-000000002756') = 0, 'all or nothing: the other client got nothing');
select tests.fails_with(format($$select public.assign_package(%L, array['00000000-0000-0000-0000-000000002754']::uuid[], 'Старт', 3, '2030-01-07', null, false, null, %L::jsonb)$$,
  :'pk', :'sched'), '42501', 'a client without an active link is refused');
select tests.fails_with(format($$select public.assign_package(%L, array['00000000-0000-0000-0000-000000002756']::uuid[], 'Старт', 3, '2030-01-07', null, false, null,
  '[{"workout_template_id":"%s","scheduled_on":"2030-01-06"}]'::jsonb)$$, :'pk', :'w1'), '22023', 'a workout before the start is refused');
select tests.fails_with(format($$select public.assign_package(%L, array['00000000-0000-0000-0000-000000002756']::uuid[], 'Старт', 3, '2030-01-07', '2030-01-08', false, null, %L::jsonb)$$,
  :'pk', :'sched'), '22023', 'a workout after the end is refused');
select tests.fails_with(format($$select public.assign_package(%L, array['00000000-0000-0000-0000-000000002756']::uuid[], 'Старт', 2, '2030-01-07', null, false, null, %L::jsonb)$$,
  :'pk', :'sched'), '22023', 'more workouts than sessions are refused');
select tests.fails_with(format($$select public.assign_package(null, array['00000000-0000-0000-0000-000000002756']::uuid[], 'Разовый', 3, '2030-01-07', null, false, null, %L::jsonb)$$,
  :'sched'), '22023', 'a package without a template has no workout plan');
select tests.fails_with(format($$select public.assign_package(%L, array[]::uuid[], 'Старт', 3, '2030-01-07', null, false, null, '[]'::jsonb)$$, :'pk'), '22023', 'no clients is refused');
select tests.fails_with(format($$select public.assign_package(%L, array['00000000-0000-0000-0000-000000002756']::uuid[], '', 3, '2030-01-07', null, false, null, '[]'::jsonb)$$, :'pk'),
  '22023', 'the package fields are checked as for a new package');
select public.save_workout_template(null, 'Не в пакете', '[{"exercise_id":"00000000-0000-0000-0000-00000002751e"}]'::jsonb) as w3 \gset
select tests.fails_with(format($$select public.assign_package(%L, array['00000000-0000-0000-0000-000000002756']::uuid[], 'Старт', 3, '2030-01-07', null, false, null,
  '[{"workout_template_id":"%s","scheduled_on":"2030-01-07"}]'::jsonb)$$, :'pk', :'w3'), '22023', 'only the workouts of the template (owner''s В10)');
select public.set_package_template_active(:'pk', false);
select tests.fails_with(format($$select public.assign_package(%L, array['00000000-0000-0000-0000-000000002756']::uuid[], 'Старт', 3, '2030-01-07', null, false, null, '[]'::jsonb)$$, :'pk'),
  '22023', 'an inactive template cannot be assigned');
select public.set_package_template_active(:'pk', true);
-- a one-off package (no template) — the old «＋ Новый пакет» form through the same function
select public.assign_package(null, array['00000000-0000-0000-0000-000000002756']::uuid[], 'Разовый', 5, '2030-01-07', null, false, null, '[]'::jsonb) as res2 \gset
select tests.ok((:'res2'::jsonb ->> 'sessions')::int = 0
  and (select template_id is null and sessions_total = 5 from public.client_packages where client_id = '00000000-0000-0000-0000-000000002756' and status = 'active'),
  'a one-off package: no template, no workouts');
-- the app cannot set the assignment on a workout it writes itself
insert into public.workout_sessions (client_id, trainer_id, title, scheduled_on, assigned_package_id)
values ('00000000-0000-0000-0000-000000002752', auth.uid(), 'Своя', '2030-01-20', :'anna_pkg') returning id as own_s \gset
select tests.ok((select assigned_package_id from public.workout_sessions where id = :'own_s') is null, 'assigned_package_id from the app is ignored on insert');
update public.workout_sessions set assigned_package_id = null where assigned_package_id = :'anna_pkg';
select tests.ok((select count(*) from public.workout_sessions where assigned_package_id = :'anna_pkg') = 3, 'and on update');
select tests.fails($$update public.client_packages set template_id = null$$, 'the copy''s template is not written by the app');
reset role;

-- ------------------------------------------------ another trainer of the same client, the client, anon
select tests.login('00000000-0000-0000-0000-000000002755');
select tests.fails_with(format($$select public.assign_package(%L, array['00000000-0000-0000-0000-000000002752']::uuid[], 'Старт', 3, '2030-01-07', null, false, null, '[]'::jsonb)$$, :'pk'),
  '42501', 'another trainer cannot assign the trainer''s template');
select tests.fails_with(format($$select public.unassign_package(%L)$$, :'anna_pkg'), '42501', 'nor unassign the trainer''s package');
select tests.fails_with(format($$select * from public.list_package_template_clients(%L)$$, :'pk'), '42501', 'nor list its clients');
reset role;
select tests.login('00000000-0000-0000-0000-000000002752');
select tests.ok((select count(*) from public.workout_sessions where assigned_package_id = :'anna_pkg') = 3
  and (select template_id from public.client_packages where id = :'anna_pkg') = :'pk'::uuid, 'the client sees the package and its workouts');
select tests.ok((select count(*) from public.package_templates) = 0, 'but not the trainer''s template');
select tests.fails_with(format($$select public.unassign_package(%L)$$, :'anna_pkg'), '42501', 'the client cannot unassign');
reset role;
set role anon;
select tests.fails(format($$select public.assign_package(%L, array['00000000-0000-0000-0000-000000002752']::uuid[], 'x', 1, '2030-01-07', null, false, null, '[]'::jsonb)$$, :'pk'), 'anon cannot assign');
reset role;

-- ------------------------------------------------ the clients of a template, unassign
select tests.login('00000000-0000-0000-0000-000000002751');
select tests.ok((select string_agg(client_name || ':' || sessions_left || ':' || sessions_total || ':' || coalesce(ends_on::text, '-') || ':' || paid, ',' order by client_name)
                   from public.list_package_template_clients(:'pk')) = 'Анна Пакет:3:3:2030-01-17:true,Борис Пакет:3:3:2030-01-17:true',
  'list_package_template_clients: the active copies — client, left of total, end, paid');
reset role;
-- Anna did the first workout (the debit trigger counts it)
update public.workout_sessions set status = 'completed', completed_at = '2030-01-07 10:00+00'
 where assigned_package_id = :'anna_pkg' and scheduled_on = '2030-01-07';
select tests.login('00000000-0000-0000-0000-000000002751');
select tests.ok((select sessions_used from public.client_packages where id = :'anna_pkg') = 1, 'a completed workout of the assignment uses a session');
select public.unassign_package(:'anna_pkg') as un \gset
select tests.ok((:'un'::jsonb ->> 'cancelled')::int = 2 and (:'un'::jsonb ->> 'kept')::int = 1, 'unassign: 2 future workouts cancelled, the completed one kept');
select tests.ok((select status from public.client_packages where id = :'anna_pkg') = 'closed'
  and (select string_agg(status::text, ',' order by scheduled_on) from public.workout_sessions where assigned_package_id = :'anna_pkg') = 'completed,cancelled,cancelled'
  and (select package_id from public.workout_sessions where assigned_package_id = :'anna_pkg' and status = 'completed') = :'anna_pkg'::uuid,
  'the copy is closed, the completed workout keeps its debit');
select tests.ok((select string_agg(client_name, ',') from public.list_package_template_clients(:'pk')) = 'Борис Пакет', 'the closed copy leaves the clients list');
select tests.fails_with(format($$select public.unassign_package(%L)$$, :'anna_pkg'), '22023', 'a closed package cannot be unassigned twice');
-- after unassigning, the template can be given to Anna again
select tests.ok((public.assign_package(:'pk', array['00000000-0000-0000-0000-000000002752']::uuid[], 'Старт', 3, '2030-02-01', null, false, null, '[]'::jsonb) -> 'packages') is not null,
  'after unassigning, the client can get a package again');
reset role;

\echo 'All package assign assertions passed'
