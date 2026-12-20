-- Раунд 3, этап 2 (v1.9.0) — fix found by the live check payments-e2e: deleting a package
-- (directly, or by deleting its trainer/client user) left workout_sessions.package_id pointing
-- to the deleted package, because the trigger that keeps package_id away from the app also
-- reverted the foreign key's «on delete set null». Now a null is let through when the old
-- package no longer exists; dangling references left by the bug are cleared.
-- Deleting a TRAINER also updates his workouts (trainer_id / created_by «set null») before the
-- cascade reaches his packages, and the immediate foreign-key check of those updates then sees
-- the package already gone. The check is deferred to commit, when the «set null» has run.

create or replace function private.workout_session_package()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_package uuid;
  v_day date;
begin
  if tg_op = 'INSERT' then
    new.package_id := null;
    return new;
  end if;
  -- package_id is never taken from the app. But when its package is gone (deleted, e.g. with
  -- its trainer or client — the foreign key's «on delete set null», or any other update that
  -- runs in the same cascade) the reference is cleared instead of kept.
  if old.package_id is not null
     and not exists (select 1 from public.client_packages p where p.id = old.package_id) then
    new.package_id := null;
    return new;
  end if;
  new.package_id := old.package_id;

  -- completed -> not completed: give the session back
  if old.status = 'completed' and new.status <> 'completed' and old.package_id is not null then
    update public.client_packages
       set sessions_used = greatest(sessions_used - 1, 0)
     where id = old.package_id and status = 'active';
    new.package_id := null;
    return new;
  end if;

  -- -> completed: a trainer workout takes one session of the active package
  if new.status = 'completed' and old.status <> 'completed' and new.package_id is null
     and new.source = 'trainer' and new.trainer_id is not null then
    v_day := coalesce(new.completed_at, now())::date;
    update public.client_packages
       set sessions_used = sessions_used + 1
     where id = (
       select p.id from public.client_packages p
        where p.trainer_id = new.trainer_id and p.client_id = new.client_id
          and p.status = 'active' and p.sessions_used < p.sessions_total
          and p.starts_on <= v_day and (p.ends_on is null or p.ends_on >= v_day)
        for update)
    returning id into v_package;
    new.package_id := v_package;
  end if;
  return new;
end;
$$;

-- clear references to packages that no longer exist (the fixed trigger lets the null through)
update public.workout_sessions ws
   set package_id = null
 where ws.package_id is not null
   and not exists (select 1 from public.client_packages p where p.id = ws.package_id);

alter table public.workout_sessions
  drop constraint workout_sessions_package_id_fkey,
  add constraint workout_sessions_package_id_fkey foreign key (package_id)
    references public.client_packages (id) on delete set null deferrable initially deferred;

