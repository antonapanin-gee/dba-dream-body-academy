-- Раунд 4, этап 2, пункт 4 (owner-approved 2026-12-21), DBA-M21 v1.20.0: check-ins on a schedule —
-- checkin_templates, checkin_schedules, checkin_responses, save_checkin_template, delete_checkin_template,
-- create_checkin_schedule, stop_checkin_schedule, submit_checkin, list_checkins (migration 20261221180000).
-- Own fixtures: 2701 = client K (Europe/Moscow); 2702 = K's active trainer T; 2703 = K's former trainer F;
-- 2704 = a stranger client S; 2705 = another trainer O (no link); 2706 = client L (America/Los_Angeles, T's).
\set ON_ERROR_STOP 1
set client_min_messages = warning;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000002701', 'ci-k@test.local', '{"account_role":"client","full_name":"Клиент Чекина"}'),
  ('00000000-0000-0000-0000-000000002702', 'ci-t@test.local', '{"account_role":"trainer","full_name":"Тренер Чекина"}'),
  ('00000000-0000-0000-0000-000000002703', 'ci-f@test.local', '{"account_role":"trainer","full_name":"Бывший Тренер"}'),
  ('00000000-0000-0000-0000-000000002704', 'ci-s@test.local', '{"account_role":"client","full_name":"Посторонний"}'),
  ('00000000-0000-0000-0000-000000002705', 'ci-o@test.local', '{"account_role":"trainer","full_name":"Чужой Тренер"}'),
  ('00000000-0000-0000-0000-000000002706', 'ci-l@test.local', '{"account_role":"client","full_name":"Клиентка Запад"}');
update public.profiles set trainer_verified_at = now() where account_role = 'trainer' and trainer_verified_at is null;
update public.profiles set timezone = 'Europe/Moscow' where id = '00000000-0000-0000-0000-000000002701';
update public.profiles set timezone = 'America/Los_Angeles' where id = '00000000-0000-0000-0000-000000002706';
do $$
declare t uuid; c uuid;
begin
  foreach t in array array['00000000-0000-0000-0000-000000002702', '00000000-0000-0000-0000-000000002703']::uuid[] loop
    perform tests.login(t);
    insert into public.trainer_clients (trainer_id, client_id, requested_by) values (t, '00000000-0000-0000-0000-000000002701', t);
    reset role;
    perform tests.login('00000000-0000-0000-0000-000000002701');
    perform public.respond_trainer_client(id, true) from public.trainer_clients where client_id = auth.uid() and trainer_id = t;
    reset role;
  end loop;
  perform tests.login('00000000-0000-0000-0000-000000002703');
  perform public.end_trainer_client(id) from public.trainer_clients where trainer_id = auth.uid();
  reset role;
  perform tests.login('00000000-0000-0000-0000-000000002702');
  insert into public.trainer_clients (trainer_id, client_id, requested_by)
  values (auth.uid(), '00000000-0000-0000-0000-000000002706', auth.uid());
  reset role;
  perform tests.login('00000000-0000-0000-0000-000000002706');
  perform public.respond_trainer_client(id, true) from public.trainer_clients where client_id = auth.uid();
  reset role;
end $$;

select private.client_today('00000000-0000-0000-0000-000000002701', now()) as today \gset
select private.client_today('00000000-0000-0000-0000-000000002706', now()) as today_l \gset
-- ------------------------------------------------ the client's day by their time zone
select tests.ok(private.client_today('00000000-0000-0000-0000-000000002701', '2026-12-21 20:59:00+00') = date '2026-12-21',
  'Moscow: 23:59 local on the 21st is still the 21st');
select tests.ok(private.client_today('00000000-0000-0000-0000-000000002701', '2026-12-21 21:00:00+00') = date '2026-12-22',
  'Moscow: 00:00 local is already the 22nd');
select tests.ok(private.client_today('00000000-0000-0000-0000-000000002706', '2026-12-22 07:59:00+00') = date '2026-12-21',
  'Los Angeles: 23:59 local on the 21st is still the 21st (UTC is the 22nd)');

select tests.login('00000000-0000-0000-0000-000000002704');
select tests.fails($$select private.client_today('00000000-0000-0000-0000-000000002701', now())$$, 'a user cannot read another profile''s day / time zone');
reset role;

-- ------------------------------------------------ questions are checked
select tests.ok(private.checkin_questions_problem('[{"id":"q1","type":"scale5","label":"Сон","required":true}]') is null, 'a valid question set');
select tests.ok(private.checkin_questions_problem('[]') is not null, 'no questions');
select tests.ok(private.checkin_questions_problem('[{"id":"q1","type":"video","label":"x","required":true}]') is not null, 'unknown type');
select tests.ok(private.checkin_questions_problem('[{"id":"q1","type":"scale5","label":"","required":true}]') is not null, 'empty label');
select tests.ok(private.checkin_questions_problem('[{"id":"q1","type":"scale5","label":"a","required":true},{"id":"q1","type":"text","label":"b","required":false}]') is not null,
  'duplicate ids');
select tests.ok(private.checkin_questions_problem('[{"id":"q1","type":"measure","label":"Вес","required":true}]') is not null, 'a measure without its kind');
select tests.ok(private.checkin_questions_problem('[{"id":"q1","type":"measure","measure":"weight","label":"Вес","required":true},{"id":"q2","type":"measure","measure":"weight","label":"Вес 2","required":true}]') is not null,
  'the same measure twice');
select tests.ok(private.checkin_questions_problem('[{"id":"q1","type":"photo","label":"Фото","required":true}]') is not null, 'a photo without its angle');
select tests.ok(private.checkin_questions_problem('[{"id":"q1","type":"number","label":"Шаги","unit":"шагов","required":false}]') is null, 'a number with a unit');

-- ------------------------------------------------ templates: the trainer's own
select tests.login('00000000-0000-0000-0000-000000002702');
select public.save_checkin_template('Ежедневный', '[{"id":"q1","type":"scale5","label":"Сон","required":true},{"id":"q2","type":"number","label":"Шаги","unit":"шагов","required":false}]') as tpl \gset
select tests.ok((select count(*) = 1 from public.checkin_templates), 'the trainer sees their template');
select tests.fails_with($$select public.save_checkin_template('', '[{"id":"q1","type":"scale5","label":"Сон","required":true}]')$$, '22023', 'a title is needed');
select tests.fails_with($$select public.save_checkin_template('Плохой', '[]')$$, '22023', 'questions are needed');
select tests.fails($$insert into public.checkin_templates (owner_id, title, questions) values (auth.uid(), 'x', '[]')$$, 'no direct insert');
reset role;
select tests.login('00000000-0000-0000-0000-000000002705');
select tests.ok((select count(*) = 0 from public.checkin_templates), 'another trainer does not see the template');
select tests.ok(not public.delete_checkin_template(:'tpl'), 'another trainer cannot delete it');
reset role;
select tests.login('00000000-0000-0000-0000-000000002701');
select tests.fails_with($$select public.save_checkin_template('Мой', '[{"id":"q1","type":"scale5","label":"Сон","required":true}]')$$, '42501', 'a client makes no templates');
reset role;

-- ------------------------------------------------ schedules: only the active trainer
\set qs '[{"id":"q1","type":"scale5","label":"Сон","required":true},{"id":"q2","type":"measure","measure":"weight","label":"Вес","required":false},{"id":"q3","type":"measure","measure":"waist","label":"Талия","required":false},{"id":"q4","type":"text","label":"Комментарий","required":false},{"id":"q5","type":"photo","angle":"front","label":"Фото спереди","required":false}]'
select tests.login('00000000-0000-0000-0000-000000002702');
select public.create_checkin_schedule('00000000-0000-0000-0000-000000002701', 'Ежедневный чек-ин', :'qs'::jsonb, 'daily', null, '09:00',
  :'today'::date, :'tpl') as sch \gset
select tests.ok((select count(*) = 1 from public.checkin_schedules where id = :'sch' and is_active and frequency = 'daily'), 'the trainer sees the schedule');
select tests.fails_with($$select public.create_checkin_schedule('00000000-0000-0000-0000-000000002701', 'x', '[{"id":"q1","type":"scale5","label":"Сон","required":true}]', 'weekly', null, null, current_date + 1)$$,
  '22023', 'weekly without days');
select tests.fails_with($$select public.create_checkin_schedule('00000000-0000-0000-0000-000000002701', 'x', '[{"id":"q1","type":"scale5","label":"Сон","required":true}]', 'weekly', array[8]::smallint[], null, current_date + 1)$$,
  '22023', 'a weekday out of 1..7');
select tests.fails_with($$select public.create_checkin_schedule('00000000-0000-0000-0000-000000002701', 'x', '[{"id":"q1","type":"scale5","label":"Сон","required":true}]', 'monthly', null, null, current_date + 1)$$,
  '22023', 'unknown frequency');
select tests.fails_with($$select public.create_checkin_schedule('00000000-0000-0000-0000-000000002701', 'x', '[{"id":"q1","type":"scale5","label":"Сон","required":true}]', 'daily', null, null, current_date - 10)$$,
  '22023', 'a start in the past');
select tests.fails_with($$select public.create_checkin_schedule('00000000-0000-0000-0000-000000002701', 'x', '[]', 'daily', null, null, current_date + 1)$$,
  '22023', 'no questions');
select tests.fails($$insert into public.checkin_schedules (client_id, trainer_id, title, questions_snapshot, frequency, starts_on)
  values ('00000000-0000-0000-0000-000000002701', auth.uid(), 'x', '[]', 'daily', current_date)$$, 'no direct insert');
-- a weekly one for later
select public.create_checkin_schedule('00000000-0000-0000-0000-000000002701', 'Еженедельный', '[{"id":"q1","type":"measure","measure":"weight","label":"Вес","required":true}]',
  'weekly', array[1, 4]::smallint[], null, :'today'::date + 1) as wk \gset
reset role;
select tests.login('00000000-0000-0000-0000-000000002703');
select tests.fails_with($$select public.create_checkin_schedule('00000000-0000-0000-0000-000000002701', 'x', '[{"id":"q1","type":"scale5","label":"Сон","required":true}]', 'daily', null, null, current_date + 1)$$,
  '42501', 'a former trainer cannot schedule');
select tests.ok((select count(*) = 0 from public.checkin_schedules), 'a former trainer sees no schedules');
reset role;
select tests.login('00000000-0000-0000-0000-000000002705');
select tests.fails_with($$select public.create_checkin_schedule('00000000-0000-0000-0000-000000002701', 'x', '[{"id":"q1","type":"scale5","label":"Сон","required":true}]', 'daily', null, null, current_date + 1)$$,
  '42501', 'a trainer without a link cannot schedule');
select tests.ok((select count(*) = 0 from public.checkin_schedules) and (select count(*) = 0 from public.checkin_responses), 'and sees nothing');
reset role;
select tests.login('00000000-0000-0000-0000-000000002704');
select tests.fails_with($$select public.create_checkin_schedule('00000000-0000-0000-0000-000000002701', 'x', '[{"id":"q1","type":"scale5","label":"Сон","required":true}]', 'daily', null, null, current_date + 1)$$,
  '42501', 'a client cannot schedule');
select tests.ok((select count(*) = 0 from public.checkin_schedules), 'a stranger sees no schedules');
reset role;

-- ------------------------------------------------ the client answers today's check-in
-- a photo of their own for the photo question
insert into public.progress_photos (id, client_id, taken_on, angle, storage_path) values
  ('00000000-0000-0000-0000-00000027f001', '00000000-0000-0000-0000-000000002701', current_date, 'front', '00000000-0000-0000-0000-000000002701/a.jpg'),
  ('00000000-0000-0000-0000-00000027f002', '00000000-0000-0000-0000-000000002704', current_date, 'front', '00000000-0000-0000-0000-000000002704/b.jpg');
select tests.login('00000000-0000-0000-0000-000000002701');
select tests.ok((select count(*) = 2 from public.checkin_schedules), 'the client sees both schedules');
select tests.fails_with(format($$select public.submit_checkin(%L, %L, '{"q2": 70}')$$, :'sch', :'today'), '22023', 'a required answer is missing');
select tests.fails_with(format($$select public.submit_checkin(%L, %L, '{"q1": 6}')$$, :'sch', :'today'), '22023', 'a scale 1–5 answer of 6');
select tests.fails_with(format($$select public.submit_checkin(%L, %L, '{"q1": 3, "q2": 900}')$$, :'sch', :'today'), '22023', 'weight out of range');
select tests.fails_with(format($$select public.submit_checkin(%L, %L, '{"q1": 3, "q3": 5}')$$, :'sch', :'today'), '22023', 'waist out of range');
select tests.fails_with(format($$select public.submit_checkin(%L, %L, '{"q1": 3, "q9": 1}')$$, :'sch', :'today'), '22023', 'an unknown question');
select tests.fails_with(format($$select public.submit_checkin(%L, %L, '{"q1": 3, "q5": "00000000-0000-0000-0000-00000027f002"}')$$, :'sch', :'today'),
  '22023', 'someone else''s photo');
select tests.fails_with(format($$select public.submit_checkin(%L, %L, '{"q1": 3}')$$, :'sch', (:'today'::date - 1)::text), '22023',
  'yesterday''s check-in cannot be filled late');
select tests.fails_with(format($$select public.submit_checkin(%L, %L, '{"q1": 3}')$$, :'sch', (:'today'::date + 1)::text), '22023',
  'tomorrow''s cannot be filled ahead');
select tests.fails_with(format($$select public.submit_checkin(%L, %L, '{"q1": 70}')$$, :'wk', :'today'), '22023',
  'the weekly one is not due today (it starts tomorrow)');
select public.submit_checkin(:'sch', :'today', '{"q1": 4, "q2": 69.4, "q3": 78.5, "q4": "Спал плохо", "q5": "00000000-0000-0000-0000-00000027f001"}') as resp \gset
select tests.ok((select count(*) = 1 from public.checkin_responses where id = :'resp' and due_on = :'today' and answers ->> 'q4' = 'Спал плохо'),
  'the answer is stored');
select tests.fails_with(format($$select public.submit_checkin(%L, %L, '{"q1": 3}')$$, :'sch', :'today'), '23505', 'only one answer per day');
select tests.fails($$insert into public.checkin_responses (schedule_id, client_id, due_on, answers) values (gen_random_uuid(), auth.uid(), current_date, '{}')$$,
  'no direct insert');
select tests.fails($$update public.checkin_responses set answers = '{}'$$, 'no direct update');
reset role;
select tests.ok((select count(*) = 1 from public.body_measurements where client_id = '00000000-0000-0000-0000-000000002701'
                   and source = 'checkin' and weight_kg = 69.4 and waist_cm = 78.5),
  'the weight (and the waist with it) went to «Вес тела»');

-- the stranger cannot answer K's check-in
select tests.login('00000000-0000-0000-0000-000000002704');
select tests.fails_with(format($$select public.submit_checkin(%L, %L, '{"q1": 3}')$$, :'sch', :'today'), '42501', 'a stranger cannot answer');
select tests.ok((select count(*) = 0 from public.checkin_responses), 'a stranger reads no answers');
reset role;

-- ------------------------------------------------ list_checkins: statuses
select tests.login('00000000-0000-0000-0000-000000002701');
select tests.ok((select status = 'done' and response_id = :'resp'::uuid from public.list_checkins(auth.uid(), :'today'::date - 3, :'today'::date + 7)
                  where schedule_id = :'sch' and due_on = :'today'), 'today: done');
select tests.ok((select count(*) = 0 from public.list_checkins(auth.uid(), :'today'::date - 3, :'today'::date + 7)
                  where schedule_id = :'sch' and due_on < :'today'), 'nothing before the start');
select tests.ok((select bool_and(status = 'upcoming') and count(*) = 7 from public.list_checkins(auth.uid(), :'today'::date - 3, :'today'::date + 7)
                  where schedule_id = :'sch' and due_on > :'today'), 'the next 7 days: upcoming');
select tests.ok((select bool_and(extract(isodow from due_on) in (1, 4)) and count(*) between 1 and 3
                   from public.list_checkins(auth.uid(), :'today'::date, :'today'::date + 7) where schedule_id = :'wk'), 'weekly: only on Mon and Thu');
select tests.fails_with($$select * from public.list_checkins(auth.uid(), current_date, current_date + 200)$$, '22023', 'a period over 92 days');
reset role;
-- a missed day: the schedule started 3 days ago, nothing answered (written as the owner of the data)
update public.checkin_schedules set starts_on = :'today'::date - 3, created_at = now() - interval '3 days' where id = :'sch';
select tests.login('00000000-0000-0000-0000-000000002701');
select tests.ok((select count(*) = 3 and bool_and(status = 'missed') from public.list_checkins(auth.uid(), :'today'::date - 3, :'today'::date)
                  where schedule_id = :'sch' and due_on < :'today'), 'past days without an answer: missed');
reset role;
-- a due one: the Los Angeles client, at a UTC moment that is still «yesterday» there
select tests.login('00000000-0000-0000-0000-000000002702');
select public.create_checkin_schedule('00000000-0000-0000-0000-000000002706', 'Запад', '[{"id":"q1","type":"scale5","label":"Сон","required":true}]', 'daily', null, null,
  :'today_l'::date) as sl \gset
reset role;
update public.checkin_schedules set starts_on = date '2026-12-20' where id = :'sl';
select tests.ok((select status from private.checkin_rows('00000000-0000-0000-0000-000000002706', date '2026-12-20', date '2026-12-22', '2026-12-22 07:59:00+00')
                  where schedule_id = :'sl' and due_on = date '2026-12-21') = 'due', 'LA, 23:59 on the 21st: the 21st is still due');
select tests.ok((select status from private.checkin_rows('00000000-0000-0000-0000-000000002706', date '2026-12-20', date '2026-12-22', '2026-12-22 08:00:00+00')
                  where schedule_id = :'sl' and due_on = date '2026-12-21') = 'missed', 'LA, 00:00 on the 22nd: the 21st is missed');

-- ------------------------------------------------ who reads the list and the answers
select tests.login('00000000-0000-0000-0000-000000002702');
select tests.ok((select count(*) >= 1 from public.list_checkins('00000000-0000-0000-0000-000000002701', :'today'::date - 3, :'today'::date)
                  where status = 'done'), 'the active trainer reads the list');
select tests.ok((select count(*) = 1 from public.checkin_responses where id = :'resp'), 'the active trainer reads the answer');
reset role;
select tests.login('00000000-0000-0000-0000-000000002703');
select tests.fails_with(format($$select * from public.list_checkins(%L, current_date - 3, current_date)$$, '00000000-0000-0000-0000-000000002701'), '42501',
  'a former trainer cannot list');
select tests.ok((select count(*) = 0 from public.checkin_responses), 'a former trainer reads no answers');
reset role;
select tests.login('00000000-0000-0000-0000-000000002704');
select tests.fails_with(format($$select * from public.list_checkins(%L, current_date - 3, current_date)$$, '00000000-0000-0000-0000-000000002701'), '42501',
  'a stranger cannot list');
reset role;
set role anon;
select tests.fails($$select * from public.list_checkins('00000000-0000-0000-0000-000000002701', current_date, current_date)$$, 'anon cannot list');
select tests.fails($$select * from public.checkin_responses$$, 'anon reads no answers');
reset role;

-- ------------------------------------------------ stop
select tests.login('00000000-0000-0000-0000-000000002705');
select tests.fails_with(format($$select public.stop_checkin_schedule(%L)$$, :'wk'), '42501', 'another trainer cannot stop it');
reset role;
select tests.login('00000000-0000-0000-0000-000000002702');
select tests.ok(public.stop_checkin_schedule(:'wk'), 'the trainer stops the weekly one');
reset role;
select tests.login('00000000-0000-0000-0000-000000002701');
select tests.ok((select count(*) = 0 from public.list_checkins(auth.uid(), :'today'::date, :'today'::date + 14) where schedule_id = :'wk'),
  'a stopped schedule has no more dates');
reset role;
-- the link ends: the client can no longer answer
delete from public.checkin_responses where id = :'resp';
select tests.login('00000000-0000-0000-0000-000000002702');
select public.end_trainer_client(id) from public.trainer_clients where trainer_id = auth.uid() and client_id = '00000000-0000-0000-0000-000000002701';
reset role;
select tests.login('00000000-0000-0000-0000-000000002701');
select tests.fails_with(format($$select public.submit_checkin(%L, %L, '{"q1": 3}')$$, :'sch', :'today'), '42501', 'after the link ends the client cannot answer');
select tests.ok((select count(*) = 0 from public.list_checkins(auth.uid(), :'today'::date - 3, :'today'::date + 7) where schedule_id = :'sch'),
  'after the link ends the schedule gives no more due / missed dates');
reset role;

\echo All check-in assertions passed
