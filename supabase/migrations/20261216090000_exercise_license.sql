-- DBA-M05 exercise library expansion: licence and attribution on every imported
-- catalogue row (MoveKit, free-exercise-db, wger).
--
-- Each external source has its own licence, and wger licenses every entry
-- separately, so the licence lives on the row:
--   license      SPDX id from a fixed allow-list;
--   license_url  the licence text;
--   attribution  who to credit (source and, for wger, the entry's authors).
-- source_url (migration 20261212090000) already links to the entry itself.
--
-- Forward-only and additive. Existing MoveKit rows are backfilled as CC BY 4.0.
-- Seeded and users' own rows have no source and no licence.

alter table public.exercises
  add column license     text check (license in ('CC-BY-4.0', 'CC-BY-SA-3.0', 'CC-BY-SA-4.0', 'CC0-1.0', 'Unlicense')),
  add column license_url text check (license_url ~* '^https://'),
  add column attribution text check (char_length(attribution) between 1 and 500);

comment on column public.exercises.license is
  'Licence of an imported catalogue row (SPDX id); null for DBA-seeded and users'' own exercises.';
comment on column public.exercises.license_url is 'Link to the licence text of license.';
comment on column public.exercises.attribution is
  'Credit required by the licence: the source and, where the source names them, the authors of the entry.';

-- MoveKit rows imported by 20261212090100.
update public.exercises
set license = 'CC-BY-4.0',
    license_url = 'https://creativecommons.org/licenses/by/4.0/',
    attribution = 'MoveKit (movekit.com)'
where source = 'movekit' and license is null;

-- A re-run of the MoveKit import (20261212090100, generated before this column
-- existed) must still produce licensed rows: fill the MoveKit licence in when a
-- MoveKit row is inserted without one.
create or replace function private.exercises_movekit_license_default()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  if new.source = 'movekit' and new.license is null then
    new.license := 'CC-BY-4.0';
    new.license_url := 'https://creativecommons.org/licenses/by/4.0/';
    new.attribution := 'MoveKit (movekit.com)';
  end if;
  return new;
end $$;
revoke all on function private.exercises_movekit_license_default() from public, anon, authenticated;

create trigger exercises_movekit_license_default
  before insert on public.exercises
  for each row execute function private.exercises_movekit_license_default();

-- Every imported row carries a licence; rows without a source carry none, so a
-- user's own exercise cannot claim a licence or attribution.
alter table public.exercises
  add constraint exercises_source_license check (
    (source is null and license is null and license_url is null and attribution is null)
    or (source is not null and license is not null and license_url is not null and attribution is not null)
  ) not valid;
alter table public.exercises validate constraint exercises_source_license;
