-- Раунд 5 (owner-approved 2026-12-21), DBA-M16, v1.25.0: «Мои пакеты» и «Мои тренировки» в базе
-- (migration 20261222090000). Own fixtures: 2741 = trainer; 2742 = another trainer; 2743 = client.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000002741', 'pt-trainer@test.local',  '{"account_role":"trainer","full_name":"Тренер Пакетов"}'),
  ('00000000-0000-0000-0000-000000002742', 'pt-trainer2@test.local', '{"account_role":"trainer","full_name":"Другой Тренер"}'),
  ('00000000-0000-0000-0000-000000002743', 'pt-client@test.local',   '{"account_role":"client","full_name":"Клиент Пакетов"}');
update public.profiles set trainer_verified_at = now() where account_role = 'trainer' and trainer_verified_at is null;
-- a global catalogue exercise and a private one of the other trainer
insert into public.exercises (id, owner_id, name) values
  ('00000000-0000-0000-0000-00000002741e', null, 'Присед пакетов'),
  ('00000000-0000-0000-0000-00000002742e', '00000000-0000-0000-0000-000000002742', 'Чужое упражнение');

-- ------------------------------------------------ «Мои тренировки»: save_workout_template
select tests.login('00000000-0000-0000-0000-000000002741');
select public.save_workout_template(null, 'Ноги А', '[{"exercise_id":"00000000-0000-0000-0000-00000002741e","target_sets":4,"target_reps":8,"target_weight_kg":60,"notes":"90 сек","recommendation":"Спина ровная"}]'::jsonb) as w1 \gset
select public.save_workout_template(null, 'Ноги Б', '[{"exercise_id":"00000000-0000-0000-0000-00000002741e","target_sets":3,"target_reps":12}]'::jsonb) as w2 \gset
select tests.ok((select count(*) from public.workout_templates where owner_id = auth.uid()) = 2, 'the trainer saves two workouts');
select tests.ok((select target_sets || '/' || target_reps || '/' || target_weight_kg || '/' || notes || '/' || recommendation
                   from public.workout_template_exercises where template_id = :'w1') = '4/8/60.00/90 сек/Спина ровная', 'the exercise row keeps the plan');
select tests.ok(public.save_workout_template(:'w1', 'Ноги А+', '[{"exercise_id":"00000000-0000-0000-0000-00000002741e","target_sets":5},{"exercise_id":"00000000-0000-0000-0000-00000002741e","target_sets":2,"target_reps":20}]'::jsonb) = :'w1'::uuid,
  'editing keeps the id');
select tests.ok((select title from public.workout_templates where id = :'w1') = 'Ноги А+'
  and (select array_agg(target_sets order by position) from public.workout_template_exercises where template_id = :'w1') = array[5, 2]::smallint[],
  'editing replaces the title and the exercises, in order');
select tests.fails_with($$select public.save_workout_template(null, 'Пусто', '[]'::jsonb)$$, '22023', 'a workout without exercises is refused');
select tests.fails_with($$select public.save_workout_template(null, '  ', '[{"exercise_id":"00000000-0000-0000-0000-00000002741e"}]'::jsonb)$$, '22023', 'an empty title is refused');
select tests.fails_with($$select public.save_workout_template(null, 'Чужое', '[{"exercise_id":"00000000-0000-0000-0000-00000002742e"}]'::jsonb)$$, '42501',
  'another trainer''s private exercise cannot be used');
select tests.fails_with($$select public.save_workout_template(null, 'Сеты', '[{"exercise_id":"00000000-0000-0000-0000-00000002741e","target_sets":99}]'::jsonb)$$, '23514',
  'the table checks still apply (sets 1..50)');
reset role;
select tests.login('00000000-0000-0000-0000-000000002742');
select public.save_workout_template(null, 'Спина чужая', '[{"exercise_id":"00000000-0000-0000-0000-00000002742e"}]'::jsonb) as w3 \gset
select tests.fails_with(format($$select public.save_workout_template(%L, 'Взлом', '[{"exercise_id":"00000000-0000-0000-0000-00000002741e"}]'::jsonb)$$, :'w1'), '42501',
  'another trainer cannot change the workout');
reset role;
select tests.login('00000000-0000-0000-0000-000000002743');
select tests.fails_with($$select public.save_workout_template(null, 'Клиент', '[{"exercise_id":"00000000-0000-0000-0000-00000002741e"}]'::jsonb)$$, '42501', 'a client cannot save a workout');
reset role;

-- ------------------------------------------------ «Мои пакеты»: save_package_template
select tests.login('00000000-0000-0000-0000-000000002741');
select public.save_package_template(null, 'Две недели ноги', null, 14, 'Без пропусков', array[:'w1', :'w1', :'w2']::uuid[]) as p1 \gset
select tests.ok((select title || '|' || sessions_total || '|' || valid_days || '|' || note || '|' || is_active from public.package_templates where id = :'p1')
  = 'Две недели ноги|3|14|Без пропусков|true', 'a package: the number of sessions defaults to the number of workouts, active');
select tests.ok((select array_agg(workout_template_id order by position) from public.package_template_workouts where template_id = :'p1')
  = array[:'w1', :'w1', :'w2']::uuid[], 'the workouts in order, one workout may repeat');
select tests.ok(public.save_package_template(:'p1', 'Две недели ноги', 8, null, null, array[:'w2', :'w1']::uuid[]) = :'p1'::uuid, 'editing keeps the id');
select tests.ok((select sessions_total from public.package_templates where id = :'p1') = 8
  and (select valid_days from public.package_templates where id = :'p1') is null
  and (select array_agg(workout_template_id order by position) from public.package_template_workouts where template_id = :'p1') = array[:'w2', :'w1']::uuid[],
  'editing replaces the fields and the workouts');
select tests.fails_with(format($$select public.save_package_template(null, 'Чужая тренировка', null, null, null, array[%L]::uuid[])$$, :'w3'), '42501',
  'another trainer''s workout cannot be put into a package');
select tests.fails_with(format($$select public.save_package_template(null, 'Пусто', null, null, null, array[]::uuid[])$$), '22023', 'a package without workouts is refused');
select tests.fails_with(format($$select public.save_package_template(null, '', null, null, null, array[%L]::uuid[])$$, :'w1'), '22023', 'an empty title is refused');
select tests.fails_with(format($$select public.save_package_template(null, 'Много', 501, null, null, array[%L]::uuid[])$$, :'w1'), '22023', 'more than 500 sessions are refused');
select tests.fails_with(format($$select public.save_package_template(null, 'Срок', null, 0, null, array[%L]::uuid[])$$, :'w1'), '22023', 'a term below one day is refused');
select tests.ok(not public.set_package_template_active(:'p1', false), 'the trainer switches it off');
select tests.ok(not (select is_active from public.package_templates where id = :'p1'), 'it is off');
select tests.ok(public.set_package_template_active(:'p1', true), 'and on again');
select public.duplicate_package_template(:'p1') as p2 \gset
select public.duplicate_package_template(:'p1') as p3 \gset
select tests.ok((select title from public.package_templates where id = :'p2') = 'Две недели ноги (копия)'
  and (select title from public.package_templates where id = :'p3') = 'Две недели ноги (копия 2)'
  and (select array_agg(workout_template_id order by position) from public.package_template_workouts where template_id = :'p2') = array[:'w2', :'w1']::uuid[]
  and (select sessions_total from public.package_templates where id = :'p2') = 8,
  'duplicate: «(копия)», «(копия 2)», the same workouts and sessions');

-- the constructor's draft and an archived workout are not «Мои тренировки»
select public.save_workout_template(null, 'В архив', '[{"exercise_id":"00000000-0000-0000-0000-00000002741e"}]'::jsonb) as w4 \gset
update public.workout_templates set is_archived = true where id = :'w4';
insert into public.workout_templates (title, is_draft) values ('Черновик', true) returning id as w5 \gset
select tests.fails_with(format($$select public.save_package_template(null, 'Архив', null, null, null, array[%L]::uuid[])$$, :'w4'), '42501', 'an archived workout cannot go into a package');
select tests.fails_with(format($$select public.save_package_template(null, 'Черновик', null, null, null, array[%L]::uuid[])$$, :'w5'), '42501', 'nor the constructor''s draft');
select tests.fails_with(format($$select public.save_workout_template(%L, 'Взлом', '[{"exercise_id":"00000000-0000-0000-0000-00000002741e"}]'::jsonb)$$, :'w5'), '42501',
  'the draft is not saved through save_workout_template');
reset role;

-- ------------------------------------------------ nobody else sees or changes them
select tests.login('00000000-0000-0000-0000-000000002742');
select tests.ok((select count(*) from public.package_templates) = 0 and (select count(*) from public.package_template_workouts) = 0,
  'another trainer sees no packages of the trainer');
select tests.fails_with(format($$select public.save_package_template(%L, 'Взлом', null, null, null, array[%L]::uuid[])$$, :'p1', :'w3'), '42501', 'another trainer cannot change it');
select tests.fails_with(format($$select public.set_package_template_active(%L, false)$$, :'p1'), '42501', 'nor switch it off');
select tests.fails_with(format($$select public.duplicate_package_template(%L)$$, :'p1'), '42501', 'nor duplicate it');
select tests.fails($$delete from public.package_templates$$, 'nor delete it (no direct writes at all)');
reset role;
select tests.login('00000000-0000-0000-0000-000000002743');
select tests.ok((select count(*) from public.package_templates) = 0, 'a client sees no package templates');
select tests.fails_with(format($$select public.save_package_template(null, 'Клиент', null, null, null, array[%L]::uuid[])$$, :'w1'), '42501', 'a client cannot make one');
reset role;
set role anon;
select tests.fails($$select count(*) from public.package_templates$$, 'anon cannot read package templates');
select tests.fails(format($$select public.duplicate_package_template(%L)$$, :'p1'), 'anon cannot call the functions');
reset role;

-- ------------------------------------------------ a deleted workout leaves the package
delete from public.workout_templates where id = :'w2';
select tests.ok((select array_agg(workout_template_id order by position) from public.package_template_workouts where template_id = :'p1') = array[:'w1']::uuid[],
  'deleting a workout takes it out of the packages');

\echo 'All package template assertions passed'
