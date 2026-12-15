-- DBA-M05: muscle-group dictionary for the exercise catalogue and the workout
-- constructor filter («Выберите группу мышц»).
--
-- Before: exercises.muscle_group was free text with three vocabularies (MoveKit
-- «кор», «бицепс бедра», …; the seed «ноги», «руки»; trainers' own exercises
-- NULL), and the constructor offered only the groups found in the trainer's
-- favourites. After: 15 fixed groups (owner-approved list, 2026-12-15), every
-- exercise carries codes from them in exercises.muscle_groups (primary muscles
-- only, first = main group), and muscle_group is kept as the display text.
--
-- Forward-only and additive: no column or row is dropped; existing rows are
-- mapped from their current text. Legacy writers (old clients, seed.sql, a
-- re-run of the MoveKit import) keep working: a trigger derives the codes from
-- the text they write.

-- 1. Dictionary ----------------------------------------------------------------
create table public.muscle_groups (
  code        text primary key check (code ~ '^[a-z_]{2,20}$'),
  name_ru     text not null unique check (char_length(name_ru) between 2 and 40),
  sort_order  smallint not null unique check (sort_order between 1 and 100)
);
comment on table public.muscle_groups is 'Muscle groups for exercise filters (DBA-M05). Order = top to bottom of the body.';

insert into public.muscle_groups (code, name_ru, sort_order) values
  ('neck',       'Шея',                        1),
  ('traps',      'Трапеции',                   2),
  ('shoulders',  'Плечи',                      3),
  ('chest',      'Грудь',                      4),
  ('back',       'Спина',                      5),
  ('lower_back', 'Поясница',                   6),
  ('biceps',     'Бицепс',                     7),
  ('triceps',    'Трицепс',                    8),
  ('forearms',   'Предплечья',                 9),
  ('abs',        'Пресс',                     10),
  ('glutes',     'Ягодицы',                   11),
  ('quads',      'Квадрицепс',                12),
  ('hamstrings', 'Задняя поверхность бедра',  13),
  ('adductors',  'Приводящие',                14),
  ('calves',     'Икры',                      15);

alter table public.muscle_groups enable row level security;
revoke all on public.muscle_groups from anon, authenticated;
grant select on public.muscle_groups to authenticated;
create policy muscle_groups_select on public.muscle_groups for select to authenticated using (true);

-- 2. Codes on exercises ----------------------------------------------------------
alter table public.exercises
  add column muscle_groups text[] not null default '{}'
    constraint exercises_muscle_groups_size check (cardinality(muscle_groups) <= 5);
comment on column public.exercises.muscle_groups is
  'Codes from public.muscle_groups (primary muscles; first = main group). Filters use this column; muscle_group is the display text derived from it.';
create index exercises_muscle_groups_gin on public.exercises using gin (muscle_groups);

-- The display text now holds up to five group names («Задняя поверхность бедра, …»).
alter table public.exercises drop constraint exercises_muscle_group_check;
alter table public.exercises add constraint exercises_muscle_group_check check (char_length(muscle_group) <= 200);

-- 3. Legacy text -> codes ---------------------------------------------------------
-- Splits on commas, trims, lower-cases, treats «ё» as «е»; unknown words are
-- dropped (so «ноги» or «руки» give no code), duplicates removed, order kept.
create or replace function private.muscle_codes_from_text(p_text text)
returns text[]
language sql immutable parallel safe set search_path = ''
as $$
  select coalesce(array_agg(m.code order by m.first_pos), '{}')
  from (
    select s.code, min(t.pos) as first_pos
    from unnest(string_to_array(coalesce(p_text, ''), ',')) with ordinality as t(term, pos)
    join (values
      ('шея', 'neck'),
      ('трапеции', 'traps'), ('трапеция', 'traps'),
      ('плечи', 'shoulders'), ('дельты', 'shoulders'),
      ('грудь', 'chest'),
      ('спина', 'back'),
      ('поясница', 'lower_back'),
      ('бицепс', 'biceps'),
      ('трицепс', 'triceps'),
      ('предплечья', 'forearms'),
      ('пресс', 'abs'), ('кор', 'abs'),
      ('ягодицы', 'glutes'),
      ('квадрицепс', 'quads'), ('квадрицепсы', 'quads'),
      ('задняя поверхность бедра', 'hamstrings'), ('бицепс бедра', 'hamstrings'),
      ('приводящие', 'adductors'),
      ('икры', 'calves'), ('передняя большеберцовая', 'calves')
    ) as s(term, code)
      on s.term = replace(lower(regexp_replace(btrim(t.term), '\s+', ' ', 'g')), 'ё', 'е')
    group by s.code
  ) m
$$;
comment on function private.muscle_codes_from_text(text) is
  'Maps legacy muscle_group text («кор, бицепс бедра») to muscle_groups codes. Unknown words are dropped.';

-- 4. Keep codes and text in step ------------------------------------------------
-- * codes changed (or given on insert): validate, de-duplicate, text := group names
--   (NULL when the codes are cleared);
-- * only the text changed (or text without codes on insert): codes := mapped from
--   the text; if nothing maps, the codes are cleared and the text is kept as written.
-- SECURITY DEFINER only to read the dictionary whatever the caller's grants.
create or replace function private.exercises_muscle_groups_sync()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_codes   text[];
  v_unknown text;
begin
  if tg_op = 'INSERT' and cardinality(new.muscle_groups) = 0 and new.muscle_group is not null then
    new.muscle_groups := private.muscle_codes_from_text(new.muscle_group);
    if cardinality(new.muscle_groups) = 0 then
      return new;
    end if;
  elsif tg_op = 'UPDATE' and new.muscle_groups is not distinct from old.muscle_groups then
    if new.muscle_group is not distinct from old.muscle_group then
      return new;
    end if;
    new.muscle_groups := private.muscle_codes_from_text(new.muscle_group);
    if cardinality(new.muscle_groups) = 0 then
      return new;
    end if;
  end if;

  if new.muscle_groups is null then
    new.muscle_groups := '{}';
  end if;
  if array_position(new.muscle_groups, null) is not null then
    raise exception 'muscle group code must not be null' using errcode = '22023';
  end if;
  select string_agg(c, ', ') into v_unknown
  from unnest(new.muscle_groups) as c
  where not exists (select 1 from public.muscle_groups g where g.code = c);
  if v_unknown is not null then
    raise exception 'unknown muscle group: %', v_unknown using errcode = '22023';
  end if;

  select coalesce(array_agg(u.c order by u.first_pos), '{}') into v_codes
  from (select c, min(pos) as first_pos
          from unnest(new.muscle_groups) with ordinality as a(c, pos) group by c) u;
  new.muscle_groups := v_codes;
  if cardinality(v_codes) = 0 then
    new.muscle_group := null;
  else
    select string_agg(g.name_ru, ', ' order by a.pos) into new.muscle_group
    from unnest(v_codes) with ordinality as a(c, pos)
    join public.muscle_groups g on g.code = a.c;
  end if;
  return new;
end $$;
revoke all on function private.exercises_muscle_groups_sync() from public, anon, authenticated;
revoke all on function private.muscle_codes_from_text(text) from public, anon;
grant execute on function private.muscle_codes_from_text(text) to authenticated, service_role;

create trigger exercises_muscle_groups_sync
  before insert or update of muscle_groups, muscle_group on public.exercises
  for each row execute function private.exercises_muscle_groups_sync();

-- 5. Existing rows -----------------------------------------------------------------
-- The seeded global exercises use «ноги» / «руки» / a broad «спина»; they get
-- explicit groups by name (present on databases where seed.sql was run).
update public.exercises e set muscle_groups = s.codes
from (values
  ('Приседания со штангой',    array['quads', 'glutes']),
  ('Жим ногами',               array['quads', 'glutes']),
  ('Выпады с гантелями',       array['quads', 'glutes']),
  ('Сгибание ног лёжа',        array['hamstrings']),
  ('Румынская тяга',           array['hamstrings', 'glutes']),
  ('Подъём штанги на бицепс',  array['biceps']),
  ('Разгибание рук на блоке',  array['triceps']),
  ('Гиперэкстензия',           array['lower_back', 'glutes'])
) as s(name, codes)
where e.owner_id is null and e.source is null and lower(e.name) = lower(s.name);

-- Everything else (global and trainers' own): mapped from the current text.
-- Rows whose text maps to nothing keep it and stay «Без группы».
update public.exercises e set muscle_groups = private.muscle_codes_from_text(e.muscle_group)
where cardinality(e.muscle_groups) = 0 and e.muscle_group is not null
  and cardinality(private.muscle_codes_from_text(e.muscle_group)) > 0;

do $$
declare
  v_global integer;
  v_own    integer;
begin
  select count(*) filter (where owner_id is null), count(*) filter (where owner_id is not null)
    into v_global, v_own
  from public.exercises where cardinality(muscle_groups) = 0 and not is_archived;
  raise notice 'muscle_groups: % global and % own exercises without a muscle group', v_global, v_own;
end $$;

-- 6. RPCs ---------------------------------------------------------------------------
-- Favourites now carry the codes (the return type changes, so drop + create).
drop function public.list_favorite_exercises();
create function public.list_favorite_exercises()
returns table (
  id uuid, name text, name_en text, muscle_group text, muscle_groups text[], equipment text, owner_id uuid,
  default_sets smallint, default_reps smallint, default_notes text,
  use_count integer, favorited_at timestamptz)
language sql stable security invoker set search_path = ''
as $$
  select e.id, e.name, e.name_en, e.muscle_group, e.muscle_groups, e.equipment, e.owner_id,
         e.default_sets, e.default_reps, e.default_notes,
         (select count(*)::integer
            from public.workout_template_exercises x
            join public.workout_templates t on t.id = x.template_id
           where x.exercise_id = e.id and t.owner_id = f.owner_id and not t.is_draft and not t.is_archived) as use_count,
         f.created_at as favorited_at
  from public.favorite_exercises f
  join public.exercises e on e.id = f.exercise_id and not e.is_archived
  where f.owner_id = (select auth.uid())
  order by use_count desc, lower(e.name), e.id
$$;
revoke all on function public.list_favorite_exercises() from public, anon;
grant execute on function public.list_favorite_exercises() to authenticated, service_role;

-- Own exercises may be created with up to 3 muscle groups. The 4-argument
-- version is dropped so PostgREST has a single, unambiguous signature.
drop function public.create_own_exercise(text, integer, integer, text);
create function public.create_own_exercise(
  p_name text, p_sets integer default null, p_reps integer default null, p_notes text default null,
  p_muscle_groups text[] default '{}')
returns public.exercises
language plpgsql security invoker set search_path = ''
as $$
declare
  v_uid    uuid := auth.uid();
  v_name   text := regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g');
  v_notes  text := nullif(btrim(coalesce(p_notes, '')), '');
  v_groups text[] := coalesce(p_muscle_groups, '{}');
  v_row    public.exercises;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if private.current_account_role() is distinct from 'trainer' then
    raise exception 'only trainer accounts can create exercises' using errcode = '42501';
  end if;
  if char_length(v_name) not between 2 and 120 then
    raise exception 'name must be 2..120 characters' using errcode = '22023';
  end if;
  if p_sets is not null and p_sets not between 1 and 50 then
    raise exception 'sets must be 1..50' using errcode = '22023';
  end if;
  if p_reps is not null and p_reps not between 1 and 1000 then
    raise exception 'reps must be 1..1000' using errcode = '22023';
  end if;
  if char_length(v_notes) > 1000 then
    raise exception 'notes must be at most 1000 characters' using errcode = '22023';
  end if;
  if cardinality(v_groups) > 3 then
    raise exception 'at most 3 muscle groups' using errcode = '22023';
  end if;
  if exists (select 1 from public.exercises e where e.owner_id = v_uid and lower(btrim(e.name)) = lower(v_name)) then
    raise exception 'duplicate own exercise' using errcode = '23505';
  end if;

  insert into public.exercises (owner_id, name, default_sets, default_reps, default_notes, muscle_groups)
  values (v_uid, v_name, p_sets, p_reps, v_notes, v_groups)
  returning * into v_row;
  return v_row;
end $$;
revoke all on function public.create_own_exercise(text, integer, integer, text, text[]) from public, anon;
grant execute on function public.create_own_exercise(text, integer, integer, text, text[]) to authenticated, service_role;
