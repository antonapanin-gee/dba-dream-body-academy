-- Раунд 4, этап 2, пункт 6 (owner-approved 2026-12-21), дополнение DBA-M18: a public link to the
-- client's progress report — report_links, create_report_link, revoke_report_link, get_shared_report
-- (migration 20261221170000).
-- Own fixtures: 2691 = client K; 2692 = K's active trainer T; 2693 = K's former trainer F;
-- 2694 = a stranger client S; 2695 = another trainer O (no link).
\set ON_ERROR_STOP 1
set client_min_messages = warning;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000002691', 'rl-k@test.local', '{"account_role":"client","full_name":"Клиент Ссылки"}'),
  ('00000000-0000-0000-0000-000000002692', 'rl-t@test.local', '{"account_role":"trainer","full_name":"Тренер Ссылки"}'),
  ('00000000-0000-0000-0000-000000002693', 'rl-f@test.local', '{"account_role":"trainer","full_name":"Бывший Тренер"}'),
  ('00000000-0000-0000-0000-000000002694', 'rl-s@test.local', '{"account_role":"client","full_name":"Посторонний"}'),
  ('00000000-0000-0000-0000-000000002695', 'rl-o@test.local', '{"account_role":"trainer","full_name":"Чужой Тренер"}');
update public.profiles set trainer_verified_at = now() where account_role = 'trainer' and trainer_verified_at is null;
do $$
declare t uuid;
begin
  foreach t in array array['00000000-0000-0000-0000-000000002692', '00000000-0000-0000-0000-000000002693']::uuid[] loop
    perform tests.login(t);
    insert into public.trainer_clients (trainer_id, client_id, requested_by) values (t, '00000000-0000-0000-0000-000000002691', t);
    reset role;
    perform tests.login('00000000-0000-0000-0000-000000002691');
    perform public.respond_trainer_client(id, true) from public.trainer_clients where client_id = auth.uid() and trainer_id = t;
    reset role;
  end loop;
  perform tests.login('00000000-0000-0000-0000-000000002693');
  perform public.end_trainer_client(id) from public.trainer_clients where trainer_id = auth.uid();
  reset role;
end $$;
-- a weight entry so the report has something
insert into public.body_measurements (client_id, measured_at, weight_kg, source, created_by) values
  ('00000000-0000-0000-0000-000000002691', now() - interval '3 days', 70.5, 'manual', '00000000-0000-0000-0000-000000002691');

-- ------------------------------------------------ the client creates a link
select tests.login('00000000-0000-0000-0000-000000002691');
select public.create_report_link('00000000-0000-0000-0000-000000002691', current_date - 27, current_date,
                                 array['summary', 'weight'], 14) as l1 \gset
select :'l1'::jsonb ->> 'token' as tok1, :'l1'::jsonb ->> 'id' as id1 \gset
select tests.ok(:'tok1' ~ '^[A-Za-z0-9_-]{43}$', 'the token: 43 url-safe characters (32 bytes)');
select tests.ok(abs(extract(epoch from ((:'l1'::jsonb ->> 'expires_at')::timestamptz - (now() + interval '14 days')))) < 5, 'expires in 14 days');
select tests.ok((select count(*) from public.report_links where id = :'id1' and client_id = auth.uid() and created_by = auth.uid()
                  and sections = array['summary', 'weight'] and view_count = 0 and revoked_at is null) = 1, 'the client sees the link row');
select tests.fails_with(format($$select token_hash from public.report_links where id = %L$$, :'id1'), '42501', 'token_hash is not readable');
select tests.fails_with(format($$select snapshot from public.report_links where id = %L$$, :'id1'), '42501', 'the snapshot is not readable through the table');
select tests.fails_with($$insert into public.report_links (client_id, created_by, token_hash, period_from, period_to, expires_at)
                          values (auth.uid(), auth.uid(), 'x', current_date, current_date, now() + interval '1 day')$$, '42501', 'no direct insert');
select tests.fails_with(format($$update public.report_links set revoked_at = null, expires_at = now() + interval '1 year' where id = %L$$, :'id1'), '42501',
  'no direct update (the expiry cannot be stretched)');
select tests.ok((select count(*) from public.report_exports where client_id = auth.uid() and kind = 'link'
                  and sections = array['summary', 'weight'] and generated_by = auth.uid()) = 1, 'the link is in the export journal as kind link');
-- wrong inputs
select tests.fails_with($$select public.create_report_link(auth.uid(), current_date - 7, current_date, array['summary'], 10)$$, '22023', 'only 7 / 14 / 30 days');
select tests.fails_with($$select public.create_report_link(auth.uid(), current_date - 7, current_date, array['summary'], null)$$, '22023', 'no perpetual link');
select tests.fails_with($$select public.create_report_link(auth.uid(), current_date - 7, current_date, array['summary', 'photos'], 14)$$, '22023',
  'photos never go by link');
select tests.fails_with($$select public.create_report_link(auth.uid(), current_date - 7, current_date, array['summary', 'diary'], 14)$$, '22023', 'unknown section');
select tests.fails_with($$select public.create_report_link(auth.uid(), current_date - 400, current_date, array['summary'], 14)$$, '22023', 'period over 366 days');
reset role;

-- ------------------------------------------------ anon opens it by the token: the snapshot only
set role anon;
select public.get_shared_report(:'tok1') as shared \gset
reset role;
select tests.ok((:'shared'::jsonb -> 'report' -> 'summary') is not null and (:'shared'::jsonb -> 'report' -> 'weight') is not null,
  'the shared report has the chosen sections');
select tests.ok(not (:'shared'::jsonb -> 'report' ? 'exercises') and not (:'shared'::jsonb -> 'report' ? 'weeks')
                and not (:'shared'::jsonb -> 'report' ? 'photos') and not (:'shared'::jsonb -> 'report' ? 'package'),
  'sections that were not chosen (and photos) are not in the snapshot');
select tests.ok(:'shared'::jsonb -> 'sections' = '["summary", "weight"]'::jsonb and (:'shared'::jsonb ->> 'expires_at') is not null,
  'sections and the expiry come along');
select tests.ok((:'shared'::jsonb -> 'report' -> 'client' ->> 'full_name') is not null
                and not (:'shared'::jsonb -> 'report' -> 'client' ? 'id')
                and not coalesce(:'shared'::jsonb -> 'report' -> 'trainer' ? 'id', false)
                and position('00000000-0000-0000-0000-00000000269' in :'shared') = 0,
  'the public snapshot carries names, never account ids');
select tests.ok((select view_count = 1 and last_viewed_at is not null from public.report_links where id = :'id1'), 'an opening is counted');
-- the snapshot does not change when new data comes
insert into public.body_measurements (client_id, measured_at, weight_kg, source, created_by) values
  ('00000000-0000-0000-0000-000000002691', now() - interval '1 day', 69.0, 'manual', '00000000-0000-0000-0000-000000002691');
set role anon;
select tests.ok(public.get_shared_report(:'tok1') -> 'report' -> 'weight' = :'shared'::jsonb -> 'report' -> 'weight',
  'new data does not leak into an existing link');
select tests.fails_with($$select public.get_shared_report('AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA')$$, 'P0002', 'a wrong token: «ссылка недействительна»');
select tests.fails_with($$select public.get_shared_report('')$$, 'P0002', 'an empty token: the same error');
select tests.fails_with($$select public.get_shared_report(null)$$, 'P0002', 'a null token: the same error');
select tests.fails_with($$select * from public.report_links$$, '42501', 'anon cannot read the table');
select tests.fails($$select public.create_report_link('00000000-0000-0000-0000-000000002691', current_date - 7, current_date, array['summary'], 14)$$,
  'anon cannot create a link');
reset role;

-- ------------------------------------------------ others cannot create (only the client — open owner question)
select tests.login('00000000-0000-0000-0000-000000002692');
select tests.fails_with($$select public.create_report_link('00000000-0000-0000-0000-000000002691', current_date - 7, current_date, array['summary'], 14)$$, '42501',
  'the active trainer cannot create a link (only the client)');
select tests.ok((select count(*) from public.report_links) = 0, 'the trainer does not see the client''s links');
reset role;
select tests.login('00000000-0000-0000-0000-000000002693');
select tests.fails_with($$select public.create_report_link('00000000-0000-0000-0000-000000002691', current_date - 7, current_date, array['summary'], 14)$$, '42501',
  'the former trainer cannot');
reset role;
select tests.login('00000000-0000-0000-0000-000000002694');
select tests.fails_with($$select public.create_report_link('00000000-0000-0000-0000-000000002691', current_date - 7, current_date, array['summary'], 14)$$, '42501',
  'a stranger cannot create a link to someone else''s report');
select tests.ok((select count(*) from public.report_links) = 0, 'a stranger sees no links');
select tests.fails_with(format($$select public.revoke_report_link(%L)$$, :'id1'), '42501', 'a stranger cannot revoke');
reset role;
select tests.login('00000000-0000-0000-0000-000000002695');
select tests.fails_with($$select public.create_report_link('00000000-0000-0000-0000-000000002691', current_date - 7, current_date, array['summary'], 14)$$, '42501',
  'a trainer without a link cannot');
reset role;

-- ------------------------------------------------ expiry and revocation give the same error
select tests.login('00000000-0000-0000-0000-000000002691');
select public.create_report_link(auth.uid(), current_date - 7, current_date, array['summary', 'exercises', 'weeks', 'package'], 30) as l2 \gset
select :'l2'::jsonb ->> 'token' as tok2, :'l2'::jsonb ->> 'id' as id2 \gset
select public.create_report_link(auth.uid(), current_date - 7, current_date, array['summary'], 7) as l3 \gset
select :'l3'::jsonb ->> 'token' as tok3 \gset
reset role;
set role anon;
select tests.ok(public.get_shared_report(:'tok2') -> 'report' ? 'exercises' and public.get_shared_report(:'tok2') -> 'report' ? 'package',
  'a 30-day link with exercises and the package works');
reset role;
update public.report_links set created_at = now() - interval '30 days', expires_at = now() - interval '1 minute' where id = :'id2';
set role anon;
select tests.fails_with(format($$select public.get_shared_report(%L)$$, :'tok2'), 'P0002', 'an expired link: the same error');
reset role;
select tests.login('00000000-0000-0000-0000-000000002691');
select public.revoke_report_link(:'id1');
select tests.ok((select revoked_at is not null from public.report_links where id = :'id1'), 'the client revokes');
select public.revoke_report_link(:'id1');
select tests.ok(true, 'revoking twice is no error');
reset role;
set role anon;
select tests.fails_with(format($$select public.get_shared_report(%L)$$, :'tok1'), 'P0002', 'a revoked link: the same error');
select tests.ok(public.get_shared_report(:'tok3') ? 'report', 'other links keep working');
reset role;

-- ------------------------------------------------ at most 20 links in force per client
select tests.login('00000000-0000-0000-0000-000000002691');
do $$ begin
  for i in 1..19 loop perform public.create_report_link(auth.uid(), current_date - 7, current_date, array['summary'], 7); end loop;
end $$;
select tests.fails_with($$select public.create_report_link(auth.uid(), current_date - 7, current_date, array['summary'], 7)$$, '22023',
  'the 21st link in force is refused (20 at most)');
reset role;

\echo All report link assertions passed
