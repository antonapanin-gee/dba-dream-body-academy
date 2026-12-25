-- DBA-M05. Immutable assignment snapshots. Existing plans and sessions remain the read model.
create table public.program_versions (
 plan_id uuid primary key references public.workout_plans on delete cascade,
 trainer_id uuid not null references public.profiles on delete cascade,
 client_id uuid not null references public.profiles on delete cascade,
 days jsonb not null,
 created_at timestamptz not null default now()
);
alter table public.program_versions enable row level security;
revoke all on public.program_versions from anon,authenticated,public;
create index program_versions_pair on public.program_versions(trainer_id,client_id);

create function public.assign_program(p_client uuid,p_days jsonb,p_preview boolean default false)
returns uuid language plpgsql security definer set search_path='' as $$
declare
 actor uuid:=auth.uid();
 plan uuid;
 snapshot jsonb;
 item record;
 session uuid;
 first_day date;
 last_day date;
begin
 if actor is null or not private.is_verified_trainer(actor) or not private.is_trainer_of(p_client) then
   raise insufficient_privilege;
 end if;
 if jsonb_typeof(p_days) is distinct from 'array' or jsonb_array_length(p_days) not between 1 and 84 then
   raise invalid_parameter_value;
 end if;
 perform 1 from public.trainer_clients where trainer_id=actor and client_id=p_client and status='active' for share;
 if not found then raise insufficient_privilege; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_client::text,521));
 select jsonb_agg(to_jsonb(d) order by day),min(day),max(day)
 into snapshot,first_day,last_day
 from jsonb_to_recordset(p_days) d(template uuid,day date,percent integer);
 if first_day<current_date or last_day-first_day>=84 or
   (select count(distinct day) from jsonb_to_recordset(snapshot) d(day date))<>jsonb_array_length(snapshot) then
   raise invalid_parameter_value;
 end if;
 for item in select * from jsonb_to_recordset(snapshot) d(template uuid,day date,percent integer) loop
   perform 1 from public.workout_templates where id=item.template and owner_id=actor and not is_archived and not is_draft for share;
   if not found then raise insufficient_privilege; end if;
   if item.percent is null or item.percent not between 25 and 150 or
      not exists(select 1 from public.workout_template_exercises where template_id=item.template) then
     raise invalid_parameter_value;
   end if;
 end loop;
 select plan_id into plan from public.program_versions where trainer_id=actor and client_id=p_client and days=snapshot;
 if found then return plan; end if;
 if exists(select 1 from public.workout_sessions w join jsonb_to_recordset(snapshot) d(day date)
           on w.scheduled_on=d.day where w.client_id=p_client and w.trainer_id=actor and w.status<>'cancelled') then
   raise exclusion_violation;
 end if;
 if p_preview is not false then return null; end if;
 insert into public.workout_plans(client_id,trainer_id,title,status,starts_on,ends_on)
 values(p_client,actor,'Программа тренировок','active',first_day,last_day) returning id into plan;
 insert into public.program_versions values(plan,actor,p_client,snapshot,now());
 for item in select * from jsonb_to_recordset(snapshot) d(template uuid,day date,percent integer) loop
   session:=public.create_session_from_template(item.template,p_client,item.day,plan);
   if item.percent<>100 then
     update public.session_sets t set target_weight_kg=round(t.target_weight_kg*item.percent/100,2)
     from public.session_exercises e where e.id=t.session_exercise_id and e.session_id=session
     and t.target_weight_kg is not null;
   end if;
 end loop;
 return plan;
end $$;
revoke all on function public.assign_program(uuid,jsonb,boolean) from public,anon;
grant execute on function public.assign_program(uuid,jsonb,boolean) to authenticated;
