-- DBA-M05 правка 4 (раунд 2, владелец 2026-12-19): фильтр каталога упражнений
-- только крупными группами. Сворачивается только фильтр: детальные мышцы
-- (muscle_groups, 15 кодов) остаются в данных и в тегах карточек.
--
--   legs      Ноги      квадрицепс, задняя поверхность бедра, приводящие, икры
--   glutes    Ягодицы
--   chest     Грудь
--   back      Спина     спина, поясница, трапеции, шея
--   arms      Руки      бицепс, трицепс, предплечья
--   shoulders Плечи
--   core      Кор       пресс
--   cardio    Кардио    по ТИПУ упражнения, а не по мышцам
--
-- Упражнение относится к одной группе — по основной мышце (первый код
-- muscle_groups); кардио — по типу: «Тип: кардио» / «Тип движения: кардио»
-- в описании импортированного каталога или название, начинающееся с бега,
-- ходьбы, велотренажёра, эллипса, гребного тренажёра, скакалки, степпера.
-- Колонка вычисляемая (stored): меняется сама при правке групп или названия.
-- Forward-only, additive; list_favorite_exercises() дополнительно отдаёт big_group.

alter table public.exercises
  add column big_group text generated always as (
    case
      when coalesce(description, '') ~* 'Тип( движения)?: [^.]*кардио'
        or name ~* '^(бег|длительный бег|ходьба|езда на велосипеде|велотренаж|велосипед|эллипс|гребля|гребной тренаж|прыжки на скакалке|скакалка|степпер|кардио)'
        then 'cardio'
      when muscle_groups[1] in ('quads', 'hamstrings', 'adductors', 'calves') then 'legs'
      when muscle_groups[1] = 'glutes' then 'glutes'
      when muscle_groups[1] = 'chest' then 'chest'
      when muscle_groups[1] in ('back', 'lower_back', 'traps', 'neck') then 'back'
      when muscle_groups[1] in ('biceps', 'triceps', 'forearms') then 'arms'
      when muscle_groups[1] = 'shoulders' then 'shoulders'
      when muscle_groups[1] = 'abs' then 'core'
    end
  ) stored;
create index exercises_big_group_idx on public.exercises (big_group);
comment on column public.exercises.big_group is
  'Big group of the catalogue filter (DBA-M05 правка 4): legs, glutes, chest, back, arms, shoulders, core by the main muscle (muscle_groups[1]); cardio by the exercise type. Null = no group.';

-- The favourites panel filters by the same big groups.
drop function public.list_favorite_exercises();
create function public.list_favorite_exercises()
returns table (
  id uuid, name text, name_en text, muscle_group text, muscle_groups text[], equipment text, owner_id uuid,
  default_sets smallint, default_reps smallint, default_notes text,
  use_count integer, favorited_at timestamptz, big_group text)
language sql stable security invoker set search_path = ''
as $$
  select e.id, e.name, e.name_en, e.muscle_group, e.muscle_groups, e.equipment, e.owner_id,
         e.default_sets, e.default_reps, e.default_notes,
         (select count(*)::integer
            from public.workout_template_exercises x
            join public.workout_templates t on t.id = x.template_id
           where x.exercise_id = e.id and t.owner_id = f.owner_id and not t.is_draft and not t.is_archived) as use_count,
         f.created_at as favorited_at,
         e.big_group
  from public.favorite_exercises f
  join public.exercises e on e.id = f.exercise_id and not e.is_archived
  where f.owner_id = (select auth.uid())
  order by use_count desc, lower(e.name), e.id
$$;
revoke all on function public.list_favorite_exercises() from public, anon;
grant execute on function public.list_favorite_exercises() to authenticated, service_role;
