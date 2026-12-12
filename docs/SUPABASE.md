# Supabase backend — setup, auth/RLS and deployment

Project: **dba-dream-body-academy**, ref **`yhojzgomqmqvudcmnnob`**,
URL `https://yhojzgomqmqvudcmnnob.supabase.co`.

## Layout

```
supabase/
  config.toml                 CLI config (validated with Supabase CLI 3.6.0)
  migrations/
    20261211090000_foundation.sql                   extensions, private schema, enums, helpers
    20261211090100_accounts_clubs_relationships.sql M01–M04: profiles, intakes, clubs, memberships, trainer_clients, auth trigger, RPCs
    20261211090200_chat_voice_messages.sql          M09–M10: conversations, participants, messages, voice bucket + storage policies, realtime
    20261211090300_nutrition_kbju.sql               M07: nutrition plans, daily targets, foods, meal entries, daily summary RPC
    20261211090400_workouts.sql                     M05–M06: exercises, templates, plans, sessions, exercises, sets, template->session RPC
  seed.sql                    global exercise + food catalogues (no users, no secrets)
  tests/
    supabase_shim.sql         LOCAL ONLY: minimal auth/storage/roles so migrations run on plain Postgres
    010_rls_and_flows.sql     83 RLS and flow assertions
scripts/validate-sql.sh       throwaway Postgres cluster: shim + migrations + seed + tests + "RLS on every table" check
js/supabase/                  browser modules (auth, accounts, voice chat, nutrition, workouts)
```

## Environment variable names

| Name | Where | Secret? |
|---|---|---|
| `SUPABASE_URL` | browser config / `.env` | no |
| `SUPABASE_ANON_KEY` | browser config `supabase-config.js` (committed publishable key) / `.env` | no (public by design, protected by RLS) |
| `SUPABASE_PROJECT_REF` | CI / `.env` | no (`yhojzgomqmqvudcmnnob`) |
| `SUPABASE_ACCESS_TOKEN` | GitHub Actions secret / local shell | **yes** |
| `SUPABASE_DB_PASSWORD` | GitHub Actions secret / local shell | **yes** |
| `SUPABASE_SERVICE_ROLE_KEY` | backend workers only (Edge Function secrets) | **yes — never in the browser or repo** |

`.env.example` lists the names with placeholders. `npm run check:secrets` fails if a key, token
or password-bearing DB URL appears in tracked files.

## Apply migrations to `yhojzgomqmqvudcmnnob`

### Option A — GitHub Actions (recommended, secrets stay in GitHub)
1. Repository → Settings → Secrets and variables → Actions → add
   `SUPABASE_ACCESS_TOKEN` and `SUPABASE_DB_PASSWORD`
   (optionally scope them to an Environment named `production`).
2. Actions → **Supabase deploy** → Run workflow with `dry_run = true`, review the list,
   run again with `dry_run = false` (and `include_seed = true` the first time if you want the
   global catalogues).

### Option B — local CLI
```bash
export SUPABASE_ACCESS_TOKEN=...   # from your password manager, not from chat
npx supabase@3.6.0 db push --remote=yhojzgomqmqvudcmnnob --password "$SUPABASE_DB_PASSWORD" --dry-run
npx supabase@3.6.0 db push --remote=yhojzgomqmqvudcmnnob --password "$SUPABASE_DB_PASSWORD" --yes
```

### Option C — SQL editor
Paste each file of `supabase/migrations/` **in order** into Dashboard → SQL Editor and run it
(then optionally `supabase/seed.sql`). The CLI migration history will not know about them;
prefer A or B.

### After applying
- Dashboard → Authentication → URL Configuration: Site URL `https://dba.geepix.art`,
  redirect URLs as in `config.toml`.
- Dashboard → Storage: bucket `voice-messages` should exist and be **Private**.
- Dashboard → Database → Publications: `supabase_realtime` includes `messages`,
  `conversation_participants`.
- Run the Security Advisor; expected: no "RLS disabled" findings.

## Local validation

```bash
npm ci
npm run check          # secrets scan + typecheck + unit tests + SQL validation
```
`npm run test:sql` needs PostgreSQL ≥ 15 server binaries (`initdb`, `pg_ctl`) and `psql`; no
Docker and no network. With Docker available you can instead run `npx supabase@3.6.0 start`
and `npx supabase@3.6.0 db reset` for a full local stack.

## Auth & RLS model

- **Auth:** Supabase Auth (email+password, magic link). Sign-up passes
  `account_role` (`trainer` | `client` | `club`), `full_name`, `locale` in user metadata; the
  `on_auth_user_created` trigger creates `public.profiles`. The browser uses only the
  anon/publishable key (`js/supabase/config.js` refuses service-role and `sb_secret_` keys).
- **Grants:** `anon` has no table privileges in our tables and no EXECUTE on our RPCs.
  `authenticated` gets explicit, often column-level, grants (e.g. profiles: only editable
  columns; messages: no UPDATE/DELETE, transcript columns not insertable).
- **RLS:** enabled on **every** public table (checked by `validate-sql.sh`). Policies use
  `SECURITY DEFINER` helpers in the non-exposed `private` schema
  (`is_trainer_of`, `is_client_of`, `is_club_admin`, `is_club_owner`, `is_club_member`,
  `can_message`, `can_view_profile`, `is_conversation_participant`, `can_access_session`, …),
  all with `search_path = ''` and keyed on `auth.uid()`.
- **State transitions** (accepting invites, ending relationships, marking read, deleting
  messages) go through RPCs that check the caller; tables have no UPDATE policy for them.

| Data | Owner | Active trainer | Club admin | Others |
|---|---|---|---|---|
| profile (client) | rw (own cols) | r | r (members) | – |
| profile (trainer) | rw | – | r | r (directory) |
| client intake | rw | r | – | – |
| nutrition plan / targets | r (non-draft) | rw | – | – |
| meal diary | rw | r | – | – |
| workout templates | – | rw (own) | – | – |
| workout sessions / sets | rw | rw | – | – |
| conversations / messages / voice files | participants only | | | – |
| clubs | directory r | | rw (admin), delete (owner) | r |
| memberships | own r | | rw via RPC | active staff r |

Ending a trainer–client relationship immediately removes the trainer's access (tested).

## Known limitations / next steps
- Remote project not yet migrated from this environment (see README "Status").
- `index.html` still uses localStorage; next increment wires screens to `js/supabase/*`.
- Transcription worker, notifications (M12), scheduling (M11), billing (M13), progress (M08),
  analytics (M14) are specified in `MODULES.md` only.
