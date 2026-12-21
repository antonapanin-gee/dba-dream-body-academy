-- Раунд 4, этап 2, пункт 6 (owner-approved 2026-12-21), дополнение DBA-M18: «Ссылка на отчёт» —
-- the client shares their progress report by a link that opens without signing in.
--
--   * A SNAPSHOT, not live data: create_report_link() builds the report (get_progress_report, as the
--     client) once and stores it in report_links.snapshot, keeping only the chosen sections (plus the
--     header and the summary). Whoever opens the link sees exactly that; newer data never leaks out.
--   * The token: 32 random bytes (two gen_random_uuid, base64url, 43 characters), returned ONCE and
--     put by the page only into the URL fragment (report.html#t=…), which never reaches a server or
--     a CDN log. The table keeps sha256(token) only.
--   * Expiry 7 / 14 / 30 days (no perpetual link); at most 20 links in force per client.
--   * get_shared_report(token): anon, SECURITY DEFINER — a valid, not revoked, not expired link gives
--     {report, sections, expires_at, created_at} and counts the opening; anything else gives ONE error
--     (P0002 «ссылка недействительна»): «no such link», «expired» and «revoked» look the same.
--   * revoke_report_link(id): the client or the link's author.
--   * Photos never go by link; nothing from the questionnaire or the chat (as in M18).
--   * report_exports.kind: 'pdf' (print / download, as before) or 'link'; a link is journaled too.
-- Open owner questions (files/round4-stage2-subplan.md, п. 6) — built as the narrow variant: only the
-- client creates links (not the trainer, not the club). Who sees what otherwise is unchanged.
-- Forward-only, additive.

-- ---------------------------------------------------------------------------
-- 1. The journal gets a kind.
alter table public.report_exports
  add column kind text not null default 'pdf' check (kind in ('pdf', 'link'));
comment on column public.report_exports.kind is
  'DBA-M18 (раунд 4, п. 6): pdf = printed / downloaded; link = a public link to the report was created.';

-- ---------------------------------------------------------------------------
-- 2. report_links.
create table public.report_links (
  id             uuid primary key default gen_random_uuid(),
  client_id      uuid not null references public.profiles (id) on delete cascade,
  created_by     uuid references public.profiles (id) on delete set null,
  token_hash     text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  period_from    date not null,
  period_to      date not null,
  sections       text[] not null
    check (sections <@ array['summary', 'weight', 'exercises', 'weeks', 'package']::text[] and 'summary' = any (sections)),
  snapshot       jsonb not null,
  expires_at     timestamptz not null,
  revoked_at     timestamptz,
  revoked_by     uuid references public.profiles (id) on delete set null,
  view_count     integer not null default 0 check (view_count >= 0),
  last_viewed_at timestamptz,
  created_at     timestamptz not null default now(),
  constraint report_links_period_chk check (period_to >= period_from),
  constraint report_links_expiry_chk check (expires_at > created_at and expires_at <= created_at + interval '30 days 1 minute')
);
create index report_links_client_idx on public.report_links (client_id, created_at desc);
comment on table public.report_links is
  'DBA-M18 (раунд 4, п. 6): public links to a progress report snapshot. Only sha256 of the token is stored; written by the RPCs only.';

alter table public.report_links enable row level security;
revoke all on public.report_links from public, anon, authenticated;
-- token_hash and snapshot are never readable through the table.
grant select (id, client_id, created_by, period_from, period_to, sections, expires_at, revoked_at, view_count, last_viewed_at, created_at)
  on public.report_links to authenticated;
grant select, insert, update, delete on public.report_links to service_role;
create policy report_links_select on public.report_links
  for select to authenticated
  using (client_id = (select auth.uid()) or created_by = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- 3. create_report_link.
create or replace function public.create_report_link(
  p_client_id uuid, p_from date, p_to date, p_sections text[], p_days integer default 14)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid      uuid := auth.uid();
  v_sections text[];
  v_report   jsonb;
  v_snapshot jsonb;
  v_token    text;
  v_id       uuid;
  v_expires  timestamptz;
begin
  -- Only the client, for their own report (open owner question: trainer / club links).
  if v_uid is null or p_client_id is distinct from v_uid or private.current_account_role() is distinct from 'client' then
    raise exception 'only the client can share their report by a link' using errcode = '42501';
  end if;
  if p_days is null or p_days not in (7, 14, 30) then
    raise exception 'a link lives 7, 14 or 30 days' using errcode = '22023';
  end if;
  if p_sections is null or 'photos' = any (p_sections)
     or not (p_sections <@ array['summary', 'weight', 'exercises', 'weeks', 'package']::text[]) then
    raise exception 'unknown or not shareable report section (photos never go by link)' using errcode = '22023';
  end if;
  perform private.check_report_period(p_from, p_to);
  if (select count(*) from public.report_links
       where client_id = v_uid and revoked_at is null and expires_at > now()) >= 20 then
    raise exception 'at most 20 links in force; revoke an old one first' using errcode = '22023';
  end if;
  select array_agg(s order by array_position(array['summary', 'weight', 'exercises', 'weeks', 'package']::text[], s))
    into v_sections
    from (select distinct s from unnest(array['summary']::text[] || p_sections) s) x;

  v_report := public.get_progress_report(p_client_id, p_from, p_to, false, 'package' = any (v_sections));
  -- Names only: account ids never go out by a public link.
  v_snapshot := jsonb_build_object(
    'client', jsonb_build_object('full_name', v_report -> 'client' ->> 'full_name'),
    'trainer', case when jsonb_typeof(v_report -> 'trainer') = 'object'
                    then jsonb_build_object('full_name', v_report -> 'trainer' ->> 'full_name') end,
    'period', v_report -> 'period',
    'generated_at', v_report -> 'generated_at', 'summary', v_report -> 'summary');
  if 'weight' = any (v_sections) then v_snapshot := v_snapshot || jsonb_build_object('weight', v_report -> 'weight'); end if;
  if 'exercises' = any (v_sections) then v_snapshot := v_snapshot || jsonb_build_object('exercises', v_report -> 'exercises'); end if;
  if 'weeks' = any (v_sections) then v_snapshot := v_snapshot || jsonb_build_object('weeks', v_report -> 'weeks'); end if;
  if 'package' = any (v_sections) then v_snapshot := v_snapshot || jsonb_build_object('package', v_report -> 'package'); end if;

  v_token := rtrim(translate(encode(decode(replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''), 'hex'),
                                    'base64'), '+/', '-_'), '=');
  v_expires := now() + make_interval(days => p_days);
  insert into public.report_links (client_id, created_by, token_hash, period_from, period_to, sections, snapshot, expires_at)
  values (p_client_id, v_uid, encode(sha256(convert_to(v_token, 'UTF8')), 'hex'), p_from, p_to, v_sections, v_snapshot, v_expires)
  returning id into v_id;

  insert into public.report_exports (client_id, generated_by, generated_by_name, period_from, period_to, sections, kind)
  select p_client_id, v_uid, p.full_name, p_from, p_to, v_sections, 'link'
    from public.profiles p where p.id = v_uid;

  return jsonb_build_object('id', v_id, 'token', v_token, 'expires_at', v_expires, 'sections', to_jsonb(v_sections));
end;
$$;
comment on function public.create_report_link(uuid, date, date, text[], integer) is
  'DBA-M18 (раунд 4, п. 6): the client creates a link to a snapshot of their report; returns the token once.';
revoke all on function public.create_report_link(uuid, date, date, text[], integer) from public, anon;
grant execute on function public.create_report_link(uuid, date, date, text[], integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. revoke_report_link.
create or replace function public.revoke_report_link(p_id uuid)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_l   record;
begin
  select id, client_id, created_by, revoked_at into v_l from public.report_links where id = p_id for update;
  if v_uid is null or v_l.id is null or (v_l.client_id is distinct from v_uid and v_l.created_by is distinct from v_uid) then
    raise exception 'only the client or the author revokes a link' using errcode = '42501';
  end if;
  if v_l.revoked_at is null then
    update public.report_links set revoked_at = now(), revoked_by = v_uid where id = p_id returning revoked_at into v_l.revoked_at;
  end if;
  return v_l.revoked_at;
end;
$$;
revoke all on function public.revoke_report_link(uuid) from public, anon;
grant execute on function public.revoke_report_link(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. get_shared_report: anyone with the token.
create or replace function public.get_shared_report(p_token text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_snapshot jsonb;
  v_sections text[];
  v_expires  timestamptz;
  v_created  timestamptz;
begin
  if p_token is not null and p_token ~ '^[A-Za-z0-9_-]{43}$' then
    update public.report_links
       set view_count = view_count + 1, last_viewed_at = now()
     where token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
       and revoked_at is null and expires_at > now()
    returning snapshot, sections, expires_at, created_at into v_snapshot, v_sections, v_expires, v_created;
  end if;
  if v_snapshot is null then
    raise exception 'ссылка недействительна' using errcode = 'P0002';
  end if;
  return jsonb_build_object('report', v_snapshot, 'sections', to_jsonb(v_sections),
                            'expires_at', v_expires, 'created_at', v_created);
end;
$$;
comment on function public.get_shared_report(text) is
  'DBA-M18 (раунд 4, п. 6): the snapshot behind a valid link (anon). Wrong, expired and revoked links give the same P0002.';
revoke all on function public.get_shared_report(text) from public;
grant execute on function public.get_shared_report(text) to anon, authenticated, service_role;
