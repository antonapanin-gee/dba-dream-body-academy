-- Раунд 3, этап 2 — DBA-M17 «Напоминания» (migration 20261220110000): the client is reminded
-- of a trainer workout a day and an hour before — in the app (notifications) and by e-mail
-- (notify-unread claims each reminder once). The trainer turns them on.
-- Own fixtures: 2401 = trainer (active links to 2402, 2403); 2402 = client (Europe/Moscow);
-- 2403 = client with e-mail notifications off; 2404 = another trainer; 2405 = a former client.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000002401', 'rem-trainer@test.local',  '{"account_role":"trainer","full_name":"Тренер Напоминаний"}'),
  ('00000000-0000-0000-0000-000000002402', 'rem-client@test.local',   '{"account_role":"client","full_name":"Клиент Напоминаний"}'),
  ('00000000-0000-0000-0000-000000002403', 'rem-quiet@test.local',    '{"account_role":"client","full_name":"Тихий Клиент"}'),
  ('00000000-0000-0000-0000-000000002404', 'rem-stranger@test.local', '{"account_role":"trainer","full_name":"Чужой Тренер"}'),
  ('00000000-0000-0000-0000-000000002405', 'rem-ended@test.local',    '{"account_role":"client","full_name":"Бывший Клиент"}');
update public.profiles set trainer_verified_at = now() where account_role = 'trainer' and trainer_verified_at is null;
update public.profiles set timezone = 'Europe/Moscow' where id = '00000000-0000-0000-0000-000000002402';
update public.profiles set notify_email = false where id = '00000000-0000-0000-0000-000000002403';
insert into public.trainer_clients (trainer_id, client_id, requested_by, status, started_at) values
  ('00000000-0000-0000-0000-000000002401', '00000000-0000-0000-0000-000000002402', '00000000-0000-0000-0000-000000002401', 'active', now()),
  ('00000000-0000-0000-0000-000000002401', '00000000-0000-0000-0000-000000002403', '00000000-0000-0000-0000-000000002401', 'active', now()),
  ('00000000-0000-0000-0000-000000002401', '00000000-0000-0000-0000-000000002405', '00000000-0000-0000-0000-000000002401', 'ended', now() - interval '9 days');

-- Workouts (as the owner): T = in 20 hours; a date-only one in three days (Moscow); the quiet
-- client's at T; a former client's at T; the client's own at T.
select now() + interval '20 hours' as t \gset
-- (in three days: no queue run of this test falls inside its 18:00–24:00 window)
select ((now() at time zone 'Europe/Moscow')::date + 3) as later_msk \gset
insert into public.workout_sessions (id, client_id, trainer_id, title, scheduled_on, created_by) values
  ('00000000-0000-0000-0000-0000000024a1', '00000000-0000-0000-0000-000000002402', '00000000-0000-0000-0000-000000002401', 'Ноги',  (:'t'::timestamptz)::date, '00000000-0000-0000-0000-000000002401'),
  ('00000000-0000-0000-0000-0000000024a2', '00000000-0000-0000-0000-000000002402', '00000000-0000-0000-0000-000000002401', 'Спина', :'later_msk', '00000000-0000-0000-0000-000000002401'),
  ('00000000-0000-0000-0000-0000000024a3', '00000000-0000-0000-0000-000000002403', '00000000-0000-0000-0000-000000002401', 'Грудь', (:'t'::timestamptz)::date, '00000000-0000-0000-0000-000000002401'),
  ('00000000-0000-0000-0000-0000000024a4', '00000000-0000-0000-0000-000000002405', '00000000-0000-0000-0000-000000002401', 'Руки',  (:'t'::timestamptz)::date, '00000000-0000-0000-0000-000000002401');
insert into public.workout_sessions (id, client_id, title, scheduled_on, created_by) values
  ('00000000-0000-0000-0000-0000000024a5', '00000000-0000-0000-0000-000000002402', 'Своя пробежка', (:'t'::timestamptz)::date, '00000000-0000-0000-0000-000000002402');

-- ------------------------------------------------ the workout time (trainer only)
select tests.login('00000000-0000-0000-0000-000000002402');
select tests.fails_with(format($$select public.set_session_time('00000000-0000-0000-0000-0000000024a1', %L)$$, :'t'), '42501',
  'the client cannot set the time of a trainer workout');
update public.workout_sessions set scheduled_at = now() where id = '00000000-0000-0000-0000-0000000024a1';
reset role;
select tests.ok((select scheduled_at is null from public.workout_sessions where id = '00000000-0000-0000-0000-0000000024a1'),
  'a direct change of scheduled_at is ignored');
select tests.login('00000000-0000-0000-0000-000000002404');
select tests.fails_with(format($$select public.set_session_time('00000000-0000-0000-0000-0000000024a1', %L)$$, :'t'), '42501',
  'another trainer cannot set it');
reset role;
select tests.login('00000000-0000-0000-0000-000000002401');
select tests.fails_with($$select public.set_session_time('00000000-0000-0000-0000-0000000024a1', now() + interval '9 days')$$, '22023',
  'the time belongs to the workout''s date');
select tests.fails_with(format($$select public.set_session_time('00000000-0000-0000-0000-0000000024a4', %L)$$, :'t'), '42501',
  'not for a former client');
select public.set_session_time('00000000-0000-0000-0000-0000000024a1', :'t');
select public.set_session_time('00000000-0000-0000-0000-0000000024a3', :'t');
reset role;
update public.workout_sessions set scheduled_at = :'t' where id = '00000000-0000-0000-0000-0000000024a4'; -- fixture (owner)
select tests.ok((select scheduled_at is null from public.workout_sessions where id = '00000000-0000-0000-0000-0000000024a4'),
  'even the owner''s direct update of scheduled_at is ignored (RPC only)');
select tests.ok((select scheduled_at = :'t'::timestamptz from public.workout_sessions where id = '00000000-0000-0000-0000-0000000024a1'),
  'the trainer sets the time');

-- ------------------------------------------------ settings (trainer only); off = nothing is queued
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
set role service_role;
select tests.ok(public.queue_workout_reminders(now()) = 0, 'reminders are off until the trainer turns them on');
reset role;
select tests.login('00000000-0000-0000-0000-000000002402');
select tests.fails_with($$select public.set_reminder_settings(true, true, true)$$, '42501', 'a client has no reminder settings');
select tests.fails($$select public.queue_workout_reminders(now())$$, 'a client cannot run the queue');
reset role;
select tests.login('00000000-0000-0000-0000-000000002401');
select public.set_reminder_settings(true, true, true);
select tests.ok((select day_before and hour_before and email from public.trainer_reminder_settings where trainer_id = auth.uid()),
  'the trainer turns reminders on (day, hour, e-mail)');
reset role;
select tests.login('00000000-0000-0000-0000-000000002404');
select tests.ok(tests.count_rows($$select 1 from public.trainer_reminder_settings$$) = 0, 'another trainer does not see the settings');
reset role;

-- ------------------------------------------------ the day before
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
set role service_role;
select public.queue_workout_reminders(now()) as queued \gset
select tests.ok(:queued = 2, 'now (T - 20 h): the day reminders of the two timed workouts are queued');
select tests.ok(public.queue_workout_reminders(now()) = 0, 'a second run queues nothing (one reminder per threshold)');
reset role;
select tests.ok((select count(*) from public.notifications where kind = 'workout_reminder'
                  and workout_session_id = '00000000-0000-0000-0000-0000000024a4') = 0, 'no reminder for a former client');
select tests.ok((select count(*) from public.notifications where kind = 'workout_reminder'
                  and workout_session_id = '00000000-0000-0000-0000-0000000024a5') = 0, 'no reminder for the client''s own workout');
select tests.ok((select reminder_threshold = 'day' and reminder_for = :'t'::timestamptz and user_id = '00000000-0000-0000-0000-000000002402'
                   from public.notifications where kind = 'workout_reminder' and workout_session_id = '00000000-0000-0000-0000-0000000024a1'),
  'the reminder is the client''s, for the workout time');
-- the date-only workout: from 18:00 the day before, in the client's time zone (only its own rows
-- are counted: the other workouts may have reminders due at those moments too)
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
set role service_role;
select public.queue_workout_reminders((:'later_msk'::date - 1)::timestamp at time zone 'Europe/Moscow' + interval '17 hours');
reset role;
select tests.ok((select count(*) from public.notifications where kind = 'workout_reminder'
                  and workout_session_id = '00000000-0000-0000-0000-0000000024a2') = 0,
  'a date-only workout: nothing at 17:00 the day before');
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
set role service_role;
select public.queue_workout_reminders((:'later_msk'::date - 1)::timestamp at time zone 'Europe/Moscow' + interval '18 hours 5 minutes');
reset role;
select tests.ok((select count(*) from public.notifications where kind = 'workout_reminder' and reminder_threshold = 'day'
                  and workout_session_id = '00000000-0000-0000-0000-0000000024a2') = 1,
  'a date-only workout: the day reminder at 18:00 the day before (client time zone)');
select tests.ok((select count(*) from public.notifications where kind = 'workout_reminder' and reminder_threshold = 'hour'
                  and workout_session_id = '00000000-0000-0000-0000-0000000024a2') = 0,
  'a date-only workout gets no hour reminder');

-- ------------------------------------------------ the client sees his reminders; e-mail once per reminder
select tests.login('00000000-0000-0000-0000-000000002402');
select tests.ok(tests.count_rows($$select 1 from public.notifications where kind = 'workout_reminder' and reminder_threshold = 'day'$$) = 2,
  'the client sees his two day reminders in the app');
select tests.fails($$select * from public.claim_reminder_emails(10)$$, 'a client cannot claim e-mails');
reset role;
select tests.login('00000000-0000-0000-0000-000000002403');
select tests.ok(tests.count_rows($$select 1 from public.notifications where kind = 'workout_reminder' and reminder_threshold = 'day'$$) = 1,
  'the quiet client still gets the in-app reminder');
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
set role service_role;
create temp table claimed as select * from public.claim_reminder_emails(10);
reset role;
select tests.ok((select count(*) from claimed) = 2, 'two e-mails: the timed and the date-only workout of the client (not the quiet one)');
select tests.ok((select bool_and(user_id = '00000000-0000-0000-0000-000000002402') from claimed), 'only to the client with e-mails on');
select tests.ok((select title = 'Ноги' and has_time and trainer_name = 'Тренер Напоминаний' and timezone = 'Europe/Moscow'
                   from claimed where reminder_threshold = 'day' and has_time), 'the e-mail data: title, time, trainer, time zone');
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
set role service_role;
select tests.ok((select count(*) from public.claim_reminder_emails(10)) = 0, 'a reminder is e-mailed once');
select public.release_reminder_email((select notification_id from claimed where has_time));
select tests.ok((select count(*) from public.claim_reminder_emails(10)) = 1, 'a failed send is released and retried');
reset role;

-- ------------------------------------------------ the hour before
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
set role service_role;
select tests.ok(public.queue_workout_reminders(:'t'::timestamptz - interval '61 minutes') = 0, 'T - 61 min: no hour reminder yet');
select tests.ok(public.queue_workout_reminders(:'t'::timestamptz - interval '50 minutes') = 2, 'T - 50 min: the hour reminders');
select tests.ok(public.queue_workout_reminders(:'t'::timestamptz + interval '1 minute') = 0, 'after the start: nothing');
reset role;

-- ------------------------------------------------ a new time: new reminders; the date moves the time
select tests.login('00000000-0000-0000-0000-000000002401');
select public.set_session_time('00000000-0000-0000-0000-0000000024a1', :'t'::timestamptz + interval '2 hours');
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
set role service_role;
select tests.ok(public.queue_workout_reminders(:'t'::timestamptz + interval '70 minutes') = 1,
  'rescheduled: the hour reminder comes again for the new time');
reset role;
update public.workout_sessions set scheduled_on = scheduled_on + 1 where id = '00000000-0000-0000-0000-0000000024a1';
select tests.ok((select scheduled_at = :'t'::timestamptz + interval '1 day 2 hours' from public.workout_sessions
                  where id = '00000000-0000-0000-0000-0000000024a1'), 'moving the date keeps the time of day');
select tests.login('00000000-0000-0000-0000-000000002401');
select public.set_session_time('00000000-0000-0000-0000-0000000024a1', null);
reset role;
select tests.ok((select scheduled_at is null from public.workout_sessions where id = '00000000-0000-0000-0000-0000000024a1'), 'the time can be cleared');

-- ------------------------------------------------ e-mail off at the trainer: in-app only
select tests.login('00000000-0000-0000-0000-000000002401');
select public.set_reminder_settings(true, true, false);
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
set role service_role;
select tests.ok((select count(*) from public.claim_reminder_emails(10)) = 0, 'the trainer turned e-mails off: nothing to e-mail');
reset role;
set role anon;
select tests.fails($$select * from public.trainer_reminder_settings$$, 'anon reads no settings');
reset role;

\echo All workout reminder assertions passed
