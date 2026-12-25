-- DBA-M05. Author content is separate from client assignments and mutable logs.
-- No backfill: the current template may differ from what was assigned in the past.
create table private.workout_version_settings (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default false
);
insert into private.workout_version_settings default values;

create table private.workout_revisions (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references public.profiles on delete cascade,
  template_id uuid not null, -- archival identity, survives template deletion
  revision integer not null check (revision>0),
  content jsonb not null,
  created_at timestamptz not null default now(),
  unique(template_id,revision)
);
create table private.session_revisions (
  session_id uuid primary key references public.workout_sessions on delete cascade,
  revision_id uuid not null references private.workout_revisions on delete cascade
);
create index session_revisions_version on private.session_revisions(revision_id);

-- No client, calendar date, package, booking or performed set in a reusable program.
create table private.program_revisions (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references public.profiles on delete cascade,
  days jsonb not null,
  created_at timestamptz not null default now()
);
create index program_revisions_author on private.program_revisions(author_id);
create table private.program_commands (
  author_id uuid not null references public.profiles on delete cascade,
  command_id uuid not null,
  plan_id uuid unique not null references public.program_versions on delete cascade,
  revision_id uuid not null references private.program_revisions on delete cascade,
  primary key(author_id,command_id)
);
alter table private.workout_version_settings enable row level security;
alter table private.workout_revisions enable row level security;
alter table private.session_revisions enable row level security;
alter table private.program_revisions enable row level security;
alter table private.program_commands enable row level security;
revoke all on private.workout_version_settings,private.workout_revisions,private.session_revisions,
  private.program_revisions,private.program_commands from public,anon,authenticated;

create function private.immutable_revision() returns trigger language plpgsql set search_path='' as $$
begin
  raise exception 'immutable revision' using errcode='55000';
end $$;
create trigger immutable_workout before update on private.workout_revisions
  for each row execute function private.immutable_revision();
create trigger immutable_program before update on private.program_revisions
  for each row execute function private.immutable_revision();

-- Lock before comparing the preview and keep the same rows until the session copy
-- has been made. Only template fields belong here, never notes from a client log.
create function private.workout_content(p_template uuid,p_author uuid) returns jsonb
language plpgsql set search_path='' as $$
declare t public.workout_templates; exercises jsonb; permitted boolean;
begin
  select * into t from public.workout_templates where id=p_template and owner_id=p_author
    and not is_archived and not is_draft for update;
  if not found then raise insufficient_privilege; end if;
  select jsonb_agg(jsonb_build_object(
    'exercise_id',x.exercise_id,'name',x.name,'equipment',x.equipment,
    'position',x.position,'sets',x.target_sets,'reps',x.target_reps,
    'weight',x.target_weight_kg,'duration_seconds',x.target_duration_seconds,
    'rest_seconds',x.rest_seconds,'recommendation',x.recommendation,
    'notes',x.notes,'video_url',x.video_url) order by x.position),
    bool_and(x.owner_id is null or x.owner_id=p_author)
  into exercises,permitted
  from (
    select te.*,e.name,e.equipment,e.owner_id from public.workout_template_exercises te
    join public.exercises e on e.id=te.exercise_id where te.template_id=p_template
    order by e.id,te.position for share of te,e
  ) x;
  if permitted is false then raise insufficient_privilege; end if;
  if exercises is null then raise invalid_parameter_value; end if;
  return jsonb_build_object('title',t.title,'description',t.description,'exercises',exercises);
end $$;

-- The same hook covers direct template, package and program assignments.
create function private.capture_workout_revision() returns trigger
language plpgsql security definer set search_path='' as $$
declare body jsonb; previous private.workout_revisions; version_id uuid;
begin
  if not exists(select from private.workout_version_settings where enabled for share) then return new; end if;
  if new.trainer_id is distinct from auth.uid() or not private.is_trainer_of(new.client_id) then
    raise insufficient_privilege;
  end if;
  body:=private.workout_content(new.template_id,new.trainer_id);
  select * into previous from private.workout_revisions
    where template_id=new.template_id order by revision desc limit 1;
  if previous.content=body and previous.author_id=new.trainer_id then
    version_id:=previous.id;
  else
    insert into private.workout_revisions(author_id,template_id,revision,content)
    values(new.trainer_id,new.template_id,coalesce(previous.revision,0)+1,body) returning id into version_id;
  end if;
  insert into private.session_revisions values(new.id,version_id);
  return new;
end $$;
create trigger capture_workout_revision after insert on public.workout_sessions
  for each row when (new.template_id is not null and new.source='trainer')
  execute function private.capture_workout_revision();

-- Preview is read-only. Confirm echoes the reviewed content and supplies a stable
-- command UUID. Replays compare the original immutable content, not today's draft.
create function public.versioned_program(p_client uuid,p_days jsonb,p_command uuid default null,
  p_preview jsonb default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor uuid:=auth.uid();
  days_json jsonb;
  workouts jsonb:='{}';
  preview jsonb;
  first_day date; last_day date;
  item record;
  prior record;
  plan uuid; session uuid; version_id uuid; program_id uuid;
  structure jsonb:='[]';
begin
  if not exists(select from private.workout_version_settings where enabled for share)
    or not private.is_verified_trainer(actor) then raise insufficient_privilege; end if;
  perform 1 from public.trainer_clients
    where trainer_id=actor and client_id=p_client and status='active' for share;
  if not found then raise insufficient_privilege; end if;
  if (p_command is null)<>(p_preview is null) or jsonb_typeof(p_days) is distinct from 'array'
    or jsonb_array_length(p_days) not between 1 and 84 then raise invalid_parameter_value; end if;
  select jsonb_agg(to_jsonb(d) order by day),min(day),max(day)
    into days_json,first_day,last_day
    from jsonb_to_recordset(p_days) d(template uuid,day date,percent integer);
  if last_day-first_day>=84 or (select count(distinct day) from jsonb_to_recordset(days_json) d(day date))<>jsonb_array_length(days_json)
    or exists(select from jsonb_to_recordset(days_json) d(template uuid,percent integer)
      where template is null or percent is null or percent not between 25 and 150)
    then raise invalid_parameter_value; end if;

  if p_command is not null then
    perform pg_advisory_xact_lock(hashtextextended(actor::text||p_command::text,522));
    select c.plan_id,a.client_id,a.days,r.days as structure into prior
      from private.program_commands c join public.program_versions a on a.plan_id=c.plan_id
      join private.program_revisions r on r.id=c.revision_id
      where c.author_id=actor and c.command_id=p_command;
    if found then
      select jsonb_object_agg(v.template_id,v.content) into workouts
        from private.workout_revisions v where v.id in (
          select revision from jsonb_to_recordset(prior.structure) x(revision uuid));
      if prior.client_id<>p_client or prior.days<>days_json
        or p_preview<>jsonb_build_object('client',p_client,'days',days_json,'workouts',workouts) then
        raise invalid_parameter_value;
      end if;
      return jsonb_build_object('plan_id',prior.plan_id);
    end if;
  end if;

  if first_day<current_date then raise invalid_parameter_value; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_client::text,521));
  for item in select distinct template from jsonb_to_recordset(days_json) d(template uuid) order by template loop
    workouts:=workouts||jsonb_build_object(item.template,private.workout_content(item.template,actor));
  end loop;
  preview:=jsonb_build_object('client',p_client,'days',days_json,'workouts',workouts);
  if p_preview is not null and preview<>p_preview then
    raise exception 'stale_preview' using errcode='40001';
  end if;
  if exists(select from public.workout_sessions w join jsonb_to_recordset(days_json) d(day date)
      on w.scheduled_on=d.day where w.client_id=p_client and w.trainer_id=actor and w.status<>'cancelled') then
    raise exclusion_violation;
  end if;
  if exists(select from jsonb_to_recordset(days_json) d(template uuid,percent integer)
      cross join lateral jsonb_array_elements(workouts->(d.template::text)->'exercises') x
      where round((x->>'weight')::numeric*d.percent/100,2)>1000) then
    raise numeric_value_out_of_range;
  end if;
  if p_command is null then return preview; end if;

  insert into public.workout_plans(client_id,trainer_id,title,status,starts_on,ends_on)
    values(p_client,actor,'Программа тренировок','active',first_day,last_day) returning id into plan;
  insert into public.program_versions(plan_id,trainer_id,client_id,days) values(plan,actor,p_client,days_json);
  for item in select * from jsonb_to_recordset(days_json) d(template uuid,day date,percent integer) order by day loop
    session:=public.create_session_from_template(item.template,p_client,item.day,plan);
    select revision_id into strict version_id from private.session_revisions where session_id=session;
    structure:=structure||jsonb_build_array(jsonb_build_object(
      'offset_days',item.day-first_day,'revision',version_id,'percent',item.percent));
    if item.percent<>100 then
      update public.session_sets t set target_weight_kg=round(t.target_weight_kg*item.percent/100,2)
        from public.session_exercises e where e.id=t.session_exercise_id and e.session_id=session
          and t.target_weight_kg is not null;
    end if;
  end loop;
  select id into program_id from private.program_revisions where author_id=actor and days=structure limit 1;
  if not found then
    insert into private.program_revisions(author_id,days) values(actor,structure) returning id into program_id;
  end if;
  insert into private.program_commands values(actor,p_command,plan,program_id);
  return jsonb_build_object('plan_id',plan);
end $$;
revoke all on function private.immutable_revision(),private.workout_content(uuid,uuid),
  private.capture_workout_revision(), public.versioned_program(uuid,jsonb,uuid,jsonb)
  from public,anon,authenticated;
grant execute on function public.versioned_program(uuid,jsonb,uuid,jsonb) to authenticated;
