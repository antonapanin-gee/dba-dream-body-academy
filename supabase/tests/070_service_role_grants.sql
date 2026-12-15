-- service_role (Edge Functions, backend workers) must be able to use every
-- public table. The shim reproduces the hosted default ACL, which gives API
-- roles no DML on tables created by migrations (see supabase_shim.sql).
\set ON_ERROR_STOP 1
set client_min_messages = warning;

grant usage on schema tests to service_role;

-- Every public table, every DML privilege.
select tests.ok(
  not exists (
    select 1
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      cross join unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE']) as p(privilege)
     where n.nspname = 'public' and c.relkind = 'r'
       and not has_table_privilege('service_role', c.oid, p.privilege)),
  'service_role has SELECT/INSERT/UPDATE/DELETE on every public table');

-- A table created after the grant migration inherits the privileges.
create table public.tests_future_table (id int primary key);
alter table public.tests_future_table enable row level security;
select tests.ok(has_table_privilege('service_role', 'public.tests_future_table', 'SELECT,INSERT,UPDATE,DELETE'),
  'service_role gets DML on tables created by later migrations');
drop table public.tests_future_table;

-- The queries send-invite / accept-invite run through the service client.
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
set role service_role;
select tests.ok(tests.count_rows($$select account_role from public.profiles where account_role = 'trainer'$$) > 0,
  'service role reads profiles (send-invite trainer check)');
select tests.ok(tests.count_rows($$select id, full_name from public.profiles where account_role = 'client'$$) > 0,
  'service role reads client profiles (accept-invite, pending invitations)');
select tests.ok(tests.count_rows('select 1 from public.client_invitations') >= 0,
  'service role reads client_invitations (copy-link)');
select tests.ok(tests.count_rows('select 1 from public.trainer_clients') > 0,
  'service role reads trainer_clients');
reset role;

-- anon still has no table access at all.
select tests.ok(
  not exists (
    select 1
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind = 'r'
       and has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE')),
  'anon has no DML on public tables');

\echo 'All service_role grant assertions passed'
