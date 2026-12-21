-- End-to-end RLS and flow tests (run by scripts/validate-sql.sh on a local
-- cluster with supabase_shim.sql). Every assertion raises on failure.
\set ON_ERROR_STOP 1
set client_min_messages = warning;

-- ---------------------------------------------------------------- helpers
create schema tests;
grant usage on schema tests to anon, authenticated;

create function tests.login(p_uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, false);
  perform set_config('role', 'authenticated', false);
end $$;

create function tests.ok(p_cond boolean, p_msg text) returns void language plpgsql as $$
begin
  if p_cond is distinct from true then raise exception 'ASSERTION FAILED: %', p_msg; end if;
end $$;

create function tests.fails(p_sql text, p_msg text) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    return;
  end;
  raise exception 'EXPECTED FAILURE DID NOT HAPPEN: % (%)', p_msg, p_sql;
end $$;

-- Number of rows the statement affects/returns under the current role.
create function tests.count_rows(p_sql text) returns bigint language plpgsql as $$
declare n bigint;
begin
  execute 'select count(*) from (' || p_sql || ') q' into n;
  return n;
end $$;
grant execute on all functions in schema tests to anon, authenticated;

-- ---------------------------------------------------------------- users
-- 1 = club owner, 2 = trainer, 3 = client, 4 = other client, 5 = other trainer, 6 = outsider client
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000000001', 'club@test.local',     '{"account_role":"club","full_name":"GEE GYM"}'),
  ('00000000-0000-0000-0000-000000000002', 'trainer@test.local',  '{"account_role":"trainer","full_name":"Данил"}'),
  ('00000000-0000-0000-0000-000000000003', 'client@test.local',   '{"account_role":"client","full_name":"Алексей"}'),
  ('00000000-0000-0000-0000-000000000004', 'client2@test.local',  '{"account_role":"client","full_name":"Мария"}'),
  ('00000000-0000-0000-0000-000000000005', 'trainer2@test.local', '{"account_role":"trainer","full_name":"Марк"}'),
  ('00000000-0000-0000-0000-000000000006', 'outsider@test.local', '{"account_role":"bogus"}');

select tests.ok((select count(*) from public.profiles) = 6, 'auth trigger provisions profiles');
select tests.ok((select account_role from public.profiles where id = '00000000-0000-0000-0000-000000000001') = 'club', 'role from metadata');
select tests.ok((select account_role from public.profiles where id = '00000000-0000-0000-0000-000000000006') = 'client', 'invalid role falls back to client');
select tests.ok((select full_name from public.profiles where id = '00000000-0000-0000-0000-000000000002') = 'Данил', 'full_name from metadata');
-- Trainers in these flows are verified (round 3 stage 1, migration 20261220090000; tested in 220).
update public.profiles set trainer_verified_at = now()
 where id in ('00000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000005');

-- ---------------------------------------------------------------- anon
set role anon;
select tests.fails('select * from public.profiles', 'anon cannot read profiles');
select tests.fails('select * from public.messages', 'anon cannot read messages');
select tests.fails('select public.get_unread_counts()', 'anon cannot call RPCs');
reset role;

-- ---------------------------------------------------------------- clubs
select tests.login('00000000-0000-0000-0000-000000000002');
select tests.fails($$insert into public.clubs (name) values ('Trainer Club')$$, 'trainer cannot create a club');
reset role;

select tests.login('00000000-0000-0000-0000-000000000001');
insert into public.clubs (id, name, slug, city, country)
  values ('c0000000-0000-0000-0000-000000000001', 'GEE GYM', 'gee-gym', 'Hallandale Beach', 'США');
select tests.ok(private.is_club_admin('c0000000-0000-0000-0000-000000000001'), 'creator becomes owner');
-- DBA-M19-1 (20261221100000): a club invites only once a platform admin verified it.
reset role;
update public.clubs set verified_at = now() where id = 'c0000000-0000-0000-0000-000000000001';
select tests.login('00000000-0000-0000-0000-000000000001');
-- invite trainer 2
insert into public.club_memberships (club_id, user_id, role, status, invited_by)
  values ('c0000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002', 'trainer', 'invited', '00000000-0000-0000-0000-000000000001');
select tests.fails($$insert into public.club_memberships (club_id, user_id, role, status, invited_by)
  values ('c0000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000003', 'trainer', 'invited', '00000000-0000-0000-0000-000000000001')$$,
  'role must match account role');
select tests.fails($$update public.club_memberships set status = 'active' where user_id = '00000000-0000-0000-0000-000000000002'$$,
  'direct UPDATE of memberships is not granted (use RPCs)');
reset role;

select tests.login('00000000-0000-0000-0000-000000000005');
select tests.ok(tests.count_rows($$select 1 from public.club_memberships where status = 'invited'$$) = 0,
  'other users cannot see invitations');
select tests.fails($$select public.respond_club_membership((select id from public.club_memberships limit 1), true)$$,
  'other trainer cannot accept someone else''s invite');
reset role;

select tests.login('00000000-0000-0000-0000-000000000002');
select public.respond_club_membership(id, true) from public.club_memberships where user_id = '00000000-0000-0000-0000-000000000002';
select tests.ok(private.is_club_member('c0000000-0000-0000-0000-000000000001'), 'trainer accepted club invite');
update public.clubs set name = 'Hijack';
select tests.ok((select name from public.clubs limit 1) = 'GEE GYM', 'non-admin club update is a no-op');
reset role;

-- ---------------------------------------------------------------- trainer-client
select tests.login('00000000-0000-0000-0000-000000000002');
insert into public.trainer_clients (id, trainer_id, client_id, club_id, requested_by)
  values ('a0000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000003',
          'c0000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002');
select tests.fails($$insert into public.trainer_clients (trainer_id, client_id, requested_by, status)
  values ('00000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000002', 'active')$$,
  'cannot self-activate a relationship');
select tests.fails($$select public.respond_trainer_client('a0000000-0000-0000-0000-000000000001', true)$$,
  'requester cannot accept own request');
select tests.ok(not private.is_trainer_of('00000000-0000-0000-0000-000000000003'), 'pending link grants nothing');
reset role;

select tests.login('00000000-0000-0000-0000-000000000003');
select public.respond_trainer_client('a0000000-0000-0000-0000-000000000001', true);
reset role;
select tests.login('00000000-0000-0000-0000-000000000002');
select tests.ok(private.is_trainer_of('00000000-0000-0000-0000-000000000003'), 'client accepted trainer');
reset role;

-- club owner sees the relationship of its club; trainer 5 does not
select tests.login('00000000-0000-0000-0000-000000000001');
select tests.ok(tests.count_rows('select 1 from public.trainer_clients') = 1, 'club admin sees club relationships');
reset role;
select tests.login('00000000-0000-0000-0000-000000000005');
select tests.ok(tests.count_rows('select 1 from public.trainer_clients') = 0, 'unrelated trainer sees no relationships');
select tests.ok(tests.count_rows($$select 1 from public.profiles where account_role = 'client'$$) = 0,
  'unrelated trainer cannot see client profiles');
reset role;

-- ---------------------------------------------------------------- profiles / onboarding
select tests.login('00000000-0000-0000-0000-000000000003');
update public.profiles set full_name = 'Алексей П.', onboarding_completed_at = now() where id = '00000000-0000-0000-0000-000000000003';
select tests.fails($$update public.profiles set account_role = 'trainer' where id = '00000000-0000-0000-0000-000000000003'$$,
  'role locked after onboarding');
update public.profiles set full_name = 'hacked' where id = '00000000-0000-0000-0000-000000000004';
insert into public.client_intakes (client_id, height_cm, weight_kg, target_weight_kg, goal, injuries)
  values ('00000000-0000-0000-0000-000000000003', 178, 86, 78, 'Снизить вес', 'колено слева');
select tests.ok(tests.count_rows($$select 1 from public.profiles where account_role = 'client'$$) = 1,
  'client sees only own client profile');
reset role;
select tests.ok((select full_name from public.profiles where id = '00000000-0000-0000-0000-000000000004') = 'Мария', 'cannot edit others'' profile');

select tests.login('00000000-0000-0000-0000-000000000002');
select tests.ok(tests.count_rows('select 1 from public.client_intakes') = 1, 'trainer reads client intake');
reset role;

-- ---------------------------------------------------------------- chat + voice
select tests.login('00000000-0000-0000-0000-000000000004');
select tests.fails($$select public.start_direct_conversation('00000000-0000-0000-0000-000000000002')$$,
  'unrelated client cannot start a chat with trainer');
reset role;

select tests.login('00000000-0000-0000-0000-000000000002');
select public.start_direct_conversation('00000000-0000-0000-0000-000000000003') as conv \gset
select tests.ok(public.start_direct_conversation('00000000-0000-0000-0000-000000000003') = :'conv', 'direct conversation is unique per pair');
insert into public.messages (conversation_id, kind, body) values (:'conv', 'text', 'Привет! Как самочувствие?');
select tests.fails(format($$insert into public.messages (conversation_id, kind, body) values (%L, 'text', '   ')$$, :'conv'),
  'empty text rejected');

-- Voice: upload must target <conversation>/<sender>/...
select tests.fails(format($$insert into storage.objects (bucket_id, name) values ('voice-messages', %L)$$,
  :'conv' || '/00000000-0000-0000-0000-000000000003/spoof.webm'), 'cannot upload into another user''s folder');
select tests.fails($$insert into storage.objects (bucket_id, name) values ('voice-messages', 'not-a-uuid/00000000-0000-0000-0000-000000000002/a.webm')$$,
  'cannot upload outside a conversation');
insert into storage.objects (bucket_id, name, owner_id)
  values ('voice-messages', :'conv' || '/00000000-0000-0000-0000-000000000002/v1.webm', '00000000-0000-0000-0000-000000000002');
select tests.fails(format($$insert into public.messages (conversation_id, kind, voice_storage_path, voice_duration_ms, voice_mime_type, voice_size_bytes)
  values (%L, 'voice', %L, 5000, 'audio/webm', 40000)$$, :'conv', :'conv' || '/00000000-0000-0000-0000-000000000002/missing.webm'),
  'voice message requires an uploaded object');
select tests.fails(format($$insert into public.messages (conversation_id, kind, voice_storage_path, voice_duration_ms, voice_mime_type, voice_size_bytes)
  values (%L, 'voice', %L, 5000, 'video/mp4', 40000)$$, :'conv', :'conv' || '/00000000-0000-0000-0000-000000000002/v1.webm'),
  'voice mime type must be audio');
select tests.fails(format($$insert into public.messages (conversation_id, kind, voice_storage_path, voice_duration_ms, voice_mime_type, voice_size_bytes, transcript_status)
  values (%L, 'voice', %L, 5000, 'audio/webm', 40000, 'completed')$$, :'conv', :'conv' || '/00000000-0000-0000-0000-000000000002/v1.webm'),
  'clients cannot claim a completed transcript');
insert into public.messages (conversation_id, kind, voice_storage_path, voice_duration_ms, voice_mime_type, voice_size_bytes, voice_waveform, transcript_status)
  values (:'conv', 'voice', :'conv' || '/00000000-0000-0000-0000-000000000002/v1.webm', 5300, 'audio/webm', 41234, '{1,5,9,4}', 'pending');
select tests.ok(tests.count_rows($$select 1 from public.messages where kind = 'voice' and sender_id = auth.uid()$$) = 1, 'voice message stored');
select tests.fails($$insert into public.messages (conversation_id, kind, body) values (gen_random_uuid(), 'text', 'x')$$,
  'cannot post into a conversation you are not part of');
reset role;

-- recipient: unread counts, can read + "play" (select storage object), mark read
select tests.login('00000000-0000-0000-0000-000000000003');
select tests.ok((select unread_count from public.get_unread_counts() where conversation_id = :'conv') = 2, 'client has 2 unread');
select tests.ok((select unread_voice_count from public.get_unread_counts() where conversation_id = :'conv') = 1, 'client has 1 unread voice');
select tests.ok(tests.count_rows($$select 1 from storage.objects where bucket_id = 'voice-messages'$$) = 1, 'participant can read voice object');
select public.mark_conversation_read(:'conv');
select tests.ok((select unread_count from public.get_unread_counts() where conversation_id = :'conv') = 0, 'read state cleared');
insert into public.messages (conversation_id, kind, body) values (:'conv', 'text', 'Отлично, спасибо!');
reset role;

select tests.login('00000000-0000-0000-0000-000000000002');
select tests.ok((select unread_count from public.get_unread_counts() where conversation_id = :'conv') = 1, 'trainer sees client reply as unread');
reset role;

select tests.login('00000000-0000-0000-0000-000000000004');
select tests.ok(tests.count_rows('select 1 from public.messages') = 0, 'outsider sees no messages');
select tests.ok(tests.count_rows('select 1 from public.conversations') = 0, 'outsider sees no conversations');
select tests.ok(tests.count_rows($$select 1 from storage.objects where bucket_id = 'voice-messages'$$) = 0, 'outsider cannot read voice files');
select tests.fails(format($$select public.mark_conversation_read(%L)$$, :'conv'), 'outsider cannot mark read');
reset role;

-- service role writes transcripts
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
set role service_role;
update public.messages set transcript = 'Привет, это голосовое', transcript_status = 'completed', transcript_language = 'ru' where kind = 'voice';
reset role;
select tests.ok((select transcript_status from public.messages where kind = 'voice') = 'completed', 'backend can store transcript');
select tests.ok((select count(*) from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'messages') = 1, 'messages in realtime publication');
select tests.ok((select not public from storage.buckets where id = 'voice-messages'), 'voice bucket is private');

-- sender soft-deletes
select tests.login('00000000-0000-0000-0000-000000000003');
select tests.fails($$select public.delete_message((select id from public.messages where kind = 'voice'))$$, 'cannot delete others'' messages');
reset role;
select tests.login('00000000-0000-0000-0000-000000000002');
select public.delete_message(id) from public.messages where kind = 'voice';
select tests.ok((select deleted_at is not null and transcript is null from public.messages where kind = 'voice'), 'voice message soft-deleted');
reset role;

-- ---------------------------------------------------------------- KBJU
select tests.login('00000000-0000-0000-0000-000000000002');
insert into public.nutrition_plans (id, client_id, trainer_id, title, status, effective_from)
  values ('b0000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000002',
          'Сушка, этап 1', 'active', current_date - 7);
insert into public.nutrition_daily_targets (plan_id, day_of_week, calories, protein_g, fat_g, carbs_g)
  values ('b0000000-0000-0000-0000-000000000001', null, 2200, 170, 70, 220),
         ('b0000000-0000-0000-0000-000000000001', extract(isodow from current_date)::smallint, 2400, 170, 70, 270);
select tests.fails($$insert into public.nutrition_daily_targets (plan_id, day_of_week, calories, protein_g, fat_g, carbs_g)
  values ('b0000000-0000-0000-0000-000000000001', null, 2000, 150, 60, 200)$$, 'one default target per plan');
select tests.fails($$insert into public.nutrition_plans (client_id, trainer_id, title, status, effective_from)
  values ('00000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000002', 'Overlap', 'active', current_date)$$,
  'no overlapping active plans');
select tests.fails($$insert into public.nutrition_plans (client_id, trainer_id, title, effective_from)
  values ('00000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000002', 'Not my client', current_date)$$,
  'trainer cannot create plans for non-clients');
insert into public.nutrition_plans (client_id, trainer_id, title, status, effective_from)
  values ('00000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000002', 'Черновик', 'draft', current_date + 30);
reset role;

select tests.login('00000000-0000-0000-0000-000000000003');
select tests.ok(tests.count_rows('select 1 from public.nutrition_plans') = 1, 'client sees active plan, not drafts');
select tests.fails($$insert into public.nutrition_plans (client_id, trainer_id, title, effective_from)
  values ('00000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000003', 'Self', current_date)$$,
  'client cannot author plans');
update public.nutrition_daily_targets set calories = 5000;
insert into public.meal_entries (plan_id, eaten_on, meal_type, food_id, name, quantity_g, calories, protein_g, fat_g, carbs_g)
  select 'b0000000-0000-0000-0000-000000000001', current_date, 'lunch', id, name, 200, 330, 62, 7.2, 0
    from public.foods where name = 'Куриная грудка (варёная)';
insert into public.meal_entries (eaten_on, meal_type, name, calories, protein_g, fat_g, carbs_g)
  values (current_date, 'breakfast', 'Овсянка', 176, 6, 3.4, 30);
select tests.ok((select target_calories from public.get_daily_nutrition('00000000-0000-0000-0000-000000000003', current_date)) = 2400,
  'weekday override target wins; client cannot edit targets');
select tests.ok((select eaten_calories from public.get_daily_nutrition('00000000-0000-0000-0000-000000000003', current_date)) = 506,
  'eaten calories summed');
select tests.ok((select target_calories from public.get_daily_nutrition('00000000-0000-0000-0000-000000000003', current_date + 1)) = 2200,
  'default target on other days');
reset role;

select tests.login('00000000-0000-0000-0000-000000000002');
select tests.ok(tests.count_rows('select 1 from public.meal_entries') = 2, 'trainer reads client food diary');
update public.meal_entries set calories = 1;
reset role;
select tests.ok((select sum(calories) from public.meal_entries) = 506, 'trainer cannot edit the diary');

select tests.login('00000000-0000-0000-0000-000000000005');
select tests.ok(tests.count_rows('select 1 from public.meal_entries') = 0, 'unrelated trainer sees no diary');
select tests.ok(tests.count_rows('select 1 from public.nutrition_plans') = 0, 'unrelated trainer sees no plans');
select tests.ok((select entries_count from public.get_daily_nutrition('00000000-0000-0000-0000-000000000003', current_date)) = 0,
  'summary RPC respects RLS');
reset role;

select tests.login('00000000-0000-0000-0000-000000000001');
select tests.ok(tests.count_rows('select 1 from public.meal_entries') = 0, 'club admin sees no diary');
reset role;

-- ---------------------------------------------------------------- workouts
select tests.login('00000000-0000-0000-0000-000000000002');
insert into public.workout_templates (id, title) values ('d0000000-0000-0000-0000-000000000001', 'Тренировка ног');
insert into public.workout_template_exercises (template_id, exercise_id, position, target_sets, target_reps, target_weight_kg)
  select 'd0000000-0000-0000-0000-000000000001', id, 1, 4, 10, 60 from public.exercises where name = 'Приседания со штангой';
insert into public.workout_template_exercises (template_id, exercise_id, position, target_sets, target_reps, target_weight_kg)
  select 'd0000000-0000-0000-0000-000000000001', id, 2, 3, 12, 120 from public.exercises where name = 'Жим ногами';
select public.create_session_from_template('d0000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000003', current_date) as sess \gset
select tests.ok(tests.count_rows('select 1 from public.session_sets') = 7, 'template expanded into 7 planned sets');
select tests.fails($$select public.create_session_from_template('d0000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000004')$$,
  'trainer cannot assign workouts to non-clients');
reset role;

select tests.login('00000000-0000-0000-0000-000000000005');
select tests.ok(tests.count_rows('select 1 from public.workout_templates') = 0, 'templates are private to their owner');
select tests.fails($$select public.create_session_from_template('d0000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000003')$$,
  'cannot use someone else''s template');
reset role;

select tests.login('00000000-0000-0000-0000-000000000003');
update public.workout_sessions set status = 'in_progress' where id = :'sess';
update public.session_sets set reps = 10, weight_kg = 60, rpe = 7.5, is_completed = true
  where session_exercise_id in (select id from public.session_exercises where session_id = :'sess' and position = 1);
select tests.fails($$update public.session_sets set rpe = 7.3$$, 'RPE must be in 0.5 steps');
select tests.fails($$update public.session_sets set rpe = 11$$, 'RPE <= 10');
update public.workout_sessions set status = 'completed', perceived_effort = 8, client_notes = 'Колено ок' where id = :'sess';
select tests.ok((select started_at is not null and completed_at is not null from public.workout_sessions where id = :'sess'), 'completion timestamps set');
select tests.ok((select count(*) from public.session_sets where completed_at is not null) = 4, 'set completion timestamps set');
insert into public.workout_sessions (client_id, title, status) values ('00000000-0000-0000-0000-000000000003', 'Пробежка', 'completed');
select tests.fails($$insert into public.workout_sessions (client_id, title) values ('00000000-0000-0000-0000-000000000004', 'x')$$,
  'client cannot log for another client');
select tests.fails($$insert into public.workout_sessions (client_id, trainer_id, title) values ('00000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000005', 'x')$$,
  'client cannot attribute a session to a non-trainer');
reset role;

select tests.login('00000000-0000-0000-0000-000000000002');
select tests.ok(tests.count_rows('select 1 from public.workout_sessions') = 2, 'trainer sees all client workout logs');
update public.workout_sessions set trainer_notes = 'Молодец' where id = :'sess';
reset role;

select tests.login('00000000-0000-0000-0000-000000000004');
select tests.ok(tests.count_rows('select 1 from public.workout_sessions') = 0, 'other client sees no logs');
select tests.ok(tests.count_rows('select 1 from public.session_sets') = 0, 'other client sees no sets');
reset role;

select tests.login('00000000-0000-0000-0000-000000000001');
select tests.ok(tests.count_rows('select 1 from public.workout_sessions') = 0, 'club admin sees no workout logs');
reset role;

-- ending the relationship revokes trainer access
select tests.login('00000000-0000-0000-0000-000000000003');
select public.end_trainer_client('a0000000-0000-0000-0000-000000000001');
reset role;
select tests.login('00000000-0000-0000-0000-000000000002');
select tests.ok(tests.count_rows('select 1 from public.workout_sessions') = 0, 'ex-trainer loses workout access');
select tests.ok(tests.count_rows('select 1 from public.meal_entries') = 0, 'ex-trainer loses diary access');
select tests.fails($$select public.start_direct_conversation('00000000-0000-0000-0000-000000000003')$$, 'ex-trainer cannot open new chats');
reset role;

\echo 'All RLS/flow assertions passed'
