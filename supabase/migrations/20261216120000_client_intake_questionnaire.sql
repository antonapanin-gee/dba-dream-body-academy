-- DBA-M02 client questionnaire («Анкета клиента») + the start of DBA-M08
-- body measurements (weight history).
--
-- Owner decisions (2026-12-16 E2E test):
--   * the questionnaire pops up after a client accepts a trainer invitation
--     and is optional («Заполнить позже»); the client edits it any time under
--     «Моя анкета»; the trainer reads it on the trainee card, or sees
--     «Анкета не заполнена»;
--   * fields: birth date, height, weight, goal (weight loss / muscle gain /
--     maintenance / definition), experience (none / < 1 year / 1-3 years /
--     > 3 years), injuries and limitations, nutrition and allergies,
--     workouts per week (1-7);
--   * every change of the weight is kept as a body measurement (DBA-M08) for
--     the trainee card's mini progress;
--   * RLS: a client reads/writes only their own questionnaire, a trainer reads
--     only the questionnaires of their ACTIVE clients (policies of
--     client_intakes from 20261211090100 already say exactly that and are
--     kept unchanged).
--
-- Forward-only and additive: the free-text columns `goal` and `experience`
-- stay (the new UI writes the coded columns below instead).

-- ---------------------------------------------------------------------------
-- client_intakes: coded answers
-- ---------------------------------------------------------------------------
alter table public.client_intakes
  add column goal_code text
    constraint client_intakes_goal_code_chk
    check (goal_code in ('weight_loss', 'muscle_gain', 'maintenance', 'definition')),
  add column experience_level text
    constraint client_intakes_experience_level_chk
    check (experience_level in ('none', 'lt_1y', '1_3y', 'gt_3y')),
  add column workouts_per_week smallint
    constraint client_intakes_workouts_per_week_chk
    check (workouts_per_week between 1 and 7);

comment on column public.client_intakes.goal_code is
  'Goal: weight_loss = похудение, muscle_gain = набор массы, maintenance = поддержание, definition = рельеф.';
comment on column public.client_intakes.experience_level is
  'Training experience: none = нет, lt_1y = до года, 1_3y = 1–3 года, gt_3y = больше 3 лет.';
comment on column public.client_intakes.workouts_per_week is 'Workouts per week the client is ready for (1–7).';

-- ---------------------------------------------------------------------------
-- body_measurements (DBA-M08): weight history
-- ---------------------------------------------------------------------------
create table public.body_measurements (
  id           uuid primary key default gen_random_uuid(),
  client_id    uuid not null references public.profiles (id) on delete cascade,
  measured_at  timestamptz not null default now(),
  weight_kg    numeric(5,1) not null check (weight_kg between 20 and 400),
  source       text not null default 'manual' check (source in ('intake', 'manual')),
  created_by   uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at   timestamptz not null default now(),
  constraint body_measurements_not_future_chk check (measured_at <= created_at + interval '1 day')
);
create index body_measurements_client_idx on public.body_measurements (client_id, measured_at desc);
comment on table public.body_measurements is
  'Client body measurements (DBA-M08), for now weight only. Rows with source = intake are written by a trigger on client_intakes.';

alter table public.body_measurements enable row level security;
revoke all on public.body_measurements from anon, authenticated;
grant select on public.body_measurements to authenticated;
grant insert (client_id, measured_at, weight_kg, source) on public.body_measurements to authenticated;
grant select, insert, update, delete on public.body_measurements to service_role;

-- The client and their ACTIVE trainers read; club admins and former trainers do not.
create policy body_measurements_select on public.body_measurements
  for select to authenticated
  using (client_id = (select auth.uid()) or private.is_trainer_of(client_id));

-- A client records their own measurements by hand; questionnaire rows come
-- from the trigger only. No UPDATE/DELETE: the history is append-only.
create policy body_measurements_insert_own on public.body_measurements
  for insert to authenticated
  with check (
    client_id = (select auth.uid())
    and source = 'manual'
    and private.current_account_role() = 'client'
  );

-- ---------------------------------------------------------------------------
-- Weight changes in the questionnaire go into the history.
-- SECURITY DEFINER: the client has no INSERT right for source = 'intake'.
-- ---------------------------------------------------------------------------
create or replace function private.record_intake_weight()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.weight_kg is not null
     and (tg_op = 'INSERT' or new.weight_kg is distinct from old.weight_kg) then
    insert into public.body_measurements (client_id, measured_at, weight_kg, source, created_by)
    values (new.client_id, now(), new.weight_kg, 'intake', auth.uid());
  end if;
  return new;
end;
$$;

create trigger client_intakes_weight_history
  after insert or update of weight_kg on public.client_intakes
  for each row execute function private.record_intake_weight();

grant execute on function private.record_intake_weight() to authenticated, service_role;

-- Existing questionnaires: their current weight is the first point of the history.
insert into public.body_measurements (client_id, measured_at, weight_kg, source, created_by, created_at)
select i.client_id, i.updated_at, i.weight_kg, 'intake', i.client_id, i.updated_at
  from public.client_intakes i
 where i.weight_kg is not null
   and not exists (select 1 from public.body_measurements m where m.client_id = i.client_id);
