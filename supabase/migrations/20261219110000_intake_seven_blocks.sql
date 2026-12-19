-- DBA-M02 правка 3 (раунд 2, владелец 2026-12-19): анкета клиента из 7 блоков.
--
--   1 Основное и цели   4 Образ жизни   7 Контакты
--   2 Здоровье (обязательный, с PAR-Q)   5 Питание
--   3 Опыт и возможности                 6 Замеры (необязательно)
--
-- Хранение: прежние колонки остаются и по-прежнему пишутся формой (дата
-- рождения, пол, рост, вес, целевой вес, цель, опыт, тренировок в неделю,
-- травмы, питание) — от них зависят история веса (триггер
-- client_intakes_weight_history) и прогресс. Все новые ответы — в одной
-- колонке answers (jsonb), по объекту на блок: main, medical, experience,
-- lifestyle, nutrition, measures, contacts. Проверку значений делает форма
-- (js/supabase/intake-view.js); база проверяет форму данных и размер.
-- RLS не меняется: клиент читает и пишет свою анкету, активный тренер — читает.
--
-- Forward-only. Существующие анкеты не теряются: колонки не трогаются, а
-- прежние свободные ответы (goal, experience, activity_level), которые новая
-- форма не показывает, копируются в answers.legacy и видны тренеру.

alter table public.client_intakes
  add column answers jsonb not null default '{}'::jsonb
    constraint client_intakes_answers_object_chk check (jsonb_typeof(answers) = 'object')
    constraint client_intakes_answers_size_chk check (octet_length(answers::text) <= 32768)
    constraint client_intakes_answers_blocks_chk check (
      (answers - array['main', 'medical', 'experience', 'lifestyle', 'nutrition',
                       'measures', 'contacts', 'legacy']) = '{}'::jsonb);

comment on column public.client_intakes.answers is
  'Questionnaire v2 answers (DBA-M02 правка 3): one object per block — main, medical (обязательный), experience, lifestyle, nutrition, measures, contacts; legacy = free-text answers of the first questionnaire.';

-- Цель «Здоровье» (владелец: похудение / масса / форма / здоровье). Прежние
-- коды остаются допустимыми: definition («Рельеф») встречается в старых анкетах.
alter table public.client_intakes drop constraint client_intakes_goal_code_chk;
alter table public.client_intakes add constraint client_intakes_goal_code_chk
  check (goal_code in ('weight_loss', 'muscle_gain', 'maintenance', 'definition', 'health'));
comment on column public.client_intakes.goal_code is
  'Goal: weight_loss = похудение, muscle_gain = набор массы, maintenance = форма, health = здоровье; definition = рельеф (first questionnaire).';

-- Data migration: free-text answers of the first questionnaire.
update public.client_intakes
   set answers = answers || jsonb_build_object('legacy', jsonb_strip_nulls(jsonb_build_object(
         'goal', nullif(btrim(goal), ''),
         'experience', nullif(btrim(experience), ''),
         'activity_level', activity_level)))
 where nullif(btrim(goal), '') is not null
    or nullif(btrim(experience), '') is not null
    or activity_level is not null;
