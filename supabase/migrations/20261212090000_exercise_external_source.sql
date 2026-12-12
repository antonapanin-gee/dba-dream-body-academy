-- External catalogue sources for the global exercise catalogue (e.g. MoveKit).
-- Additive only: existing rows keep source = null and are not changed.
alter table public.exercises
  add column source      text check (source ~ '^[a-z0-9_-]{1,40}$'),
  add column external_id text check (char_length(external_id) between 1 and 100),
  add column name_en     text check (char_length(name_en) <= 160),
  add column source_url  text check (source_url ~* '^https://');

-- A source key needs both parts, and only global (owner_id is null) rows can carry
-- one, so a user's own exercise can never claim or block an imported catalogue key.
alter table public.exercises
  add constraint exercises_source_key_complete check ((source is null) = (external_id is null)),
  add constraint exercises_source_global_only check (source is null or owner_id is null);

create unique index exercises_source_external_uidx on public.exercises (source, external_id);

comment on column public.exercises.source is 'External catalogue the row was imported from (null = DBA/user-created).';
comment on column public.exercises.external_id is 'Stable id of the row in the external catalogue; upsert key with source.';
comment on column public.exercises.name_en is 'Original (English) name from the external catalogue.';
comment on column public.exercises.source_url is 'Attribution link to the exercise in the external catalogue.';
