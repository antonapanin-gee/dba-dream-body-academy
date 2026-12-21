-- Раунд 4, этап 2, пункт 3 (owner-approved 2026-12-21), v1.22.0: «Видео-пример» — a link to how the
-- exercise is done (migration 20261221200000). Own fixtures: 2721 = trainer (active link to 2722);
-- 2722 = client; 2723 = another client; 2724 = another trainer.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000002721', 'vid-trainer@test.local', '{"account_role":"trainer","full_name":"Тренер Видео"}'),
  ('00000000-0000-0000-0000-000000002722', 'vid-client@test.local',  '{"account_role":"client","full_name":"Клиент Видео"}'),
  ('00000000-0000-0000-0000-000000002723', 'vid-other@test.local',   '{"account_role":"client","full_name":"Другой Клиент"}'),
  ('00000000-0000-0000-0000-000000002724', 'vid-trainer2@test.local', '{"account_role":"trainer","full_name":"Другой Тренер"}');
update public.profiles set trainer_verified_at = now() where account_role = 'trainer' and trainer_verified_at is null;
select tests.login('00000000-0000-0000-0000-000000002721');
insert into public.trainer_clients (trainer_id, client_id, requested_by) values
  ('00000000-0000-0000-0000-000000002721', '00000000-0000-0000-0000-000000002722', '00000000-0000-0000-0000-000000002721');
reset role;
select tests.login('00000000-0000-0000-0000-000000002722');
select public.respond_trainer_client(id, true) from public.trainer_clients where client_id = auth.uid();
reset role;

-- ------------------------------------------------ the trainer's own catalogue exercise
select tests.login('00000000-0000-0000-0000-000000002721');
insert into public.exercises (id, name, video_url) values
  ('00000000-0000-0000-0000-00000002721a', 'Тяга штанги в наклоне', 'https://youtu.be/abcDEF12345'),
  ('00000000-0000-0000-0000-00000002721b', 'Подъём на носки', null);
update public.exercises set video_url = 'https://vimeo.com/76979871' where id = '00000000-0000-0000-0000-00000002721b';
select tests.ok((select video_url from public.exercises where id = '00000000-0000-0000-0000-00000002721b') = 'https://vimeo.com/76979871',
  'the trainer sets a link on an own exercise');
select tests.fails_with($$update public.exercises set video_url = 'http://example.com/x' where id = '00000000-0000-0000-0000-00000002721b'$$,
  '23514', 'a link that is not https is refused');
select tests.fails_with(format($$update public.exercises set video_url = %L where id = '00000000-0000-0000-0000-00000002721b'$$,
  'https://example.com/' || repeat('x', 500)), '23514', 'a link over 500 characters is refused');
reset role;
select tests.login('00000000-0000-0000-0000-000000002724');
with d as (update public.exercises set video_url = 'https://youtu.be/zzzzzzzzzzz'
  where id = '00000000-0000-0000-0000-00000002721b' returning 1)
select tests.ok(count(*) = 0, 'another trainer cannot change it') from d;
reset role;

-- ------------------------------------------------ template -> assigned snapshot
select tests.login('00000000-0000-0000-0000-000000002721');
insert into public.workout_templates (id, title) values ('00000000-0000-0000-0000-0000000272a1', 'Спина');
insert into public.workout_template_exercises (template_id, exercise_id, position, target_sets, target_reps, video_url) values
  ('00000000-0000-0000-0000-0000000272a1', '00000000-0000-0000-0000-00000002721a', 1, 4, 8, 'https://rutube.ru/video/0123456789abcdef0123456789abcdef/'),
  ('00000000-0000-0000-0000-0000000272a1', '00000000-0000-0000-0000-00000002721b', 2, 3, 15, null);
select tests.fails_with($$insert into public.workout_template_exercises (template_id, exercise_id, position, video_url)
  values ('00000000-0000-0000-0000-0000000272a1', '00000000-0000-0000-0000-00000002721b', 3, 'javascript:alert(1)')$$,
  '23514', 'a template link must be https');
select public.create_session_from_template('00000000-0000-0000-0000-0000000272a1',
  '00000000-0000-0000-0000-000000002722', current_date + 1) as sid \gset
select tests.ok((select video_url from public.session_exercises where session_id = :'sid' and position = 1)
  = 'https://rutube.ru/video/0123456789abcdef0123456789abcdef/', 'assignment copies the template link into the snapshot');
select tests.ok((select video_url from public.session_exercises where session_id = :'sid' and position = 2) is null,
  'no link in the template -> null in the snapshot (the catalogue link is the fallback in the app)');

-- ------------------------------------------------ editing the assigned workout
select public.update_assigned_session(:'sid', 'Спина', current_date + 1, '[
  {"exercise_id":"00000000-0000-0000-0000-00000002721a","sets":4,"reps":8,"video_url":"https://www.youtube.com/watch?v=abcDEF12345"},
  {"exercise_id":"00000000-0000-0000-0000-00000002721b","sets":3,"reps":15,"video_url":"  "}
]'::jsonb);
select tests.ok((select video_url from public.session_exercises where session_id = :'sid' and position = 1)
  = 'https://www.youtube.com/watch?v=abcDEF12345', 'update_assigned_session saves the link');
select tests.ok((select video_url from public.session_exercises where session_id = :'sid' and position = 2) is null,
  'a blank link is stored as none');
select tests.fails_with(format($$select public.update_assigned_session(%L, 'Спина', null, %L)$$, :'sid',
  jsonb_build_array(jsonb_build_object('exercise_id', '00000000-0000-0000-0000-00000002721a', 'video_url', 'ftp://example.com/v.mp4'))),
  '22023', 'update refuses a link that is not https');
select tests.fails_with(format($$select public.update_assigned_session(%L, 'Спина', null, %L)$$, :'sid',
  jsonb_build_array(jsonb_build_object('exercise_id', '00000000-0000-0000-0000-00000002721a', 'video_url', 'https://example.com/' || repeat('x', 500)))),
  '22023', 'update refuses a link over 500 characters');
reset role;

-- ------------------------------------------------ who sees it
select tests.login('00000000-0000-0000-0000-000000002722');
select tests.ok((select video_url from public.session_exercises where session_id = :'sid' and position = 1)
  = 'https://www.youtube.com/watch?v=abcDEF12345', 'the client reads the link of their workout');
select tests.ok((select e.video_url from public.session_exercises se join public.exercises e on e.id = se.exercise_id
  where se.session_id = :'sid' and se.position = 2) = 'https://vimeo.com/76979871', 'the client reads the catalogue link of the trainer''s exercise (fallback)');
select tests.fails_with(format($$update public.session_exercises set video_url = 'https://youtu.be/zzzzzzzzzzz' where session_id = %L$$, :'sid'),
  '42501', 'the client cannot change the link of an assigned workout');
select tests.fails_with(format($$insert into public.session_exercises (session_id, name, position, video_url) values (%L, 'x', 9, 'https://youtu.be/zzzzzzzzzzz')$$, :'sid'),
  '42501', 'the client cannot add a linked exercise to an assigned workout');
-- The client's own workout takes a link too (only they see it).
select (public.create_my_session('Моя', current_date, '[{"exercise_id":"00000000-0000-0000-0000-00000002721a","sets":2,"video_url":"https://youtu.be/abcDEF12345"}]'::jsonb) ->> 'session_id') as own \gset
select tests.ok((select video_url from public.session_exercises where session_id = :'own') = 'https://youtu.be/abcDEF12345',
  'the client''s own workout keeps a link');
reset role;
select tests.login('00000000-0000-0000-0000-000000002723');
select tests.ok(not exists (select 1 from public.session_exercises where session_id = :'sid'), 'another client sees nothing');
reset role;

\echo 'All exercise demo video assertions passed'
