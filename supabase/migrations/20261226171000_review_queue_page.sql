-- DBA-M20: opt-in keyset pagination. Keep list_review_queue and its callers unchanged.
create function public.list_review_queue_page(
  p_kind text default null,
  p_client_id uuid default null,
  p_limit integer default 100,
  p_after_time timestamptz default null,
  p_after_id uuid default null,
  p_after_kind text default null
)
returns table (
  kind              text,
  id                uuid,
  client_id         uuid,
  client_name       text,
  client_avatar_url text,
  submitted_at      timestamptz,
  title             text,
  scheduled_on      date,
  summary           jsonb,
  total_count       bigint
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
#variable_conflict use_column
begin
  if p_kind is not null and p_kind not in ('workout', 'checkin', 'video') then
    raise exception 'unknown kind: %', p_kind using errcode = '22023';
  end if;
  if num_nonnulls(p_after_time, p_after_id, p_after_kind) not in (0, 3)
     or p_after_kind not in ('workout', 'checkin') then
    raise exception 'invalid review queue cursor' using errcode = '22023';
  end if;

  return query
  -- Only carry keys through the count and sort. Compute summaries for the page below.
  with clients as (
    select tc.trainer_id, tc.client_id
      from public.trainer_clients tc
     where tc.trainer_id = (select auth.uid()) and tc.status = 'active'
       and (p_client_id is null or tc.client_id = p_client_id)
  ), items as (
    select 'workout'::text as kind, s.id, s.client_id, s.completed_at as submitted_at
      from clients c
      join public.workout_sessions s on s.client_id = c.client_id and s.trainer_id = c.trainer_id
     where (p_kind is null or p_kind = 'workout')
       and s.source = 'trainer' and s.status = 'completed' and s.reviewed_at is null
       and s.completed_at >= (select private.review_queue_starts_at())
    union all
    select 'checkin'::text, r.id, r.client_id, r.submitted_at
      from clients c
      join public.checkin_schedules cs on cs.client_id = c.client_id and cs.trainer_id = c.trainer_id
      join public.checkin_responses r on r.schedule_id = cs.id and r.client_id = c.client_id
     where (p_kind is null or p_kind = 'checkin')
       and r.reviewed_at is null and r.submitted_at >= (select private.review_queue_starts_at())
  ), counted as (
    select i.*, count(*) over () as total_count from items i
  ), page as materialized (
    select q.* from counted q
     where p_after_time is null
        or (q.submitted_at, q.id, q.kind) > (p_after_time, p_after_id, p_after_kind)
     order by q.submitted_at, q.id, q.kind
     limit greatest(1, least(coalesce(p_limit, 100), 200))
  )
  select i.kind, i.id, i.client_id, p.full_name, p.avatar_url, i.submitted_at,
         coalesce(w.title, cs.title), coalesce(w.scheduled_on, r.due_on),
         case when i.kind = 'workout' then
           jsonb_build_object(
             'sets_done', (select count(*) from public.session_sets st join public.session_exercises se on se.id = st.session_exercise_id
                            where se.session_id = w.id and st.is_completed),
             'sets_planned', (select count(*) from public.session_sets st join public.session_exercises se on se.id = st.session_exercise_id
                               where se.session_id = w.id),
             'effort', w.perceived_effort,
             'energy', w.energy_level,
             'fatigue', w.fatigue_level,
             'next_load', w.next_load,
             'comment', left(w.client_notes, 300),
             'progress', coalesce((
               select jsonb_agg(jsonb_build_object('name', x.name, 'was', x.was, 'now', x.now) order by x.position)
                 from (
                   select y.name, y.position, y.was, y.now
                     from (
                       select se.name, se.position,
                              (select max(st.weight_kg) from public.session_sets st
                                where st.session_exercise_id = se.id and st.is_completed) as now,
                              (select max(st2.weight_kg) from public.session_sets st2
                                where st2.is_completed and st2.session_exercise_id = (
                                  select se2.id from public.session_exercises se2
                                    join public.workout_sessions s2 on s2.id = se2.session_id
                                   where s2.client_id = w.client_id and se2.exercise_id = se.exercise_id
                                     and s2.status = 'completed' and s2.completed_at < w.completed_at
                                     and exists (select 1 from public.session_sets st3 where st3.session_exercise_id = se2.id and st3.is_completed)
                                   order by s2.completed_at desc
                                   limit 1)) as was
                         from public.session_exercises se
                        where se.session_id = w.id and se.exercise_id is not null
                     ) y
                    where y.now is not null and y.was is not null
                    order by y.position
                    limit 3
                 ) x), '[]'::jsonb)
           )
         else jsonb_build_object('questions', cs.questions_snapshot, 'answers', r.answers)
         end as summary, i.total_count
    from page i
    left join public.profiles p on p.id = i.client_id
    left join public.workout_sessions w on i.kind = 'workout' and w.id = i.id
    left join public.checkin_responses r on i.kind = 'checkin' and r.id = i.id
    left join public.checkin_schedules cs on cs.id = r.schedule_id
   order by i.submitted_at, i.id, i.kind;
end;
$$;

comment on function public.list_review_queue_page(text, uuid, integer, timestamptz, uuid, text) is
  'DBA-M20: total_count counts the filtered queue before the exclusive (submitted_at, id, kind) cursor.';
revoke all on function public.list_review_queue_page(text, uuid, integer, timestamptz, uuid, text) from public, anon;
grant execute on function public.list_review_queue_page(text, uuid, integer, timestamptz, uuid, text) to authenticated, service_role;
