-- DBA-M06 task 3 (owner-approved 2026-12-17): the trainer edits an ASSIGNED
-- workout in place (migration 20261218090000, update_assigned_session).
-- Own fixtures:
--   1761 = trainer (active link to 1762); 1762 = client;
--   1763 = another trainer (no link, owns a private exercise);
--   1764 = former trainer of 1762 (link accepted, then ended).
\set ON_ERROR_STOP 1
set client_min_messages = warning;

create or replace function tests.fails_with(p_sql text, p_state text, p_msg text) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlstate <> p_state then
      raise exception 'WRONG ERROR for %: expected %, got % (%)', p_msg, p_state, sqlstate, sqlerrm;
    end if;
    return;
  end;
  raise exception 'EXPECTED FAILURE DID NOT HAPPEN: % (%)', p_msg, p_sql;
end $$;
grant execute on function tests.fails_with(text, text, text) to anon, authenticated;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000001761', 'edit-trainer@test.local', '{"account_role":"trainer","full_name":"Тренер Правки"}'),
  ('00000000-0000-0000-0000-000000001762', 'edit-client@test.local',  '{"account_role":"client","full_name":"Клиент Правки"}'),
  ('00000000-0000-0000-0000-000000001763', 'edit-other@test.local',   '{"account_role":"trainer","full_name":"Чужой Тренер"}'),
  ('00000000-0000-0000-0000-000000001764', 'edit-former@test.local',  '{"account_role":"trainer","full_name":"Бывший Тренер"}');
-- Fixture trainers are verified (round 3 stage 1, migration 20261220090000; tested in 220).
update public.profiles set trainer_verified_at = now() where account_role = 'trainer' and trainer_verified_at is null;

-- Links: 1761 active, 1764 former.
select tests.login('00000000-0000-0000-0000-000000001761');
insert into public.trainer_clients (trainer_id, client_id, requested_by) values
  ('00000000-0000-0000-0000-000000001761', '00000000-0000-0000-0000-000000001762', '00000000-0000-0000-0000-000000001761');
reset role;
select tests.login('00000000-0000-0000-0000-000000001764');
insert into public.trainer_clients (trainer_id, client_id, requested_by) values
  ('00000000-0000-0000-0000-000000001764', '00000000-0000-0000-0000-000000001762', '00000000-0000-0000-0000-000000001764');
reset role;
select tests.login('00000000-0000-0000-0000-000000001762');
select public.respond_trainer_client(id, true) from public.trainer_clients where client_id = auth.uid();
reset role;
select tests.login('00000000-0000-0000-0000-000000001764');
select public.end_trainer_client((select id from public.trainer_clients where trainer_id = auth.uid() and status = 'active'));
reset role;

-- Catalogue exercises: three of the trainer's own + one private to the other trainer.
select tests.login('00000000-0000-0000-0000-000000001763');
insert into public.exercises (id, name) values ('00000000-0000-0000-0000-00000001763e', 'Чужое упражнение');
reset role;
select tests.login('00000000-0000-0000-0000-000000001761');
insert into public.exercises (id, name) values
  ('00000000-0000-0000-0000-00000001761a', 'Сгибание рук со штангой'),
  ('00000000-0000-0000-0000-00000001761b', 'Французский жим'),
  ('00000000-0000-0000-0000-00000001761c', 'Молотки');
insert into public.workout_templates (id, title) values ('00000000-0000-0000-0000-0000000176a1', 'TEST ARms day');
insert into public.workout_template_exercises (template_id, exercise_id, position, target_sets, target_reps, target_weight_kg) values
  ('00000000-0000-0000-0000-0000000176a1', '00000000-0000-0000-0000-00000001761a', 1, 3, 10, 30),
  ('00000000-0000-0000-0000-0000000176a1', '00000000-0000-0000-0000-00000001761b', 2, 3, 12, 20);
select public.create_session_from_template('00000000-0000-0000-0000-0000000176a1',
  '00000000-0000-0000-0000-000000001762', current_date + 2) as sid \gset
select public.create_session_from_template('00000000-0000-0000-0000-0000000176a1',
  '00000000-0000-0000-0000-000000001762', current_date + 3) as sid_done \gset
select public.create_session_from_template('00000000-0000-0000-0000-0000000176a1',
  '00000000-0000-0000-0000-000000001762', current_date + 4) as sid_started \gset
select public.create_session_from_template('00000000-0000-0000-0000-0000000176a1',
  '00000000-0000-0000-0000-000000001762', current_date + 5) as sid_set \gset
reset role;
update public.workout_sessions set status = 'completed' where id = :'sid_done';
update public.workout_sessions set status = 'in_progress' where id = :'sid_started';
update public.session_sets set is_completed = true, reps = 10, weight_kg = 30
 where id = (select st.id from public.session_sets st join public.session_exercises se on se.id = st.session_exercise_id
              where se.session_id = :'sid_set' order by se.position, st.set_number limit 1);

select count(*) as sessions_before from public.workout_sessions where client_id = '00000000-0000-0000-0000-000000001762' \gset

-- ------------------------------------------------ the trainer adds an exercise
select tests.login('00000000-0000-0000-0000-000000001761');
select public.update_assigned_session(:'sid', 'TEST ARms day — правка', current_date + 6, '[
  {"exercise_id":"00000000-0000-0000-0000-00000001761a","sets":4,"reps":10,"weight_kg":32.5,"notes":"отдых 90 сек"},
  {"exercise_id":"00000000-0000-0000-0000-00000001761b","sets":3,"reps":12,"weight_kg":20},
  {"exercise_id":"00000000-0000-0000-0000-00000001761c","sets":2,"reps":15,"weight_kg":null}
]'::jsonb) as res \gset
select tests.ok((:'res'::jsonb ->> 'session_id')::uuid = :'sid'::uuid, 'the same session id is returned');
select tests.ok((:'res'::jsonb ->> 'exercises')::int = 3, 'three exercises saved');
select tests.ok((select title from public.workout_sessions where id = :'sid') = 'TEST ARms day — правка', 'title updated');
select tests.ok((select scheduled_on from public.workout_sessions where id = :'sid') = current_date + 6, 'date updated');
select tests.ok((select status from public.workout_sessions where id = :'sid') = 'planned', 'still planned');
select tests.ok((select count(*) from public.session_exercises where session_id = :'sid') = 3, 'exercise added (2 -> 3)');
select tests.ok((select string_agg(name, '|' order by position) from public.session_exercises where session_id = :'sid')
  = 'Сгибание рук со штангой|Французский жим|Молотки', 'names snapshotted from the catalogue, in order');
select tests.ok((select count(*) from public.session_sets st join public.session_exercises se on se.id = st.session_exercise_id
                  where se.session_id = :'sid' and se.position = 1) = 4, 'sets count follows the editor (3 -> 4)');
select tests.ok((select bool_and(st.target_weight_kg = 32.5 and st.target_reps = 10) from public.session_sets st
                   join public.session_exercises se on se.id = st.session_exercise_id
                  where se.session_id = :'sid' and se.position = 1), 'reps and weight on every set');
select tests.ok((select notes from public.session_exercises where session_id = :'sid' and position = 1) = 'отдых 90 сек', 'notes kept');
select tests.ok((select count(*) from public.workout_template_exercises
                  where template_id = '00000000-0000-0000-0000-0000000176a1') = 2, 'the template is not changed (snapshot)');
reset role;
select tests.ok((select count(*) from public.workout_sessions where client_id = '00000000-0000-0000-0000-000000001762') = :sessions_before,
  'no copy: the client has the same number of sessions');

-- ------------------------------------------------ the client sees the update
select tests.login('00000000-0000-0000-0000-000000001762');
select tests.ok((select count(*) from public.session_exercises where session_id = :'sid') = 3, 'client sees 3 exercises');
select tests.ok((select title from public.workout_sessions where id = :'sid') = 'TEST ARms day — правка', 'client sees the new title');
select tests.ok(exists (select 1 from public.session_exercises where session_id = :'sid' and name = 'Молотки'),
  'client sees the added exercise');
select tests.fails_with(format($$select public.update_assigned_session(%L, 'x', null, '[{"exercise_id":"00000000-0000-0000-0000-00000001761a"}]')$$, :'sid'),
  '42501', 'the client cannot edit the workout via the RPC');
reset role;

-- ------------------------------------------------ other callers
select tests.login('00000000-0000-0000-0000-000000001763');
select tests.fails_with(format($$select public.update_assigned_session(%L, 'x', null, '[{"exercise_id":"00000000-0000-0000-0000-00000001763e"}]')$$, :'sid'),
  '42501', 'another trainer cannot edit');
reset role;
select tests.login('00000000-0000-0000-0000-000000001764');
select tests.fails_with(format($$select public.update_assigned_session(%L, 'x', null, '[{"exercise_id":"00000000-0000-0000-0000-00000001761a"}]')$$, :'sid'),
  '42501', 'a former trainer cannot edit');
reset role;
set role anon;
select tests.fails($$select public.update_assigned_session('00000000-0000-0000-0000-000000000000', 'x', null, '[]')$$,
  'anon cannot call the RPC');
reset role;

-- ------------------------------------------------ started / finished workouts are not rewritten
select tests.login('00000000-0000-0000-0000-000000001761');
select tests.fails_with(format($$select public.update_assigned_session(%L, 'x', null, '[{"exercise_id":"00000000-0000-0000-0000-00000001761a"}]')$$, :'sid_done'),
  '55000', 'a completed workout cannot be edited');
select tests.fails_with(format($$select public.update_assigned_session(%L, 'x', null, '[{"exercise_id":"00000000-0000-0000-0000-00000001761a"}]')$$, :'sid_started'),
  '55000', 'an in-progress workout cannot be edited');
select tests.fails_with(format($$select public.update_assigned_session(%L, 'x', null, '[{"exercise_id":"00000000-0000-0000-0000-00000001761a"}]')$$, :'sid_set'),
  '55000', 'a workout with a completed set cannot be edited');
select tests.ok((select count(*) from public.session_sets st join public.session_exercises se on se.id = st.session_exercise_id
                  where se.session_id = :'sid_set' and st.is_completed) = 1, 'the client''s logged set is kept');

-- ------------------------------------------------ bad payloads
select tests.fails_with(format($$select public.update_assigned_session(%L, 'x', null, '[]')$$, :'sid'), '22023', 'no exercises');
select tests.fails_with(format($$select public.update_assigned_session(%L, '  ', null, '[{"exercise_id":"00000000-0000-0000-0000-00000001761a"}]')$$, :'sid'),
  '22023', 'empty title');
select tests.fails_with(format($$select public.update_assigned_session(%L, 'x', null, %L)$$, :'sid',
  (select jsonb_agg(jsonb_build_object('exercise_id', '00000000-0000-0000-0000-00000001761a')) from generate_series(1, 51))),
  '22023', 'more than 50 exercises');
select tests.fails_with(format($$select public.update_assigned_session(%L, 'x', null, '[{"exercise_id":"00000000-0000-0000-0000-00000001761a","sets":0}]')$$, :'sid'),
  '22023', 'sets 0');
select tests.fails_with(format($$select public.update_assigned_session(%L, 'x', null, '[{"exercise_id":"00000000-0000-0000-0000-00000001761a","weight_kg":1001}]')$$, :'sid'),
  '22023', 'weight over 1000');
select tests.fails_with(format($$select public.update_assigned_session(%L, 'x', null, '[{"exercise_id":"00000000-0000-0000-0000-00000001763e"}]')$$, :'sid'),
  'P0002', 'an exercise the trainer cannot see');
select tests.fails_with(format($$select public.update_assigned_session(%L, 'x', null, '[{"name":"Свободный текст"}]')$$, :'sid'),
  'P0002', 'a hand-typed exercise is refused');
-- A failed call leaves the workout as it was (one transaction).
select tests.ok((select count(*) from public.session_exercises where session_id = :'sid') = 3, 'failed edits change nothing');
reset role;

-- ------------------------------------------------ a row whose catalogue exercise was deleted stays by name
update public.session_exercises set exercise_id = null where session_id = :'sid' and position = 3;
select tests.login('00000000-0000-0000-0000-000000001761');
select public.update_assigned_session(:'sid', 'TEST ARms day — правка', current_date + 6, '[
  {"name":"Молотки","sets":3,"reps":12},
  {"exercise_id":"00000000-0000-0000-0000-00000001761a","sets":4,"reps":10,"weight_kg":32.5}
]'::jsonb);
select tests.ok((select string_agg(coalesce(exercise_id::text, 'null') || ':' || name, '|' order by position)
                   from public.session_exercises where session_id = :'sid')
  = 'null:Молотки|00000000-0000-0000-0000-00000001761a:Сгибание рук со штангой', 'kept-by-name row and reorder');
reset role;

\echo 'All assigned-workout edit assertions passed'
