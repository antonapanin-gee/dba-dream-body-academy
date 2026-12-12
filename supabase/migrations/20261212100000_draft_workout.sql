-- Draft workout: the trainer's "current" workout that the catalogue «+» button
-- adds exercises to. One draft per trainer (a normal workout_templates row with
-- is_draft = true), created on first use. Additive; existing rows stay non-draft.
alter table public.workout_templates add column is_draft boolean not null default false;
create unique index workout_templates_one_draft_uidx on public.workout_templates (owner_id) where is_draft;

-- Adds an exercise to the caller's draft workout (creating the draft if needed).
-- Idempotent per exercise: adding the same exercise again returns added = false.
-- SECURITY INVOKER: every read and write goes through the existing RLS policies
-- (only trainers can own workout templates; only visible exercises can be added).
create or replace function public.add_exercise_to_draft_workout(p_exercise_id uuid)
returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare
  v_uid  uuid := auth.uid();
  v_tpl  uuid;
  v_item uuid;
  v_pos  smallint;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if private.current_account_role() is distinct from 'trainer' then
    raise exception 'only trainer accounts can build workouts' using errcode = '42501';
  end if;
  if not exists (select 1 from public.exercises e where e.id = p_exercise_id and not e.is_archived) then
    raise exception 'exercise not found' using errcode = 'P0002';
  end if;

  -- Lock the draft so concurrent clicks cannot add the same exercise twice.
  select t.id into v_tpl from public.workout_templates t
  where t.owner_id = v_uid and t.is_draft for update;
  if v_tpl is null then
    insert into public.workout_templates (owner_id, title, is_draft)
    values (v_uid, 'Черновик тренировки', true)
    on conflict (owner_id) where is_draft do nothing
    returning id into v_tpl;
    if v_tpl is null then
      select t.id into v_tpl from public.workout_templates t
      where t.owner_id = v_uid and t.is_draft for update;
    end if;
  end if;

  select x.id into v_item from public.workout_template_exercises x
  where x.template_id = v_tpl and x.exercise_id = p_exercise_id
  order by x.position limit 1;
  if v_item is not null then
    return jsonb_build_object('template_id', v_tpl, 'item_id', v_item, 'added', false);
  end if;

  select coalesce(max(x.position), 0) + 1 into v_pos
  from public.workout_template_exercises x where x.template_id = v_tpl;
  insert into public.workout_template_exercises (template_id, exercise_id, position)
  values (v_tpl, p_exercise_id, v_pos)
  returning id into v_item;
  update public.workout_templates set updated_at = now() where id = v_tpl;
  return jsonb_build_object('template_id', v_tpl, 'item_id', v_item, 'added', true);
end $$;

revoke all on function public.add_exercise_to_draft_workout(uuid) from public, anon;
grant execute on function public.add_exercise_to_draft_workout(uuid) to authenticated, service_role;
