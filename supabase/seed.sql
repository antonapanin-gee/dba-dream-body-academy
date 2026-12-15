-- Reference data only (no users, no secrets). Runs on `supabase db reset`
-- locally; on the hosted project run it once manually if you want the
-- global catalogues (see README).

-- Muscle groups are codes from public.muscle_groups (DBA-M05); the display text
-- exercises.muscle_group is filled in from them by a trigger.
insert into public.exercises (owner_id, name, muscle_groups, equipment) values
  (null, 'Приседания со штангой',     '{quads,glutes}',     'штанга'),
  (null, 'Жим ногами',                '{quads,glutes}',     'тренажёр'),
  (null, 'Сгибание ног лёжа',         '{hamstrings}',       'тренажёр'),
  (null, 'Румынская тяга',            '{hamstrings,glutes}','штанга'),
  (null, 'Выпады с гантелями',        '{quads,glutes}',     'гантели'),
  (null, 'Жим лёжа',                  '{chest}',            'штанга'),
  (null, 'Жим гантелей на наклонной', '{chest}',            'гантели'),
  (null, 'Отжимания',                 '{chest}',            'собственный вес'),
  (null, 'Тяга верхнего блока',       '{back}',             'блок'),
  (null, 'Тяга штанги в наклоне',     '{back}',             'штанга'),
  (null, 'Тяга гантели в наклоне',    '{back}',             'гантели'),
  (null, 'Гиперэкстензия',            '{lower_back,glutes}','тренажёр'),
  (null, 'Жим гантелей сидя',         '{shoulders}',        'гантели'),
  (null, 'Махи гантелями в стороны',  '{shoulders}',        'гантели'),
  (null, 'Подъём штанги на бицепс',   '{biceps}',           'штанга'),
  (null, 'Разгибание рук на блоке',   '{triceps}',          'блок'),
  (null, 'Планка',                    '{abs}',              'собственный вес'),
  (null, 'Скручивания',               '{abs}',              'собственный вес')
on conflict do nothing;

insert into public.foods (owner_id, name, calories_per_100g, protein_per_100g, fat_per_100g, carbs_per_100g) values
  (null, 'Куриная грудка (варёная)',   165, 31.0,  3.6,  0.0),
  (null, 'Говядина постная (варёная)', 250, 26.0, 15.0,  0.0),
  (null, 'Лосось (запечённый)',        206, 22.0, 12.0,  0.0),
  (null, 'Яйцо куриное',               155, 13.0, 11.0,  1.1),
  (null, 'Творог 5%',                  121, 17.0,  5.0,  1.8),
  (null, 'Гречка (варёная)',           110,  4.2,  1.1, 21.3),
  (null, 'Рис белый (варёный)',        130,  2.7,  0.3, 28.2),
  (null, 'Овсянка на воде',             88,  3.0,  1.7, 15.0),
  (null, 'Банан',                       89,  1.1,  0.3, 22.8),
  (null, 'Яблоко',                      52,  0.3,  0.2, 13.8),
  (null, 'Брокколи',                    34,  2.8,  0.4,  6.6),
  (null, 'Оливковое масло',            884,  0.0,100.0,  0.0),
  (null, 'Миндаль',                    579, 21.0, 50.0, 22.0),
  (null, 'Греческий йогурт 2%',         73, 10.0,  2.0,  3.9)
on conflict do nothing;
