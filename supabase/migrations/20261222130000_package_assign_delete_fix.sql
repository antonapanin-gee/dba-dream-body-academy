-- Раунд 5, DBA-M16, v1.26.1: an account (or a copy) with an assigned package can be deleted.
-- The v1.26.0 guard private.package_assign_guard() put back client_packages.template_id and
-- workout_sessions.assigned_package_id on every update not made by the assign RPC, including the
-- foreign-key action «on delete set null»: deleting a trainer (his templates and copies cascade) or a copy
-- then failed on the foreign key. Now the guard lets the value become null when the referenced row is
-- gone (the FK action); any other change by the app is still put back. Nobody gains a new right.
-- Forward-only, additive (the function body is replaced; triggers unchanged).

create or replace function private.package_assign_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if coalesce(current_setting('dba.package_assign_rpc', true), '') = 'on' then
    return new;
  end if;
  if tg_table_name = 'client_packages' then
    -- «on delete set null» from package_templates: the template no longer exists
    if tg_op = 'UPDATE' and new.template_id is null and old.template_id is not null
       and not exists (select 1 from public.package_templates t where t.id = old.template_id) then
      return new;
    end if;
    new.template_id := case when tg_op = 'INSERT' then null else old.template_id end;
  else
    -- «on delete set null» from client_packages: the copy no longer exists
    if tg_op = 'UPDATE' and new.assigned_package_id is null and old.assigned_package_id is not null
       and not exists (select 1 from public.client_packages p where p.id = old.assigned_package_id) then
      return new;
    end if;
    new.assigned_package_id := case when tg_op = 'INSERT' then null else old.assigned_package_id end;
  end if;
  return new;
end;
$$;
revoke all on function private.package_assign_guard() from public, anon, authenticated;
