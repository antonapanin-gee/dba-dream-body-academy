-- DBA-M01 foundation: extensions, private helper schema, shared enums and triggers.
-- Project: dba-dream-body-academy (ref swqysklvvyglrnfpmtsg).

create extension if not exists btree_gist with schema extensions;

-- Helper functions used by RLS policies live in a schema that is NOT exposed
-- through the Data API (only "public" and "graphql_public" are exposed).
create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated, service_role;

-- Shared enums ---------------------------------------------------------------
create type public.account_role as enum ('trainer', 'client', 'club');
create type public.club_member_role as enum ('owner', 'admin', 'trainer', 'client');
create type public.membership_status as enum ('invited', 'requested', 'active', 'declined', 'removed', 'left');
create type public.relationship_status as enum ('pending', 'active', 'declined', 'ended');
create type public.plan_status as enum ('draft', 'active', 'archived');

-- Generic updated_at trigger ---------------------------------------------------
create or replace function private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- True when the request comes from an end-user API role (anon/authenticated),
-- false for service_role, postgres and other privileged roles. Inside a
-- SECURITY DEFINER function current_user is the function owner, so the role
-- claim of the request JWT is consulted as well.
create or replace function private.is_end_user()
returns boolean
language sql
stable
set search_path = ''
as $$
  select current_user in ('anon', 'authenticated')
      or (current_user <> 'service_role'
          and coalesce(auth.role(), '') in ('anon', 'authenticated'));
$$;

-- Safe text -> uuid cast (returns null instead of raising).
create or replace function private.try_uuid(p text)
returns uuid
language plpgsql
immutable
set search_path = ''
as $$
begin
  return p::uuid;
exception when others then
  return null;
end;
$$;

grant execute on all functions in schema private to authenticated, service_role;

-- On hosted Supabase the auth service inserts into auth.users as
-- supabase_auth_admin; give it access to the helper schema so the signup
-- trigger function can always be resolved.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'supabase_auth_admin') then
    grant usage on schema private to supabase_auth_admin;
  end if;
end;
$$;
