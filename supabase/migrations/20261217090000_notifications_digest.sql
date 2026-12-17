-- DBA-M12 notifications: the `notifications` table, the message trigger and
-- the unread-digest plumbing (owner decisions, 2026-12-17, step A of the
-- client-card plan — the digest runs BEFORE the chat UI lands):
--
--   * every message creates one notification per recipient participant
--     (everyone except the sender, and only while the participant has not
--     muted the conversation);
--   * the Edge Function `notify-unread` e-mails a digest through Resend:
--     at most one e-mail per hour per conversation, and the e-mail carries
--     ONLY the unread count and a link to the conversation — never message
--     text or audio;
--   * `profiles.notify_email` (default true) lets a user turn the digest
--     off; the settings screen itself is not part of this step, the digest
--     only reads the flag;
--   * without the RESEND_API_KEY function secret the function answers
--     "disabled" and sends nothing; without the Vault entries below the
--     pg_cron tick never calls it. Nothing breaks either way.
--
-- Scheduling (hosted Supabase): pg_cron runs private.notify_unread_tick()
-- every 5 minutes; the tick reads the function URL and the shared secret
-- from Supabase Vault (`notify_unread_url`, `notify_cron_secret`) and posts
-- to the function with pg_net. The local validation cluster has neither
-- pg_cron/pg_net nor Vault, so scheduling is best-effort and guarded.

-- ---------------------------------------------------------------------------
-- profiles.notify_email — the digest opt-out flag (DBA-M12 reads it).
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column notify_email boolean not null default true;

comment on column public.profiles.notify_email is
  'DBA-M12: false = no unread-digest e-mails. The user toggles it on the settings screen; the digest only reads it.';

grant update (notify_email) on public.profiles to authenticated;

-- ---------------------------------------------------------------------------
-- notifications
-- ---------------------------------------------------------------------------
create table public.notifications (
  id                uuid primary key default gen_random_uuid(),
  user_id           uuid not null references public.profiles (id) on delete cascade,
  kind              text not null check (kind in ('message', 'voice_message', 'assigned_workout')),
  conversation_id   uuid references public.conversations (id) on delete cascade,
  message_id        uuid references public.messages (id) on delete cascade,
  workout_session_id uuid references public.workout_sessions (id) on delete cascade,
  read_at           timestamptz,
  emailed_at        timestamptz,
  created_at        timestamptz not null default now(),
  constraint notifications_payload_chk check (
    (kind in ('message', 'voice_message') and conversation_id is not null and message_id is not null)
    or (kind = 'assigned_workout' and workout_session_id is not null))
);
-- One notification per message per recipient (the trigger is the only writer).
create unique index notifications_message_user_uidx
  on public.notifications (message_id, user_id) where message_id is not null;
-- The digest scans for un-read, un-emailed rows; the in-app list (step B)
-- reads a user's newest rows.
create index notifications_pending_email_idx
  on public.notifications (user_id, conversation_id, created_at)
  where read_at is null and emailed_at is null;
create index notifications_user_created_idx
  on public.notifications (user_id, created_at desc);
comment on table public.notifications is
  'DBA-M12: one row per event per recipient. read_at is set by the recipient; emailed_at by the digest function (at most one e-mail per hour per conversation).';

alter table public.notifications enable row level security;
revoke all on public.notifications from anon, authenticated;
grant select on public.notifications to authenticated;
grant update (read_at) on public.notifications to authenticated;
grant select, insert, update, delete on public.notifications to service_role;

create policy notifications_select_own on public.notifications
  for select to authenticated
  using (user_id = (select auth.uid()));

create policy notifications_update_read_own on public.notifications
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- Trigger: a message notifies every non-muted participant except the sender.
-- SECURITY DEFINER: recipients have no INSERT grant on notifications.
-- ---------------------------------------------------------------------------
create or replace function private.notify_message_recipients()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.deleted_at is not null then
    return new;
  end if;
  insert into public.notifications (user_id, kind, conversation_id, message_id)
  select cp.user_id,
         case when new.kind = 'voice' then 'voice_message' else 'message' end,
         new.conversation_id,
         new.id
    from public.conversation_participants cp
   where cp.conversation_id = new.conversation_id
     and cp.user_id is distinct from new.sender_id
     and not cp.muted
  on conflict do nothing;
  return new;
end;
$$;

create trigger messages_notify after insert on public.messages
  for each row execute function private.notify_message_recipients();

revoke execute on function private.notify_message_recipients() from public, anon, authenticated;
grant execute on function private.notify_message_recipients() to service_role;

-- ---------------------------------------------------------------------------
-- Digest selection (called by the notify-unread Edge Function with the
-- service role only). The 1-e-mail-per-hour-per-conversation limit lives
-- here so it is covered by the SQL tests: a conversation drops out of the
-- candidates as soon as ANY of its notifications was e-mailed within the
-- last hour.
-- ---------------------------------------------------------------------------
create or replace function public.get_digest_candidates(
  p_min_age_seconds integer default 120,
  p_max_groups integer default 100
)
returns table (
  user_id uuid,
  conversation_id uuid,
  unread_count bigint,
  notification_ids uuid[],
  first_unread_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select n.user_id,
         n.conversation_id,
         count(*)::bigint,
         array_agg(n.id order by n.created_at),
         min(n.created_at)
    from public.notifications n
    join public.profiles p on p.id = n.user_id and p.notify_email
   where n.kind in ('message', 'voice_message')
     and n.read_at is null
     and n.emailed_at is null
     and n.created_at <= now() - make_interval(secs => greatest(p_min_age_seconds, 0))
     and not exists (
       select 1 from public.notifications e
        where e.user_id = n.user_id
          and e.conversation_id = n.conversation_id
          and e.emailed_at is not null
          and e.emailed_at > now() - interval '1 hour')
   group by n.user_id, n.conversation_id
   order by min(n.created_at)
   limit greatest(p_max_groups, 0);
$$;

create or replace function public.mark_digest_emailed(p_notification_ids uuid[])
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  update public.notifications
     set emailed_at = now()
   where id = any (p_notification_ids)
     and emailed_at is null;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke execute on function public.get_digest_candidates(integer, integer),
  public.mark_digest_emailed(uuid[])
  from public, anon, authenticated;
grant execute on function public.get_digest_candidates(integer, integer),
  public.mark_digest_emailed(uuid[])
  to service_role;

-- ---------------------------------------------------------------------------
-- pg_cron tick: POST to the notify-unread Edge Function every 5 minutes.
-- The function URL and the shared secret come from Supabase Vault so no
-- secret ever lands in a migration:
--   select vault.create_secret('https://<ref>.supabase.co/functions/v1/notify-unread', 'notify_unread_url');
--   select vault.create_secret('<same value as the NOTIFY_CRON_SECRET function secret>', 'notify_cron_secret');
-- Until both exist the tick is a no-op. The function body resolves the
-- vault/net names at run time, so this migration also applies on clusters
-- without Vault or pg_net (local validation).
-- ---------------------------------------------------------------------------
create or replace function private.notify_unread_tick()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text;
  v_secret text;
begin
  if not exists (select 1 from pg_extension where extname = 'pg_net') then
    return;
  end if;
  if to_regclass('vault.decrypted_secrets') is null then
    return;
  end if;
  select decrypted_secret into v_url
    from vault.decrypted_secrets where name = 'notify_unread_url';
  select decrypted_secret into v_secret
    from vault.decrypted_secrets where name = 'notify_cron_secret';
  if v_url is null or v_secret is null then
    return;
  end if;
  perform net.http_post(
    url := v_url,
    body := '{}'::jsonb,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-dba-cron-secret', v_secret));
end;
$$;

revoke execute on function private.notify_unread_tick() from public, anon, authenticated;
grant execute on function private.notify_unread_tick() to service_role;

do $$
begin
  begin
    create extension if not exists pg_cron;
  exception when others then
    raise notice 'DBA-M12: pg_cron is not available here (%); digest scheduling skipped', sqlerrm;
  end;
  begin
    create extension if not exists pg_net;
  exception when others then
    raise notice 'DBA-M12: pg_net is not available here (%); digest scheduling skipped', sqlerrm;
  end;
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    if exists (select 1 from cron.job where jobname = 'dba-notify-unread') then
      perform cron.unschedule('dba-notify-unread');
    end if;
    perform cron.schedule('dba-notify-unread', '*/5 * * * *',
      'select private.notify_unread_tick()');
  end if;
end;
$$;
