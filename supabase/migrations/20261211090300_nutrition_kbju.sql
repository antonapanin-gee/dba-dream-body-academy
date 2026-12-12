-- DBA-M07 KBJU nutrition plans (calories / protein / fat / carbs).

create type public.meal_type as enum ('breakfast', 'lunch', 'dinner', 'snack', 'other');

create table public.nutrition_plans (
  id              uuid primary key default gen_random_uuid(),
  client_id       uuid not null references public.profiles (id) on delete cascade,
  trainer_id      uuid references public.profiles (id) on delete set null,
  title           text not null check (char_length(btrim(title)) between 1 and 120),
  notes           text check (char_length(notes) <= 4000),
  status          public.plan_status not null default 'draft',
  effective_from  date not null,
  effective_to    date,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint nutrition_plans_dates_chk check (effective_to is null or effective_to >= effective_from),
  -- A client can have at most one ACTIVE plan for any given day.
  constraint nutrition_plans_no_active_overlap exclude using gist (
    client_id with =,
    daterange(effective_from, effective_to, '[]') with &&
  ) where (status = 'active')
);
create index nutrition_plans_client_idx on public.nutrition_plans (client_id, effective_from desc);
create index nutrition_plans_trainer_idx on public.nutrition_plans (trainer_id);

-- Daily KBJU targets. day_of_week NULL = default for every day; 1..7 (ISO,
-- Monday = 1) overrides the default for that weekday.
create table public.nutrition_daily_targets (
  id           uuid primary key default gen_random_uuid(),
  plan_id      uuid not null references public.nutrition_plans (id) on delete cascade,
  day_of_week  smallint check (day_of_week between 1 and 7),
  calories     integer not null check (calories between 0 and 15000),
  protein_g    numeric(6,1) not null check (protein_g between 0 and 1000),
  fat_g        numeric(6,1) not null check (fat_g between 0 and 1000),
  carbs_g      numeric(6,1) not null check (carbs_g between 0 and 2000),
  fiber_g      numeric(6,1) check (fiber_g between 0 and 300),
  water_ml     integer check (water_ml between 0 and 15000),
  notes        text check (char_length(notes) <= 1000),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  constraint nutrition_daily_targets_unique unique nulls not distinct (plan_id, day_of_week)
);

-- Food catalogue. owner_id NULL = global catalogue (seeded, service role only).
create table public.foods (
  id                 uuid primary key default gen_random_uuid(),
  owner_id           uuid references public.profiles (id) on delete cascade default auth.uid(),
  name               text not null check (char_length(btrim(name)) between 1 and 160),
  brand              text check (char_length(brand) <= 120),
  calories_per_100g  numeric(6,1) not null check (calories_per_100g between 0 and 900),
  protein_per_100g   numeric(5,1) not null check (protein_per_100g between 0 and 100),
  fat_per_100g       numeric(5,1) not null check (fat_per_100g between 0 and 100),
  carbs_per_100g     numeric(5,1) not null check (carbs_per_100g between 0 and 100),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create unique index foods_owner_name_uidx
  on public.foods (coalesce(owner_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(name), coalesce(lower(brand), ''));

-- Meal / food diary entries logged by the client. Macros are stored per entry
-- (computed client-side from a food + grams, or entered manually).
create table public.meal_entries (
  id          uuid primary key default gen_random_uuid(),
  client_id   uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  plan_id     uuid references public.nutrition_plans (id) on delete set null,
  eaten_on    date not null,
  meal_type   public.meal_type not null default 'other',
  food_id     uuid references public.foods (id) on delete set null,
  name        text not null check (char_length(btrim(name)) between 1 and 160),
  quantity_g  numeric(7,1) check (quantity_g > 0 and quantity_g <= 5000),
  calories    numeric(7,1) not null check (calories between 0 and 10000),
  protein_g   numeric(6,1) not null default 0 check (protein_g between 0 and 1000),
  fat_g       numeric(6,1) not null default 0 check (fat_g between 0 and 1000),
  carbs_g     numeric(6,1) not null default 0 check (carbs_g between 0 and 2000),
  notes       text check (char_length(notes) <= 1000),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index meal_entries_client_day_idx on public.meal_entries (client_id, eaten_on);
create index meal_entries_plan_idx on public.meal_entries (plan_id) where plan_id is not null;
create index meal_entries_food_idx on public.meal_entries (food_id) where food_id is not null;

create trigger nutrition_plans_updated_at before update on public.nutrition_plans
  for each row execute function private.set_updated_at();
create trigger nutrition_daily_targets_updated_at before update on public.nutrition_daily_targets
  for each row execute function private.set_updated_at();
create trigger foods_updated_at before update on public.foods
  for each row execute function private.set_updated_at();
create trigger meal_entries_updated_at before update on public.meal_entries
  for each row execute function private.set_updated_at();

create or replace function private.can_manage_nutrition_plan(p_plan_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.nutrition_plans np
    where np.id = p_plan_id and np.trainer_id = auth.uid() and private.is_trainer_of(np.client_id));
$$;

create or replace function private.can_read_nutrition_plan(p_plan_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.nutrition_plans np
    where np.id = p_plan_id
      and ((np.client_id = auth.uid() and np.status <> 'draft') or private.is_trainer_of(np.client_id)));
$$;

-- meal_entries.plan_id must belong to the same client.
create or replace function private.validate_meal_entry()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.plan_id is not null and not exists (
    select 1 from public.nutrition_plans where id = new.plan_id and client_id = new.client_id
  ) then
    raise exception 'plan_id belongs to another client' using errcode = '23503';
  end if;
  return new;
end;
$$;

create trigger meal_entries_validate before insert or update of plan_id, client_id on public.meal_entries
  for each row execute function private.validate_meal_entry();

grant execute on all functions in schema private to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table public.nutrition_plans enable row level security;
alter table public.nutrition_daily_targets enable row level security;
alter table public.foods enable row level security;
alter table public.meal_entries enable row level security;

revoke all on public.nutrition_plans, public.nutrition_daily_targets, public.foods, public.meal_entries
  from anon, authenticated;
grant select, insert, update, delete on public.nutrition_plans, public.nutrition_daily_targets,
  public.foods, public.meal_entries to authenticated;

-- Plans: authored by the client's ACTIVE trainer; client reads non-draft plans.
create policy nutrition_plans_select on public.nutrition_plans
  for select to authenticated
  using ((client_id = (select auth.uid()) and status <> 'draft') or private.is_trainer_of(client_id));

create policy nutrition_plans_insert on public.nutrition_plans
  for insert to authenticated
  with check (trainer_id = (select auth.uid()) and private.is_trainer_of(client_id));

create policy nutrition_plans_update on public.nutrition_plans
  for update to authenticated
  using (trainer_id = (select auth.uid()) and private.is_trainer_of(client_id))
  with check (trainer_id = (select auth.uid()) and private.is_trainer_of(client_id));

create policy nutrition_plans_delete on public.nutrition_plans
  for delete to authenticated
  using (trainer_id = (select auth.uid()) and private.is_trainer_of(client_id) and status = 'draft');

-- Targets follow the plan.
create policy nutrition_daily_targets_select on public.nutrition_daily_targets
  for select to authenticated
  using (private.can_read_nutrition_plan(plan_id));

create policy nutrition_daily_targets_insert on public.nutrition_daily_targets
  for insert to authenticated
  with check (private.can_manage_nutrition_plan(plan_id));

create policy nutrition_daily_targets_update on public.nutrition_daily_targets
  for update to authenticated
  using (private.can_manage_nutrition_plan(plan_id))
  with check (private.can_manage_nutrition_plan(plan_id));

create policy nutrition_daily_targets_delete on public.nutrition_daily_targets
  for delete to authenticated
  using (private.can_manage_nutrition_plan(plan_id));

-- Foods: global catalogue + own custom foods + foods created by my active trainer.
create policy foods_select on public.foods
  for select to authenticated
  using (owner_id is null or owner_id = (select auth.uid()) or private.is_client_of(owner_id));

create policy foods_insert_own on public.foods
  for insert to authenticated
  with check (owner_id = (select auth.uid()));

create policy foods_update_own on public.foods
  for update to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

create policy foods_delete_own on public.foods
  for delete to authenticated
  using (owner_id = (select auth.uid()));

-- Meal diary: the client owns it; active trainers can read it.
create policy meal_entries_select on public.meal_entries
  for select to authenticated
  using (client_id = (select auth.uid()) or private.is_trainer_of(client_id));

create policy meal_entries_insert_own on public.meal_entries
  for insert to authenticated
  with check (client_id = (select auth.uid()));

create policy meal_entries_update_own on public.meal_entries
  for update to authenticated
  using (client_id = (select auth.uid()))
  with check (client_id = (select auth.uid()));

create policy meal_entries_delete_own on public.meal_entries
  for delete to authenticated
  using (client_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- RPC: daily KBJU summary (targets of the active plan vs. logged totals).
-- SECURITY INVOKER: RLS decides whether the caller may see p_client_id.
-- ---------------------------------------------------------------------------
create or replace function public.get_daily_nutrition(p_client_id uuid, p_date date)
returns table (
  plan_id uuid,
  target_calories integer, target_protein_g numeric, target_fat_g numeric, target_carbs_g numeric,
  eaten_calories numeric, eaten_protein_g numeric, eaten_fat_g numeric, eaten_carbs_g numeric,
  entries_count bigint
)
language sql
stable
security invoker
set search_path = ''
as $$
  with plan as (
    select np.id
      from public.nutrition_plans np
     where np.client_id = p_client_id and np.status = 'active'
       and p_date >= np.effective_from and (np.effective_to is null or p_date <= np.effective_to)
     limit 1
  ), target as (
    select t.*
      from public.nutrition_daily_targets t
      join plan on plan.id = t.plan_id
     where t.day_of_week = extract(isodow from p_date)::smallint or t.day_of_week is null
     order by t.day_of_week nulls last
     limit 1
  ), eaten as (
    select coalesce(sum(e.calories), 0) as kcal, coalesce(sum(e.protein_g), 0) as p,
           coalesce(sum(e.fat_g), 0) as f, coalesce(sum(e.carbs_g), 0) as c, count(*) as n
      from public.meal_entries e
     where e.client_id = p_client_id and e.eaten_on = p_date
  )
  select (select id from plan), target.calories, target.protein_g, target.fat_g, target.carbs_g,
         eaten.kcal, eaten.p, eaten.f, eaten.c, eaten.n
    from eaten left join target on true;
$$;

revoke execute on function public.get_daily_nutrition(uuid, date) from public, anon;
grant execute on function public.get_daily_nutrition(uuid, date) to authenticated, service_role;
