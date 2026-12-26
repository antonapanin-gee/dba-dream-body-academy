-- DBA-M20: keyset pagination over the full queue. All fixtures are rolled back.
\set ON_ERROR_STOP 1
begin;
set local client_min_messages = warning;
set local role anon;
select tests.fails_with($$select * from public.list_review_queue_page()$$, '42501', 'no anonymous access');
reset role;

\set trainer '00000000-0000-0000-0000-000000002841'
\set a '00000000-0000-0000-0000-000000002842'
\set b '00000000-0000-0000-0000-000000002843'
\set other '00000000-0000-0000-0000-000000002844'
\set shared '00000000-0000-0000-0284-000000000200'
\set last '00000000-0000-0000-0284-000000000000'
insert into auth.users (id, email, raw_user_meta_data) values
  (:'trainer', 'dba-e2e-test+page-t@example.com', '{"account_role":"trainer","full_name":"Тренер"}'),
  (:'a', 'dba-e2e-test+page-a@example.com', '{"account_role":"client","full_name":"Клиент"}'),
  (:'b', 'dba-e2e-test+page-b@example.com', '{"account_role":"client","full_name":"Клиент"}'),
  (:'other', 'dba-e2e-test+page-o@example.com', '{"account_role":"trainer","full_name":"Другой"}');
update public.profiles set trainer_verified_at = now() where id in (:'trainer', :'other');
update private.review_queue_settings set starts_at = now() - interval '1 day';

select tests.login(:'trainer');
select tests.ok(not exists (select from public.list_review_queue_page()), 'empty queue');
insert into public.trainer_clients (trainer_id, client_id, requested_by) values
  (auth.uid(), :'a', auth.uid()), (auth.uid(), :'b', auth.uid());
reset role;
select tests.login(:'a');
select public.respond_trainer_client(id, true) from public.trainer_clients where client_id = auth.uid();
reset role;
select tests.login(:'b');
select public.respond_trainer_client(id, true) from public.trainer_clients where client_id = auth.uid();
reset role;
set local request.jwt.claims = '{}';

-- Reverse insertion order. The 201st workout has a smaller UUID but a later timestamp.
insert into public.workout_sessions (id, trainer_id, client_id, title, scheduled_on, status, completed_at)
select ('00000000-0000-0000-0284-' || lpad(n::text,12,'0'))::uuid, :'trainer', :'a',
       'Занятие ' || n, current_date, 'completed', now() - interval '1 hour'
  from generate_series(200,1,-1) n;
insert into public.workout_sessions (id, trainer_id, client_id, title, scheduled_on, status, completed_at)
values (:'last', :'trainer', :'b', 'Последняя', current_date, 'completed', now());
insert into public.checkin_schedules (trainer_id, client_id, title, questions_snapshot, frequency, starts_on)
values (:'trainer', :'a', 'Утро', '[{"id":"q1","type":"scale5","label":"Сон","required":true}]',
        'daily', current_date) returning id as schedule_id \gset
insert into public.checkin_responses (id, schedule_id, client_id, due_on, submitted_at, answers)
values (:'shared', :'schedule_id', :'a', current_date, now() - interval '1 hour', '{"q1":4}');

select tests.login(:'other');
select tests.ok(not exists (select from public.list_review_queue_page(null, :'a')), 'unrelated trainer sees no rows or count');
select tests.fails_with(format($$select public.mark_reviewed('workout', %L)$$, :'last'), '42501', 'foreign review denied');
reset role;
select tests.login(:'a');
select tests.ok(not exists (select from public.list_review_queue_page(null, :'a')), 'clients have no trainer queue');
select tests.fails_with(format($$select public.mark_reviewed('checkin', %L)$$, :'shared'), '42501', 'client review denied');
reset role;

select tests.login(:'trainer');
select tests.ok((select count(*) = 100 and bool_and(total_count = 202) from public.list_review_queue_page()), 'default page');
select tests.ok((select count(*) = 200 and bool_and(total_count = 201)
                   from public.list_review_queue_page('workout', null, 999)), 'bounded limit, unbounded count');
select tests.ok((select count(*) = 1 and bool_and(id = :'last' and total_count = 1)
                   from public.list_review_queue_page('workout', :'b')), 'find workout 201 by client before limiting');
select tests.ok(not exists (select from public.list_review_queue_page('checkin', :'b')), 'filters intersect');
select tests.ok((select to_jsonb(q) from public.list_review_queue_page('checkin') q)
              = (select to_jsonb(q) from public.list_review_queue('checkin') q), 'same check-in fields and summary');
select tests.ok((select to_jsonb(q) from public.list_review_queue_page('workout', null, 1) q)
              = (select to_jsonb(q) from public.list_review_queue('workout', 1) q), 'same workout fields and summary');

-- First 199 workouts, then a check-in tied with workout 200 on both time and UUID.
select tests.ok((select bool_and(id = ('00000000-0000-0000-0284-' || lpad(ordinality::text,12,'0'))::uuid
                                  and kind = case when ordinality = 200 then 'checkin' else 'workout' end)
                        and count(*) = 200
                   from public.list_review_queue_page(null, null, 200) with ordinality), 'stable first page');
select submitted_at as stamp, id as boundary, kind as event
  from public.list_review_queue_page(null, null, 200) with ordinality where ordinality = 200 \gset
select tests.ok((select array_agg(id order by ordinality) = array[:'shared', :'last']::uuid[]
                        and bool_and(kind = 'workout' and total_count = 202)
                   from public.list_review_queue_page(null, null, 100, :'stamp', :'boundary', :'event') with ordinality),
                'kind breaks the tie, total includes previous pages');
select tests.ok(not exists (select from public.list_review_queue_page(null, null, 100, now(), :'last', 'workout')),
                'strictly after last key');
select tests.fails_with($$select * from public.list_review_queue_page('unknown')$$, '22023', 'invalid filter');
select tests.fails_with($$select * from public.list_review_queue_page(p_after_time => now())$$, '22023', 'partial cursor');
select tests.fails_with($$select * from public.list_review_queue_page(null,null,1,now(),gen_random_uuid(),'unknown')$$,
                        '22023', 'invalid cursor kind');

-- Simulate a second device closing the boundary and one earlier row between reads.
select public.mark_reviewed('checkin', :'boundary');
select public.mark_reviewed('workout', '00000000-0000-0000-0284-000000000001');
select tests.ok((select count(*) = 1 and bool_and(id = :'shared' and kind = 'workout' and total_count = 199)
                   from public.list_review_queue_page(null, :'a', 100, :'stamp', :'boundary', :'event')),
                'removed boundary, no skipped workout, fresh filtered count');
select public.end_trainer_client(id) from public.trainer_clients where trainer_id = auth.uid() and client_id = :'a';
select tests.ok((select count(*) = 1 and bool_and(id = :'last' and total_count = 1)
                   from public.list_review_queue_page()), 'ended link excluded from rows and count');
reset role;
rollback;
