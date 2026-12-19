-- DBA-M02 «Анкета клиента» + DBA-M08 weight history (body_measurements).
-- Runs after 010..080. Own fixtures:
--   0901 = client A, active client of trainer 2 through club GEE GYM (club owner 1 is its admin)
--   0902 = client B, former client of trainer 5 (link ended)
--   0903 = client C, never linked
\set ON_ERROR_STOP 1
set client_min_messages = warning;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000000901', 'intake-a@test.local', '{"account_role":"client","full_name":"Анна"}'),
  ('00000000-0000-0000-0000-000000000902', 'intake-b@test.local', '{"account_role":"client","full_name":"Борис"}'),
  ('00000000-0000-0000-0000-000000000903', 'intake-c@test.local', '{"account_role":"client","full_name":"Вера"}');

-- Links: trainer 2 -> A (club GEE GYM, accepted); trainer 5 -> B (accepted, later ended).
select tests.login('00000000-0000-0000-0000-000000000002');
insert into public.trainer_clients (id, trainer_id, client_id, club_id, requested_by)
  values ('a0000000-0000-0000-0000-000000000901', '00000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000901',
          'c0000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002');
reset role;
select tests.login('00000000-0000-0000-0000-000000000005');
insert into public.trainer_clients (id, trainer_id, client_id, requested_by)
  values ('a0000000-0000-0000-0000-000000000902', '00000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-000000000902',
          '00000000-0000-0000-0000-000000000005');
reset role;
select tests.login('00000000-0000-0000-0000-000000000901');
select public.respond_trainer_client('a0000000-0000-0000-0000-000000000901', true);
reset role;
select tests.login('00000000-0000-0000-0000-000000000902');
select public.respond_trainer_client('a0000000-0000-0000-0000-000000000902', true);
reset role;

-- ---------------------------------------------------------------- not filled yet
select tests.login('00000000-0000-0000-0000-000000000002');
select tests.ok(tests.count_rows($$select 1 from public.client_intakes where client_id = '00000000-0000-0000-0000-000000000901'$$) = 0,
  'no questionnaire yet: the trainer gets no row («Анкета не заполнена»)');
reset role;

-- ---------------------------------------------------------------- client A fills it in
select tests.login('00000000-0000-0000-0000-000000000901');
insert into public.client_intakes (client_id, birth_date, height_cm, weight_kg, goal_code, experience_level,
                                   injuries, dietary_notes, workouts_per_week)
  values ('00000000-0000-0000-0000-000000000901', '1995-04-20', 168, 80, 'weight_loss', 'lt_1y',
          'Правое колено после травмы', 'Без лактозы, аллергия на орехи', 3);
select tests.ok(tests.count_rows('select 1 from public.client_intakes') = 1, 'client sees only own questionnaire');
select tests.ok(tests.count_rows('select 1 from public.body_measurements') = 1, 'first weight goes into the history');
select tests.ok((select weight_kg = 80 and source = 'intake' and created_by = auth.uid() from public.body_measurements),
  'history row: 80 kg, source intake, written for the client');

-- Edits without a weight change add nothing; a weight change adds one row.
update public.client_intakes set injuries = 'Правое колено', workouts_per_week = 4
 where client_id = '00000000-0000-0000-0000-000000000901';
select tests.ok(tests.count_rows('select 1 from public.body_measurements') = 1, 'no new history row without a weight change');
update public.client_intakes set weight_kg = 80 where client_id = '00000000-0000-0000-0000-000000000901';
select tests.ok(tests.count_rows('select 1 from public.body_measurements') = 1, 'same weight again adds nothing');
update public.client_intakes set weight_kg = 78 where client_id = '00000000-0000-0000-0000-000000000901';
select tests.ok(tests.count_rows('select 1 from public.body_measurements') = 2, 'weight change adds a history row');
update public.client_intakes set weight_kg = null where client_id = '00000000-0000-0000-0000-000000000901';
select tests.ok(tests.count_rows('select 1 from public.body_measurements') = 2, 'clearing the weight adds nothing');
update public.client_intakes set weight_kg = 78.5 where client_id = '00000000-0000-0000-0000-000000000901';
select tests.ok((select string_agg(weight_kg::text, ',' order by measured_at, created_at, weight_kg) from public.body_measurements)
  in ('80.0,78.0,78.5'), 'history 80 -> 78 -> 78.5');

-- Answer checks.
select tests.fails($$update public.client_intakes set goal_code = 'bulk' where client_id = auth.uid()$$, 'unknown goal refused');
select tests.fails($$update public.client_intakes set experience_level = '10y' where client_id = auth.uid()$$, 'unknown experience refused');
select tests.fails($$update public.client_intakes set workouts_per_week = 0 where client_id = auth.uid()$$, '0 workouts per week refused');
select tests.fails($$update public.client_intakes set workouts_per_week = 8 where client_id = auth.uid()$$, '8 workouts per week refused');
select tests.fails($$update public.client_intakes set height_cm = 400 where client_id = auth.uid()$$, 'height out of range refused');
select tests.fails($$update public.client_intakes set weight_kg = 10 where client_id = auth.uid()$$, 'weight out of range refused');

-- Manual measurements: own only; questionnaire rows only through the trigger; append-only.
insert into public.body_measurements (client_id, weight_kg) values (auth.uid(), 78.2);
select tests.ok(tests.count_rows($$select 1 from public.body_measurements where source = 'manual'$$) = 1, 'client records a manual weight');
select tests.fails($$insert into public.body_measurements (client_id, weight_kg, source) values (auth.uid(), 70, 'intake')$$,
  'client cannot forge questionnaire rows');
select tests.fails($$insert into public.body_measurements (client_id, weight_kg) values ('00000000-0000-0000-0000-000000000903', 70)$$,
  'client cannot write another client''s weight');
select tests.fails($$insert into public.body_measurements (client_id, weight_kg, created_by) values (auth.uid(), 70, '00000000-0000-0000-0000-000000000002')$$,
  'created_by cannot be set by the client');
select tests.fails($$insert into public.body_measurements (client_id, weight_kg, measured_at) values (auth.uid(), 70, now() + interval '3 days')$$,
  'measurement in the future refused');
select tests.fails('update public.body_measurements set weight_kg = 50', 'history cannot be edited by the client');
select tests.fails('delete from public.body_measurements', 'history cannot be deleted by the client');
select tests.ok(tests.count_rows('select 1 from public.body_measurements') = 4, 'history intact: 3 questionnaire rows + 1 manual');
reset role;

-- ---------------------------------------------------------------- client B: filled, then the trainer leaves
select tests.login('00000000-0000-0000-0000-000000000902');
insert into public.client_intakes (client_id, weight_kg, goal_code, workouts_per_week)
  values (auth.uid(), 92, 'definition', 5);
select tests.fails($$insert into public.client_intakes (client_id, weight_kg) values ('00000000-0000-0000-0000-000000000903', 60)$$,
  'client cannot create a questionnaire for someone else');
update public.client_intakes set goal_code = 'muscle_gain' where client_id = '00000000-0000-0000-0000-000000000901';
reset role;
select tests.ok((select goal_code from public.client_intakes where client_id = '00000000-0000-0000-0000-000000000901') = 'weight_loss',
  'client cannot edit another client''s questionnaire');

-- trainer 5 reads B while active ...
select tests.login('00000000-0000-0000-0000-000000000005');
select tests.ok(tests.count_rows($$select 1 from public.client_intakes where client_id = '00000000-0000-0000-0000-000000000902'$$) = 1,
  'active trainer reads the questionnaire');
select tests.ok(tests.count_rows($$select 1 from public.body_measurements where client_id = '00000000-0000-0000-0000-000000000902'$$) = 1,
  'active trainer reads the weight history');
select tests.ok(tests.count_rows($$select 1 from public.client_intakes where client_id = '00000000-0000-0000-0000-000000000901'$$) = 0,
  'trainer does not see another trainer''s client');
reset role;
-- ... and loses access once the link ends.
select tests.login('00000000-0000-0000-0000-000000000902');
select public.end_trainer_client('a0000000-0000-0000-0000-000000000902');
reset role;
select tests.login('00000000-0000-0000-0000-000000000005');
select tests.ok(tests.count_rows($$select 1 from public.client_intakes where client_id = '00000000-0000-0000-0000-000000000902'$$) = 0,
  'former trainer loses the questionnaire');
select tests.ok(tests.count_rows($$select 1 from public.body_measurements where client_id = '00000000-0000-0000-0000-000000000902'$$) = 0,
  'former trainer loses the weight history');
reset role;

-- ---------------------------------------------------------------- trainer 2 (active) on client A
select tests.login('00000000-0000-0000-0000-000000000002');
select tests.ok((select goal_code = 'weight_loss' and experience_level = 'lt_1y' and workouts_per_week = 4
                   and dietary_notes like 'Без лактозы%' and birth_date = '1995-04-20'
                   from public.client_intakes where client_id = '00000000-0000-0000-0000-000000000901'),
  'trainer reads every answer');
select tests.ok(tests.count_rows($$select 1 from public.body_measurements where client_id = '00000000-0000-0000-0000-000000000901'$$) = 4,
  'trainer reads the whole weight history');
update public.client_intakes set weight_kg = 60 where client_id = '00000000-0000-0000-0000-000000000901';
select tests.fails($$insert into public.client_intakes (client_id, weight_kg) values ('00000000-0000-0000-0000-000000000903', 60)$$,
  'trainer cannot create a questionnaire');
select tests.fails($$insert into public.body_measurements (client_id, weight_kg) values ('00000000-0000-0000-0000-000000000901', 60)$$,
  'trainer cannot add measurements');
reset role;
select tests.ok((select weight_kg from public.client_intakes where client_id = '00000000-0000-0000-0000-000000000901') = 78.5,
  'trainer cannot edit the questionnaire');

-- ---------------------------------------------------------------- club admin, outsiders, anon
select tests.login('00000000-0000-0000-0000-000000000001');
select tests.ok(tests.count_rows($$select 1 from public.trainer_clients where client_id = '00000000-0000-0000-0000-000000000901'$$) = 1,
  'club admin sees the club relationship ...');
select tests.ok(tests.count_rows($$select 1 from public.client_intakes where client_id = '00000000-0000-0000-0000-000000000901'$$) = 0,
  '... but not the questionnaire');
select tests.ok(tests.count_rows($$select 1 from public.body_measurements where client_id = '00000000-0000-0000-0000-000000000901'$$) = 0,
  '... nor the weight history');
reset role;

select tests.login('00000000-0000-0000-0000-000000000903');
select tests.ok(tests.count_rows('select 1 from public.client_intakes') = 0, 'unrelated client sees no questionnaires');
select tests.ok(tests.count_rows('select 1 from public.body_measurements') = 0, 'unrelated client sees no weights');
reset role;

set role anon;
select tests.fails('select * from public.body_measurements', 'anon cannot read weights');
select tests.fails('select * from public.client_intakes', 'anon cannot read questionnaires');
reset role;

-- Service role (backend) writes bypass RLS and still feed the history.
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
set role service_role;
update public.client_intakes set weight_kg = 77 where client_id = '00000000-0000-0000-0000-000000000901';
reset role;
select set_config('request.jwt.claims', '', false);
select tests.ok((select count(*) from public.body_measurements where client_id = '00000000-0000-0000-0000-000000000901') = 5
  and exists (select 1 from public.body_measurements where client_id = '00000000-0000-0000-0000-000000000901' and weight_kg = 77 and created_by is null),
  'service-role weight change is recorded too');

-- ---------------------------------------------------------------- правка 3: answers by block
select tests.login('00000000-0000-0000-0000-000000000901');
update public.client_intakes
   set answers = '{"medical":{"chronic_any":"no","heart":"no","pressure":"high","medications_any":"yes","medications":"Эналаприл"},
                   "contacts":{"phone":"+7 900 000-00-00"}}'::jsonb,
       goal_code = 'health'
 where client_id = auth.uid();
select tests.ok((select answers #>> '{medical,pressure}' = 'high' and goal_code = 'health'
                   from public.client_intakes where client_id = auth.uid()),
  'client saves answers by block and the goal «Здоровье»');
select tests.fails($$update public.client_intakes set answers = '[1,2]'::jsonb where client_id = auth.uid()$$, 'answers must be an object');
select tests.fails($$update public.client_intakes set answers = '{"hack":{}}'::jsonb where client_id = auth.uid()$$, 'unknown block refused');
select tests.fails($$update public.client_intakes set answers = jsonb_build_object('main', jsonb_build_object('motivation', repeat('x', 40000))) where client_id = auth.uid()$$,
  'oversized answers refused');
select tests.ok(tests.count_rows('select 1 from public.body_measurements where client_id = auth.uid()') = 5,
  'saving answers adds no weight history row');
reset role;

select tests.login('00000000-0000-0000-0000-000000000002');
select tests.ok((select answers #>> '{medical,medications}' = 'Эналаприл'
                   from public.client_intakes where client_id = '00000000-0000-0000-0000-000000000901'),
  'active trainer reads the medical block');
reset role;
select tests.login('00000000-0000-0000-0000-000000000903');
select tests.ok(tests.count_rows($$select 1 from public.client_intakes where answers ? 'medical'$$) = 0,
  'unrelated client does not see the medical block');
reset role;

\echo 'All client questionnaire / weight history assertions passed'
