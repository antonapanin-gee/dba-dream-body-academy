-- DBA-M05 muscle groups (migration 20261215090000): dictionary, mapping of the
-- existing catalogue, trigger rules, own exercises, favourites, RLS.
-- Runs after 010..060 (users: 2 = trainer, 3 = client of 2, 5 = other trainer).
\set ON_ERROR_STOP 1
set client_min_messages = warning;

-- Dictionary: 15 groups, body order.
select tests.ok((select count(*) from public.muscle_groups) = 15, '15 muscle groups');
select tests.ok((select string_agg(name_ru, ', ' order by sort_order) from public.muscle_groups)
  = 'Шея, Трапеции, Плечи, Грудь, Спина, Поясница, Бицепс, Трицепс, Предплечья, Пресс, Ягодицы, Квадрицепс, Задняя поверхность бедра, Приводящие, Икры',
  'approved list in top-to-bottom order');

-- Every global exercise is in at least one group, every group has exercises.
select tests.ok((select count(*) from public.exercises where owner_id is null and not is_archived and cardinality(muscle_groups) = 0) = 0,
  'every global exercise has a muscle group');
select tests.ok((select count(*) from public.muscle_groups g
  where not exists (select 1 from public.exercises e where e.owner_id is null and e.muscle_groups @> array[g.code])) = 0,
  'every muscle group has global exercises');
select tests.ok((select count(*) from public.exercises e where cardinality(e.muscle_groups) > 0
  and exists (select 1 from unnest(e.muscle_groups) c where c not in (select code from public.muscle_groups))) = 0, 'only known codes stored');

-- Mapping of the legacy vocabularies.
select tests.ok(private.muscle_codes_from_text('бицепс бедра') = '{hamstrings}', '«бицепс бедра» -> hamstrings');
select tests.ok(private.muscle_codes_from_text('кор') = '{abs}', '«кор» -> abs');
select tests.ok(private.muscle_codes_from_text('икры, передняя большеберцовая') = '{calves}', 'tibialis merged into calves, no duplicate');
select tests.ok(private.muscle_codes_from_text(' Квадрицепсы ,ягодицы, ноги') = '{quads,glutes}', 'case/space-insensitive, unknown word dropped, order kept');
select tests.ok(private.muscle_codes_from_text('Задняя поверхность бедра') = '{hamstrings}', 'new names map to themselves');
select tests.ok(private.muscle_codes_from_text(null) = '{}' and private.muscle_codes_from_text('ноги') = '{}', 'nothing maps -> empty');

select tests.ok((select muscle_groups = '{calves}' from public.exercises where source = 'movekit' and external_id = '391'), 'MoveKit tibialis exercise -> calves');
select tests.ok((select muscle_groups = '{abs}' and muscle_group = 'Пресс' from public.exercises where source = 'movekit' and external_id = '1'), 'MoveKit «кор» -> Пресс');
select tests.ok((select muscle_groups = '{glutes,quads,hamstrings}' and muscle_group = 'Ягодицы, Квадрицепс, Задняя поверхность бедра'
  from public.exercises where source = 'movekit' and external_id = '690'), 'multi-group row keeps order and gets the new names');
select tests.ok((select muscle_groups = '{hamstrings,glutes}' from public.exercises where owner_id is null and name = 'Румынская тяга'), 'Румынская тяга -> hamstrings + glutes');
select tests.ok((select muscle_groups = '{biceps}' from public.exercises where owner_id is null and name = 'Подъём штанги на бицепс'), 'seeded «руки» row has an explicit group');
select tests.ok((select muscle_groups = '{lower_back,glutes}' from public.exercises where owner_id is null and name = 'Гиперэкстензия'), 'Гиперэкстензия -> lower back + glutes');

-- The backfill statements of the migration on rows written the old way.
insert into public.exercises (owner_id, name, muscle_group) values ('00000000-0000-0000-0000-000000000002', 'Старое моё', 'плечи');
reset role;
alter table public.exercises disable trigger exercises_muscle_groups_sync;
insert into public.exercises (owner_id, name, muscle_group) values
  ('00000000-0000-0000-0000-000000000002', 'Легаси бедро', 'бицепс бедра, кор'),
  ('00000000-0000-0000-0000-000000000002', 'Легаси ноги', 'ноги');
alter table public.exercises enable trigger exercises_muscle_groups_sync;
update public.exercises e set muscle_groups = private.muscle_codes_from_text(e.muscle_group)
where cardinality(e.muscle_groups) = 0 and e.muscle_group is not null
  and cardinality(private.muscle_codes_from_text(e.muscle_group)) > 0;
select tests.ok((select muscle_groups = '{hamstrings,abs}' and muscle_group = 'Задняя поверхность бедра, Пресс'
  from public.exercises where name = 'Легаси бедро'), 'backfill maps a trainer''s legacy text');
select tests.ok((select muscle_groups = '{}' and muscle_group = 'ноги' from public.exercises where name = 'Легаси ноги'), 'unmappable legacy text kept, no group');
select tests.ok((select muscle_groups = '{shoulders}' and muscle_group = 'Плечи' from public.exercises where name = 'Старое моё'), 'legacy text on insert -> codes');
delete from public.exercises where name in ('Легаси бедро', 'Легаси ноги', 'Старое моё');

-- Trigger rules.
create temp table t_mg (k text primary key, id uuid);
grant select, insert on t_mg to authenticated, anon;

select tests.login('00000000-0000-0000-0000-000000000002');
insert into t_mg select 'own', (public.create_own_exercise('Мой жим вверх', 3, 10, null, array['shoulders', 'triceps'])).id;
insert into t_mg select 'bare', (public.create_own_exercise('Моё без группы', 3, 10)).id;
select tests.ok((select muscle_groups = '{shoulders,triceps}' and muscle_group = 'Плечи, Трицепс' from public.exercises where id = (select id from t_mg where k = 'own')),
  'own exercise created with groups');
select tests.ok((select muscle_groups = '{}' and muscle_group is null from public.exercises where id = (select id from t_mg where k = 'bare')), 'own exercise without groups');
select tests.fails($$select public.create_own_exercise('Четыре группы', 3, 10, null, array['chest', 'back', 'abs', 'glutes'])$$, 'more than 3 groups refused');
select tests.fails($$select public.create_own_exercise('Неизвестная', 3, 10, null, array['wings'])$$, 'unknown code refused');

-- Owner sets / changes / clears the groups of an own exercise.
update public.exercises set muscle_groups = array['neck', 'neck'] where id = (select id from t_mg where k = 'bare');
select tests.ok((select muscle_groups = '{neck}' and muscle_group = 'Шея' from public.exercises where id = (select id from t_mg where k = 'bare')), 'owner sets a group; duplicates dropped');
select tests.fails($$update public.exercises set muscle_groups = array['chest', 'nope'] where id = (select id from t_mg where k = 'bare')$$, 'unknown code refused on update');
select tests.fails($$update public.exercises set muscle_groups = array['neck', null] where id = (select id from t_mg where k = 'bare')$$, 'null code refused');
select tests.fails($$update public.exercises set muscle_groups = array['neck','traps','chest','back','abs','glutes'] where id = (select id from t_mg where k = 'bare')$$, 'more than 5 codes refused');
update public.exercises set muscle_group = 'Грудь, трицепс' where id = (select id from t_mg where k = 'own');
select tests.ok((select muscle_groups = '{chest,triceps}' and muscle_group = 'Грудь, Трицепс' from public.exercises where id = (select id from t_mg where k = 'own')),
  'legacy text update re-derives the codes');
update public.exercises set muscle_groups = '{}' where id = (select id from t_mg where k = 'own');
select tests.ok((select muscle_group is null from public.exercises where id = (select id from t_mg where k = 'own')), 'clearing the codes clears the text');
update public.exercises set muscle_groups = array['shoulders'] where id = (select id from t_mg where k = 'own');
update public.exercises set name = 'Мой жим вверх (2)' where id = (select id from t_mg where k = 'own');
select tests.ok((select muscle_groups = '{shoulders}' from public.exercises where id = (select id from t_mg where k = 'own')), 'unrelated update keeps the groups');

-- Catalogue filter as the client sends it (PostgREST cs = @>).
select tests.ok(tests.count_rows($$select 1 from public.exercises where muscle_groups @> array['neck'] and owner_id is null$$) >= 4, 'filter by a group returns global exercises');
select tests.ok(tests.count_rows($$select 1 from public.exercises where muscle_groups @> array['neck'] and owner_id is not null$$) = 1, 'and the trainer''s own exercise');

-- Favourites carry the codes.
select public.set_favorite_exercise((select id from t_mg where k = 'own'), true);
select public.set_favorite_exercise((select id from public.exercises where owner_id is null and name = 'Румынская тяга'), true);
select tests.ok((select muscle_groups = '{shoulders}' from public.list_favorite_exercises() where id = (select id from t_mg where k = 'own')), 'list_favorite_exercises returns muscle_groups');
select tests.ok((select muscle_groups = '{hamstrings,glutes}' from public.list_favorite_exercises() where name = 'Румынская тяга'), 'multi-group favourite');
select tests.ok(tests.count_rows('select 1 from public.muscle_groups') = 15, 'trainer reads the dictionary');
select tests.fails($$insert into public.muscle_groups values ('wings', 'Крылья', 99)$$, 'dictionary is read-only for users');
-- RLS silently skips rows the user may not update; check the row afterwards.
update public.exercises set muscle_groups = array['neck'] where owner_id is null and name = 'Жим лёжа';
reset role;
select tests.ok((select muscle_groups = '{chest}' from public.exercises where owner_id is null and name = 'Жим лёжа'), 'trainer cannot change a global exercise''s groups');

-- Another trainer cannot change these groups (RLS: 0 rows updated).
select tests.login('00000000-0000-0000-0000-000000000005');
update public.exercises set muscle_groups = array['calves'] where id = (select id from t_mg where k = 'own');
reset role;
select tests.ok((select muscle_groups = '{shoulders}' from public.exercises where id = (select id from t_mg where k = 'own')), 'other trainer cannot change the groups');

select tests.login('00000000-0000-0000-0000-000000000003');
select tests.ok(tests.count_rows('select 1 from public.muscle_groups') = 15, 'client reads the dictionary');
reset role;

set role anon;
select tests.fails($$select 1 from public.muscle_groups$$, 'anon cannot read the dictionary');
reset role;

delete from public.favorite_exercises;
delete from public.exercises where id in (select id from t_mg);

\echo 'All muscle group assertions passed'
