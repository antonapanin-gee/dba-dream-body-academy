-- Раунд 4, этап 2, пункт 4 (owner-approved 2026-12-21), DBA-M21 v1.21.0: missed check-ins for the trainer,
-- in-app reminders (notifications kind checkin_due), check-ins in «Ждут разбора» (migration 20261221190000).
-- Own fixtures: 2711 = client K (Europe/Moscow); 2712 = K's active trainer T; 2713 = another trainer O (no link);
-- 2714 = a stranger client S.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000002711', 'cm-k@test.local', '{"account_role":"client","full_name":"Клиентка Пропусков"}'),
  ('00000000-0000-0000-0000-000000002712', 'cm-t@test.local', '{"account_role":"trainer","full_name":"Тренер Пропусков"}'),
  ('00000000-0000-0000-0000-000000002713', 'cm-o@test.local', '{"account_role":"trainer","full_name":"Чужой Тренер"}'),
  ('00000000-0000-0000-0000-000000002714', 'cm-s@test.local', '{"account_role":"client","full_name":"Посторонний"}');
update public.profiles set trainer_verified_at = now() where account_role = 'trainer' and trainer_verified_at is null;
update public.profiles set timezone = 'Europe/Moscow' where id = '00000000-0000-0000-0000-000000002711';
do $$
begin
  perform tests.login('00000000-0000-0000-0000-000000002712');
  insert into public.trainer_clients (trainer_id, client_id, requested_by)
  values (auth.uid(), '00000000-0000-0000-0000-000000002711', auth.uid());
  reset role;
  perform tests.login('00000000-0000-0000-0000-000000002711');
  perform public.respond_trainer_client(id, true) from public.trainer_clients where client_id = auth.uid();
  reset role;
end $$;
select private.client_today('00000000-0000-0000-0000-000000002711', now()) as today \gset

-- A daily check-in with a 09:00 reminder, a daily one without a reminder, a weekly one not due today.
select tests.login('00000000-0000-0000-0000-000000002712');
select public.create_checkin_schedule('00000000-0000-0000-0000-000000002711', 'Утро', '[{"id":"q1","type":"scale5","label":"Сон","required":true},{"id":"q2","type":"measure","measure":"weight","label":"Вес","required":false}]',
  'daily', null, '09:00', :'today'::date) as sch \gset
select public.create_checkin_schedule('00000000-0000-0000-0000-000000002711', 'Без напоминания', '[{"id":"q1","type":"text","label":"Как вы?","required":false}]',
  'daily', null, null, :'today'::date) as quiet \gset
select public.create_checkin_schedule('00000000-0000-0000-0000-000000002711', 'Неделя', '[{"id":"q1","type":"scale5","label":"Сон","required":true}]',
  'weekly', array[((extract(isodow from :'today'::date)::int % 7) + 1)]::smallint[], '09:00', :'today'::date) as wk \gset
reset role;
-- the daily ones started 3 days ago (nothing answered since)
update public.checkin_schedules set starts_on = :'today'::date - 3, created_at = now() - interval '3 days' where id in (:'sch', :'quiet');

-- ------------------------------------------------ reminders
select (:'today'::date + time '08:59') at time zone 'Europe/Moscow' as before9 \gset
select (:'today'::date + time '09:01') at time zone 'Europe/Moscow' as after9 \gset
select tests.ok(private.queue_checkin_reminders(:'before9'::timestamptz) = 0, '08:59 local: no reminder yet');
select tests.ok(private.queue_checkin_reminders(:'after9'::timestamptz) = 1, '09:01 local: one reminder (the daily one; not the quiet one, not the weekly one)');
select tests.ok(private.queue_checkin_reminders(:'after9'::timestamptz + interval '10 minutes') = 0, 'only once a day');
select tests.ok((select count(*) = 1 from public.notifications where user_id = '00000000-0000-0000-0000-000000002711' and kind = 'checkin_due'
                   and checkin_schedule_id = :'sch' and checkin_due_on = :'today'::date and read_at is null), 'the client''s notification names the check-in and the day');
select tests.login('00000000-0000-0000-0000-000000002711');
select tests.ok((select count(*) = 1 from public.notifications where kind = 'checkin_due'), 'the client reads it');
select tests.fails_with($$select public.queue_checkin_reminders(now())$$, '42501', 'a user cannot run the reminder queue');
reset role;
select tests.login('00000000-0000-0000-0000-000000002714');
select tests.ok((select count(*) = 0 from public.notifications where kind = 'checkin_due'), 'a stranger does not');
reset role;

-- ------------------------------------------------ missed check-ins for the trainer
select tests.login('00000000-0000-0000-0000-000000002712');
select tests.ok((select missed = 6 and done = 0 from public.list_checkin_misses(14) where client_id = '00000000-0000-0000-0000-000000002711'),
  'T: 3 past days × 2 daily check-ins = 6 missed');
select tests.fails_with($$select * from public.list_checkin_misses(0)$$, '22023', 'days 1–60');
select tests.fails_with($$select * from public.list_checkin_misses(61)$$, '22023', 'days 1–60');
reset role;
select tests.login('00000000-0000-0000-0000-000000002713');
select tests.ok((select count(*) = 0 from public.list_checkin_misses(14)), 'another trainer sees no misses');
reset role;
select tests.login('00000000-0000-0000-0000-000000002711');
select tests.fails_with($$select * from public.list_checkin_misses(14)$$, '42501', 'a client cannot call it');
-- the client answers today: the reminder is read
select public.submit_checkin(:'sch', :'today'::date, '{"q1": 4, "q2": 71.0}') as resp \gset
reset role;
select tests.ok((select read_at is not null from public.notifications where kind = 'checkin_due' and checkin_schedule_id = :'sch'),
  'answering marks the reminder read');
select tests.ok(private.queue_checkin_reminders(:'after9'::timestamptz + interval '1 hour') = 0, 'no reminder for an answered day');

-- ------------------------------------------------ «Ждут разбора»
select tests.login('00000000-0000-0000-0000-000000002712');
select tests.ok((select count(*) = 1 from public.list_review_queue('checkin')), 'the check-in is in T''s queue');
select tests.ok((select kind = 'checkin' and id = :'resp'::uuid and title = 'Утро' and scheduled_on = :'today'::date
                    and summary -> 'answers' ->> 'q1' = '4' and jsonb_array_length(summary -> 'questions') = 2 and total_count = 1
                   from public.list_review_queue('checkin')), 'kind, id, title, day, answers and questions');
select tests.ok((select count(*) >= 1 from public.list_review_queue(null) where kind = 'checkin'), 'all kinds include it');
select tests.ok((select count(*) = 0 from public.list_review_queue('workout') where kind = 'checkin'), 'the workout filter does not');
reset role;
select tests.login('00000000-0000-0000-0000-000000002713');
select tests.ok((select count(*) = 0 from public.list_review_queue('checkin')), 'another trainer''s queue is empty');
select tests.fails_with(format($$select public.mark_reviewed('checkin', %L)$$, :'resp'), '42501', 'another trainer cannot mark it');
reset role;
select tests.login('00000000-0000-0000-0000-000000002711');
select tests.fails_with(format($$select public.mark_reviewed('checkin', %L)$$, :'resp'), '42501', 'the client cannot mark it');
select tests.fails($$update public.checkin_responses set reviewed_at = now()$$, 'the client cannot set reviewed_at');
reset role;
select tests.login('00000000-0000-0000-0000-000000002712');
select public.mark_reviewed('checkin', :'resp') as at1 \gset
select tests.ok(:'at1' is not null and public.mark_reviewed('checkin', :'resp') = :'at1'::timestamptz, 'T marks it; a repeat keeps the first time');
select tests.ok((select count(*) = 0 from public.list_review_queue('checkin')), 'it leaves the queue');
select tests.fails_with($$select public.mark_reviewed('video', gen_random_uuid())$$, '22023', 'video is not reviewable yet');
select tests.fails_with($$select public.mark_reviewed('checkin', gen_random_uuid())$$, '42501', 'a missing check-in: same as foreign');
select tests.ok((select reviewed_at is not null from public.list_checkins('00000000-0000-0000-0000-000000002711', :'today'::date, :'today'::date)
                  where schedule_id = :'sch'), 'list_checkins shows it reviewed');
reset role;
select tests.ok((select reviewed_by = '00000000-0000-0000-0000-000000002712' from public.checkin_responses where id = :'resp'), 'reviewed_by = T');

-- ------------------------------------------------ the link ends: no reminders, no misses
select tests.login('00000000-0000-0000-0000-000000002712');
select public.end_trainer_client(id) from public.trainer_clients where trainer_id = auth.uid();
select tests.ok((select count(*) = 0 from public.list_checkin_misses(14)), 'an ended link: no misses');
reset role;
delete from public.notifications where kind = 'checkin_due';
select tests.ok(private.queue_checkin_reminders(:'after9'::timestamptz + interval '1 day') = 0, 'an ended link: no reminders');

\echo All check-in misses / reminders / review assertions passed
