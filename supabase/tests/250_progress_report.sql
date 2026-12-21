-- Раунд 3, этап 3 — DBA-M18 «PDF-отчёт прогресса» (migration 20261221090000):
-- get_progress_report(client, from, to, photos, package) for the client himself or his ACTIVE
-- trainer; report_exports written only by log_report_export, read by the client and the author.
-- Own fixtures: 2501 = trainer (active link to 2502); 2502 = client; 2503 = another trainer;
-- 2504 = former trainer of 2502 (ended); 2505 = trainer with a pending link to 2502.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000002501', 'rep-trainer@test.local',  '{"account_role":"trainer","full_name":"Тренер Отчётов"}'),
  ('00000000-0000-0000-0000-000000002502', 'rep-client@test.local',   '{"account_role":"client","full_name":"Клиент Отчёта"}'),
  ('00000000-0000-0000-0000-000000002503', 'rep-stranger@test.local', '{"account_role":"trainer","full_name":"Чужой Тренер"}'),
  ('00000000-0000-0000-0000-000000002504', 'rep-former@test.local',   '{"account_role":"trainer","full_name":"Бывший Тренер"}'),
  ('00000000-0000-0000-0000-000000002505', 'rep-pending@test.local',  '{"account_role":"trainer","full_name":"Ожидающий Тренер"}');
update public.profiles set trainer_verified_at = now() where account_role = 'trainer' and trainer_verified_at is null;
insert into public.trainer_clients (trainer_id, client_id, requested_by, status, started_at) values
  ('00000000-0000-0000-0000-000000002501', '00000000-0000-0000-0000-000000002502', '00000000-0000-0000-0000-000000002501', 'active', now() - interval '60 days'),
  ('00000000-0000-0000-0000-000000002504', '00000000-0000-0000-0000-000000002502', '00000000-0000-0000-0000-000000002504', 'ended', now() - interval '200 days');
insert into public.trainer_clients (trainer_id, client_id, requested_by, status) values
  ('00000000-0000-0000-0000-000000002505', '00000000-0000-0000-0000-000000002502', '00000000-0000-0000-0000-000000002505', 'pending');
insert into public.client_intakes (client_id, injuries, goal) values
  ('00000000-0000-0000-0000-000000002502', 'Секретное колено', 'Похудеть');

-- weight: one point before the period, two inside
insert into public.body_measurements (client_id, measured_at, weight_kg, source, created_by) values
  ('00000000-0000-0000-0000-000000002502', now() - interval '60 days', 90.0, 'manual', '00000000-0000-0000-0000-000000002502'),
  ('00000000-0000-0000-0000-000000002502', now() - interval '25 days', 84.0, 'manual', '00000000-0000-0000-0000-000000002502'),
  ('00000000-0000-0000-0000-000000002502', now() - interval '2 days',  81.5, 'manual', '00000000-0000-0000-0000-000000002502');

-- workouts inside the period: two completed (Присед twice), one skipped, one planned; one completed before it
insert into public.workout_sessions (id, client_id, trainer_id, title, scheduled_on, created_by) values
  ('00000000-0000-0000-0000-0000000025a1', '00000000-0000-0000-0000-000000002502', '00000000-0000-0000-0000-000000002501', 'Ноги 1', current_date - 20, '00000000-0000-0000-0000-000000002501'),
  ('00000000-0000-0000-0000-0000000025a2', '00000000-0000-0000-0000-000000002502', '00000000-0000-0000-0000-000000002501', 'Ноги 2', current_date - 6,  '00000000-0000-0000-0000-000000002501'),
  ('00000000-0000-0000-0000-0000000025a3', '00000000-0000-0000-0000-000000002502', '00000000-0000-0000-0000-000000002501', 'Спина',  current_date - 10, '00000000-0000-0000-0000-000000002501'),
  ('00000000-0000-0000-0000-0000000025a4', '00000000-0000-0000-0000-000000002502', '00000000-0000-0000-0000-000000002501', 'Будущая', current_date + 2, '00000000-0000-0000-0000-000000002501'),
  ('00000000-0000-0000-0000-0000000025a5', '00000000-0000-0000-0000-000000002502', '00000000-0000-0000-0000-000000002501', 'Давняя',  current_date - 90, '00000000-0000-0000-0000-000000002501');
insert into public.session_exercises (id, session_id, name, position) values
  ('00000000-0000-0000-0000-0000000025b1', '00000000-0000-0000-0000-0000000025a1', 'Присед', 1),
  ('00000000-0000-0000-0000-0000000025b2', '00000000-0000-0000-0000-0000000025a2', 'Присед', 1),
  ('00000000-0000-0000-0000-0000000025b3', '00000000-0000-0000-0000-0000000025a5', 'Жим', 1);
insert into public.session_sets (session_exercise_id, set_number, target_reps, target_weight_kg, reps, weight_kg, is_completed) values
  ('00000000-0000-0000-0000-0000000025b1', 1, 10, 50, 10, 50, true),
  ('00000000-0000-0000-0000-0000000025b1', 2, 10, 50, 8,  50, true),
  ('00000000-0000-0000-0000-0000000025b2', 1, 10, 60, 10, 60, true),
  ('00000000-0000-0000-0000-0000000025b2', 2, 10, 60, 6,  62.5, true),
  ('00000000-0000-0000-0000-0000000025b3', 1, 10, 40, 10, 40, true);
update public.workout_sessions set status = 'completed', completed_at = scheduled_on + time '10:00'
 where id in ('00000000-0000-0000-0000-0000000025a1', '00000000-0000-0000-0000-0000000025a2', '00000000-0000-0000-0000-0000000025a5');
update public.workout_sessions set status = 'skipped' where id = '00000000-0000-0000-0000-0000000025a3';

-- photos: two inside the period
insert into public.progress_photos (id, client_id, taken_on, angle, storage_path) values
  ('00000000-0000-0000-0000-0000000025c1', '00000000-0000-0000-0000-000000002502', current_date - 25, 'front', '00000000-0000-0000-0000-000000002502/a.webp'),
  ('00000000-0000-0000-0000-0000000025c2', '00000000-0000-0000-0000-000000002502', current_date - 1,  'front', '00000000-0000-0000-0000-000000002502/b.webp');

-- ------------------------------------------------ who may build the report
select tests.login('00000000-0000-0000-0000-000000002503');
select tests.fails_with($$select public.get_progress_report('00000000-0000-0000-0000-000000002502', current_date - 28, current_date)$$,
  '42501', 'another trainer gets no report');
reset role;
select tests.login('00000000-0000-0000-0000-000000002504');
select tests.fails_with($$select public.get_progress_report('00000000-0000-0000-0000-000000002502', current_date - 28, current_date)$$,
  '42501', 'a former trainer gets no report');
reset role;
select tests.login('00000000-0000-0000-0000-000000002505');
select tests.fails_with($$select public.get_progress_report('00000000-0000-0000-0000-000000002502', current_date - 28, current_date)$$,
  '42501', 'a pending trainer gets no report');
reset role;
set role anon;
select tests.fails($$select public.get_progress_report('00000000-0000-0000-0000-000000002502', current_date - 28, current_date)$$, 'anon gets nothing');
reset role;

-- ------------------------------------------------ the active trainer
select tests.login('00000000-0000-0000-0000-000000002501');
select tests.fails_with($$select public.get_progress_report('00000000-0000-0000-0000-000000002502', current_date - 400, current_date)$$,
  '22023', 'a period longer than 366 days is refused');
select tests.fails_with($$select public.get_progress_report('00000000-0000-0000-0000-000000002502', current_date, current_date - 1)$$,
  '22023', 'the end is not before the start');
select public.get_progress_report('00000000-0000-0000-0000-000000002502', current_date - 28, current_date) as r \gset
select tests.ok((:'r'::jsonb #>> '{client,full_name}') = 'Клиент Отчёта' and (:'r'::jsonb #>> '{trainer,full_name}') = 'Тренер Отчётов',
  'header: the client and the active trainer');
select tests.ok((:'r'::jsonb #>> '{summary,planned}')::int = 3 and (:'r'::jsonb #>> '{summary,completed}')::int = 2
                and (:'r'::jsonb #>> '{summary,skipped}')::int = 1 and (:'r'::jsonb #>> '{summary,adherence_pct}')::int = 67,
  'summary: 3 due in the period (the future one is not), 2 done, 1 skipped, 67 %');
select tests.ok((:'r'::jsonb #>> '{summary,tonnage_kg}')::numeric = 10*50 + 8*50 + 10*60 + 6*62.5, 'summary: tonnage of the period only');
select tests.ok(jsonb_array_length(:'r'::jsonb -> 'weight') = 2 and (:'r'::jsonb #>> '{summary,weight_start}')::numeric = 84.0
                and (:'r'::jsonb #>> '{summary,weight_end}')::numeric = 81.5 and (:'r'::jsonb #>> '{summary,weight_delta}')::numeric = -2.5,
  'weight: the two points of the period, −2.5 kg');
select tests.ok(jsonb_array_length(:'r'::jsonb -> 'exercises') = 1 and (:'r'::jsonb #>> '{exercises,0,name}') = 'Присед'
                and (:'r'::jsonb #>> '{exercises,0,times}')::int = 2 and (:'r'::jsonb #>> '{exercises,0,first,top_weight}')::numeric = 50
                and (:'r'::jsonb #>> '{exercises,0,last,top_weight}')::numeric = 62.5 and (:'r'::jsonb #>> '{exercises,0,last,plan_weight}')::numeric = 60,
  'working weights: Присед twice, 50 → 62.5 kg (plan 60), «Жим» before the period is not there');
select tests.ok(jsonb_array_length(:'r'::jsonb -> 'weeks') between 4 and 6, 'weeks of the period');
select tests.ok((:'r'::jsonb -> 'photos') = 'null'::jsonb and (:'r'::jsonb -> 'package') = 'null'::jsonb,
  'photos and package only when asked (off by default)');
select tests.ok(position('Секретное колено' in :'r') = 0 and position('injur' in :'r') = 0 and position('Похудеть' in :'r') = 0,
  'nothing from the questionnaire (medical block) in the report');
select public.get_progress_report('00000000-0000-0000-0000-000000002502', current_date - 28, current_date, true, true) as r2 \gset
select tests.ok((:'r2'::jsonb #>> '{photos,first,id}') = '00000000-0000-0000-0000-0000000025c1'
                and (:'r2'::jsonb #>> '{photos,last,id}') = '00000000-0000-0000-0000-0000000025c2',
  'photos ticked: the first and the last of the period');
reset role;
update public.profiles set photos_visible_to_trainer = false where id = '00000000-0000-0000-0000-000000002502';
select tests.login('00000000-0000-0000-0000-000000002501');
select public.get_progress_report('00000000-0000-0000-0000-000000002502', current_date - 28, current_date, true, false) as r3 \gset
select tests.ok((:'r3'::jsonb -> 'photos') = 'null'::jsonb and (:'r3'::jsonb ->> 'photos_hidden')::boolean,
  'the client hid his photos: the trainer gets none, and knows why');
reset role;

-- ------------------------------------------------ the client himself (photos always his own)
select tests.login('00000000-0000-0000-0000-000000002502');
select public.get_progress_report('00000000-0000-0000-0000-000000002502', current_date - 28, current_date, true, false) as r4 \gset
select tests.ok((:'r4'::jsonb #>> '{photos,last,id}') = '00000000-0000-0000-0000-0000000025c2', 'the client: his own report with photos');
select tests.fails_with($$select public.get_progress_report('00000000-0000-0000-0000-000000002501', current_date - 28, current_date)$$,
  '42501', 'a client cannot build someone else''s report');
reset role;

-- ------------------------------------------------ the export journal
select tests.login('00000000-0000-0000-0000-000000002501');
select tests.fails($$insert into public.report_exports (client_id, generated_by, period_from, period_to)
  values ('00000000-0000-0000-0000-000000002502', auth.uid(), current_date - 28, current_date)$$, 'no direct writes to the journal');
select public.log_report_export('00000000-0000-0000-0000-000000002502', current_date - 28, current_date, array['summary', 'weight', 'photos']) as exp \gset
select tests.ok(tests.count_rows($$select 1 from public.report_exports$$) = 1, 'the author sees his export');
select tests.fails_with($$select public.log_report_export('00000000-0000-0000-0000-000000002502', current_date - 28, current_date, array['medical'])$$,
  '22023', 'only known sections');
reset role;
select tests.login('00000000-0000-0000-0000-000000002503');
select tests.fails_with($$select public.log_report_export('00000000-0000-0000-0000-000000002502', current_date - 28, current_date, array['summary'])$$,
  '42501', 'another trainer cannot log an export');
select tests.ok(tests.count_rows($$select 1 from public.report_exports$$) = 0, 'another trainer sees no exports');
reset role;
select tests.login('00000000-0000-0000-0000-000000002502');
select tests.ok((select generated_by_name = 'Тренер Отчётов' and sections = array['summary', 'weight', 'photos']
                   from public.report_exports where id = :'exp'), 'the client sees who exported his report and what');
reset role;

\echo All progress report assertions passed
