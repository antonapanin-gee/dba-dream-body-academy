-- Server-side role privileges on public tables (DBA-M04 invitation fix).
--
-- Hosted projects no longer give the API roles DML on tables a migration
-- creates: on yhojzgomqmqvudcmnnob the default ACL for tables owned by
-- `postgres` grants anon/authenticated/service_role only TRUNCATE, REFERENCES,
-- TRIGGER and MAINTAIN. Earlier migrations granted `authenticated` explicitly
-- but never `service_role`, so every Edge Function query through the service
-- client failed with "42501 permission denied" - send-invite's trainer check
-- on public.profiles first ("Не удалось создать приглашение").
--
-- service_role is the server-only role (Edge Functions, backend workers; it
-- bypasses RLS and is never shipped to the browser), so it gets plain DML on
-- every public table, now and for tables created by later migrations.
-- anon and authenticated keep their explicit, least-privilege grants.

grant select, insert, update, delete on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;

alter default privileges for role postgres in schema public
  grant select, insert, update, delete on tables to service_role;
alter default privileges for role postgres in schema public
  grant usage, select on sequences to service_role;
