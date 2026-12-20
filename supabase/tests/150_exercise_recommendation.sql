-- DBA-M05/M06 правка 3(в) (owner-approved 2026-12-18): a per-exercise
-- «Рекомендация» from the trainer (migration 20261218100000).
-- Own fixtures: 1771 = trainer (active link to 1772); 1772 = client; 1773 = another client.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000001771', 'rec-trainer@test.local', '{"account_role":"trainer","full_name":"Тренер Рекомендаций"}'),
  ('00000000-0000-0000-0000-000000001772', 'rec-client@test.local',  '{"account_role":"client","full_name":"Клиент Рекомендаций"}'),
  ('00000000-0000-0000-0000-000000001773', 'rec-other@test.local',   '{"account_role":"client","full_name":"Другой Клиент"}');
-- Fixture trainers are verified (round 3 stage 1, migration 20261220090000; tested in 220).
update public.profiles set trainer_verified_at = now() where account_role = 'trainer' and trainer_verified_at is null;
select tests.login('00000000-0000-0000-0000-000000001771');
insert into public.trainer_clients (trainer_id, client_id, requested_by) values
  ('00000000-0000-0000-0000-000000001771', '00000000-0000-0000-0000-000000001772', '00000000-0000-0000-0000-000000001771');
reset role;
select tests.login('00000000-0000-0000-0000-000000001772');
select public.respond_trainer_client(id, true) from public.trainer_clients where client_id = auth.uid();
reset role;

-- ------------------------------------------------ template -> assigned snapshot
select tests.login('00000000-0000-0000-0000-000000001771');
insert into public.exercises (id, name) values
  ('00000000-0000-0000-0000-00000001771a', 'Жим лёжа'),
  ('00000000-0000-0000-0000-00000001771b', 'Разводка гантелей');
insert into public.workout_templates (id, title) values ('00000000-0000-0000-0000-0000000177a1', 'Грудь');
insert into public.workout_template_exercises (template_id, exercise_id, position, target_sets, target_reps, target_weight_kg, notes, recommendation) values
  ('00000000-0000-0000-0000-0000000177a1', '00000000-0000-0000-0000-00000001771a', 1, 4, 8, 60, 'отдых 2 мин', 'Лопатки сведены, гриф опускай до груди медленно'),
  ('00000000-0000-0000-0000-0000000177a1', '00000000-0000-0000-0000-00000001771b', 2, 3, 12, 14, null, null);
select public.create_session_from_template('00000000-0000-0000-0000-0000000177a1',
  '00000000-0000-0000-0000-000000001772', current_date + 1) as sid \gset
select tests.ok((select recommendation from public.session_exercises where session_id = :'sid' and position = 1)
  = 'Лопатки сведены, гриф опускай до груди медленно', 'assignment copies the recommendation into the snapshot');
select tests.ok((select notes from public.session_exercises where session_id = :'sid' and position = 1) = 'отдых 2 мин',
  'the rest / note stays a separate field');
select tests.ok((select recommendation from public.session_exercises where session_id = :'sid' and position = 2) is null,
  'no recommendation -> null');
select tests.fails_with($$insert into public.workout_template_exercises (template_id, exercise_id, position, recommendation)
  values ('00000000-0000-0000-0000-0000000177a1', '00000000-0000-0000-0000-00000001771b', 3, repeat('x', 1001))$$,
  '23514', 'a recommendation over 1000 characters is refused');

-- ------------------------------------------------ editing the assigned workout keeps / changes it
select public.update_assigned_session(:'sid', 'Грудь', current_date + 1, '[
  {"exercise_id":"00000000-0000-0000-0000-00000001771a","sets":4,"reps":8,"weight_kg":62.5,"notes":"отдых 2 мин","recommendation":"Последний подход — до отказа"},
  {"exercise_id":"00000000-0000-0000-0000-00000001771b","sets":3,"reps":12,"weight_kg":14,"recommendation":"  "}
]'::jsonb);
select tests.ok((select recommendation from public.session_exercises where session_id = :'sid' and position = 1)
  = 'Последний подход — до отказа', 'update_assigned_session saves the recommendation');
select tests.ok((select recommendation from public.session_exercises where session_id = :'sid' and position = 2) is null,
  'a blank recommendation is stored as none');
select tests.fails_with(format($$select public.update_assigned_session(%L, 'Грудь', null, %L)$$, :'sid',
  jsonb_build_array(jsonb_build_object('exercise_id', '00000000-0000-0000-0000-00000001771a', 'recommendation', repeat('я', 1001)))),
  '22023', 'update refuses a recommendation over 1000 characters');
reset role;

-- ------------------------------------------------ who sees it
select tests.login('00000000-0000-0000-0000-000000001772');
select tests.ok((select recommendation from public.session_exercises where session_id = :'sid' and position = 1)
  = 'Последний подход — до отказа', 'the client reads the recommendation of their workout');
reset role;
select tests.login('00000000-0000-0000-0000-000000001773');
select tests.ok(not exists (select 1 from public.session_exercises where session_id = :'sid'), 'another client sees nothing');
reset role;

\echo 'All per-exercise recommendation assertions passed'
