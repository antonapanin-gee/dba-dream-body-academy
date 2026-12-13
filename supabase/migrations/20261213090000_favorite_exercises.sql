-- DBA-M05: the trainer's «Избранные упражнения» (favourite exercises).
-- By the product owner's decision the former «Черновик упражнений» is the
-- trainer's list of favourite exercises: a star ★ on a catalogue card adds or
-- removes an exercise, the list is sorted by how often the trainer has put the
-- exercise into workouts, and a workout can be built from exercises picked in it.
-- Additive: the draft-workout table/RPCs stay; the exercises in each trainer's
-- current draft become that trainer's first favourites.

create table public.favorite_exercises (
  owner_id    uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  exercise_id uuid not null references public.exercises (id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (owner_id, exercise_id)
);
create index favorite_exercises_exercise_idx on public.favorite_exercises (exercise_id);
comment on table public.favorite_exercises is 'Trainer''s favourite exercises («Избранные упражнения»). Private to the trainer.';

alter table public.favorite_exercises enable row level security;
revoke all on public.favorite_exercises from anon, authenticated;
grant select, insert, delete on public.favorite_exercises to authenticated;

-- Private to the owner. Only trainers add favourites, and only exercises they can see.
create policy favorite_exercises_select_own on public.favorite_exercises
  for select to authenticated using (owner_id = (select auth.uid()));
create policy favorite_exercises_insert_own on public.favorite_exercises
  for insert to authenticated
  with check (owner_id = (select auth.uid()) and private.current_account_role() = 'trainer'
              and exists (select 1 from public.exercises e where e.id = exercise_id and not e.is_archived));
create policy favorite_exercises_delete_own on public.favorite_exercises
  for delete to authenticated using (owner_id = (select auth.uid()));

-- Former draft items become favourites (keeps every trainer's existing list).
insert into public.favorite_exercises (owner_id, exercise_id, created_at)
select t.owner_id, x.exercise_id, min(t.created_at)
from public.workout_templates t
join public.workout_template_exercises x on x.template_id = t.id
join public.profiles p on p.id = t.owner_id and p.account_role = 'trainer'
where t.is_draft
group by t.owner_id, x.exercise_id
on conflict do nothing;

-- ★ on/off. Idempotent; returns the resulting state.
create or replace function public.set_favorite_exercise(p_exercise_id uuid, p_favorite boolean default true)
returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if private.current_account_role() is distinct from 'trainer' then
    raise exception 'only trainer accounts have favourite exercises' using errcode = '42501';
  end if;
  if coalesce(p_favorite, true) then
    if not exists (select 1 from public.exercises e where e.id = p_exercise_id and not e.is_archived) then
      raise exception 'exercise not found' using errcode = 'P0002';
    end if;
    insert into public.favorite_exercises (owner_id, exercise_id) values (v_uid, p_exercise_id)
    on conflict do nothing;
    return jsonb_build_object('exercise_id', p_exercise_id, 'favorite', true);
  end if;
  delete from public.favorite_exercises f where f.owner_id = v_uid and f.exercise_id = p_exercise_id;
  return jsonb_build_object('exercise_id', p_exercise_id, 'favorite', false);
end $$;

revoke all on function public.set_favorite_exercise(uuid, boolean) from public, anon;
grant execute on function public.set_favorite_exercise(uuid, boolean) to authenticated, service_role;

-- The caller's favourites with use_count = how many times the exercise has been
-- placed in the caller's saved (non-draft, non-archived) workouts. Most used first.
create or replace function public.list_favorite_exercises()
returns table (
  id uuid, name text, name_en text, muscle_group text, equipment text, owner_id uuid,
  default_sets smallint, default_reps smallint, default_notes text,
  use_count integer, favorited_at timestamptz)
language sql stable security invoker set search_path = ''
as $$
  select e.id, e.name, e.name_en, e.muscle_group, e.equipment, e.owner_id,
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

-- «Собрать тренировку» from exercises picked in «Избранные упражнения»: a new
-- saved workout with these exercises in this order (duplicates dropped; own
-- exercises bring their default sets/reps/notes). Favourites are not changed.
create or replace function public.build_workout_from_exercises(p_title text, p_exercise_ids uuid[])
returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare
  v_uid   uuid := auth.uid();
  v_tpl   uuid;
  v_ids   uuid[];
  v_n     integer;
  v_title text := regexp_replace(btrim(coalesce(p_title, '')), '\s+', ' ', 'g');
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if private.current_account_role() is distinct from 'trainer' then
    raise exception 'only trainer accounts can build workouts' using errcode = '42501';
  end if;
  if v_title = '' then
    v_title := 'Тренировка ' || to_char(now() at time zone 'Europe/Moscow', 'DD.MM.YYYY');
  end if;
  if char_length(v_title) > 120 then
    raise exception 'title must be at most 120 characters' using errcode = '22023';
  end if;

  select array_agg(u.id order by u.first_pos) into v_ids
  from (select a.id, min(a.pos) as first_pos
          from unnest(p_exercise_ids) with ordinality as a(id, pos)
         where a.id is not null group by a.id) u;
  v_n := coalesce(array_length(v_ids, 1), 0);
  if v_n = 0 then
    raise exception 'no exercises' using errcode = 'P0002';
  end if;
  if v_n > 50 then
    raise exception 'at most 50 exercises' using errcode = '22023';
  end if;
  if (select count(*) from public.exercises e where e.id = any (v_ids) and not e.is_archived) <> v_n then
    raise exception 'exercise not found' using errcode = 'P0002';
  end if;

  insert into public.workout_templates (owner_id, title) values (v_uid, v_title) returning id into v_tpl;
  insert into public.workout_template_exercises (template_id, exercise_id, position, target_sets, target_reps, notes)
  select v_tpl, e.id, a.pos::smallint, coalesce(e.default_sets, 3), e.default_reps, e.default_notes
  from unnest(v_ids) with ordinality as a(id, pos)
  join public.exercises e on e.id = a.id;
  return jsonb_build_object('template_id', v_tpl, 'title', v_title, 'exercises', v_n);
end $$;

revoke all on function public.build_workout_from_exercises(text, uuid[]) from public, anon;
grant execute on function public.build_workout_from_exercises(text, uuid[]) to authenticated, service_role;
