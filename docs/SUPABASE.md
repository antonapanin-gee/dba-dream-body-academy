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
    20261213100000_client_invitations.sql               M04: client invitations, token RPCs and RLS
    20261213110000_client_invitation_resend_and_links.sql M04: encrypted link recovery and resend cooldown
    20261215090000_service_role_table_grants.sql        service_role DML on public tables (Edge Functions)
    20261216120000_client_intake_questionnaire.sql      M02/M08: questionnaire answers (goal, experience, workouts/week), body_measurements + weight-history trigger
    20261219110000_intake_seven_blocks.sql              M02 правка 3: client_intakes.answers (7 blocks, jsonb) + goal «health»; legacy free text → answers.legacy
    20261219120000_big_muscle_groups.sql                M05 правка 4: exercises.big_group (8 big filter groups, cardio by type) + list_favorite_exercises.big_group
    20261219130000_overdue_sessions.sql                 M06 правка 5: get_trainee_progress.upcoming keeps overdue planned workouts (30 days) for «просрочена»
    20261219140000_avatars.sql                          M01/M02 правка 6: Storage bucket «avatars» (public, 1 MB, jpeg/png/webp; own folder only), avatar_url check, get_chat_inbox.other_avatar_url
    20261219150000_progress_photos.sql                  M08 правка 7: progress_photos + private bucket «progress-photos» (client + active trainer while photos_visible_to_trainer), seen marks, notification progress_photo, messages.progress_photo_id
    20261220090000_trainer_verification_invites.sql     M01/M04 round 3 stage 1: private.platform_admins, profiles.trainer_verified_at/_by (existing trainers grandfathered, reset on role change), directory + invite gated on verification, admin RPCs, client_invitations.token_version (v2 = INVITATION_TOKEN_KEY, accept needs a confirmed e-mail) + verification_sent_at throttle
    20261220100000_client_packages.sql                  M16 round 3 stage 2: client_packages (one active per pair, RLS read-only, RPCs create/update/paid/adjust/close by a verified trainer), workout_sessions.package_id (trigger uses one session when an assigned workout is completed)
    20261220110000_workout_reminders.sql                M17 round 3 stage 2: workout_sessions.scheduled_at (set_session_time), trainer_reminder_settings, notifications kind workout_reminder (day/hour, unique), queue_workout_reminders + pg_cron dba-workout-reminders, claim/release_reminder_email for notify-unread
    20261220120000_client_packages_delete_fix.sql       M16 fix (live check): deleting a package or its trainer clears workout_sessions.package_id (trigger lets the «set null» through; FK check deferred to commit); dangling references cleared
    20261221090000_progress_report.sql                  M18 round 3 stage 3: get_progress_report (client or active trainer, photos/package only when asked), report_exports + log_report_export
    20261221100000_club_verification.sql                M19-1: clubs.verified_at/_by, platform admin verifies clubs (list_club_verifications, set_club_verified); unverified clubs hidden and cannot add trainers or clients; private.is_club_staff / is_club_trainer helpers
    20261221110000_club_links.sql                       M19-2: invite_club_member (trainer by id, admin by e-mail — owner only), request_to_join_club, attach_link_to_club / respond_club_link / detach_link_from_club (client consent), get_club_overview (staff: names, no e-mail), trainer leaving clears the club from links
    20261221120000_club_packages_reminders.sql          M19-3: client_packages.club_id (trigger), club staff read and mark club packages paid (set_package_paid), club_reminder_defaults + set_club_reminder_defaults, private.effective_reminders in the reminder queue and e-mail claim, get_club_overview + packages / reminder_defaults
    20261221130000_club_consents_dashboard.sql          M19-4: club_client_consents + grant/revoke (client only), the club branch of get_progress_report / log_report_export (consent, never photos), get_club_dashboard (aggregates), club_audit_log + triggers + list_club_audit; deleting a club clears client_packages.club_id
  functions/
    send-invite/                                        authenticated trainer invitation + Auth email
    accept-invite/                                      token / verified-e-mail acceptance and trainer-client link
    notify-unread/                                      DBA-M12 unread-digest sender (pg_cron -> pg_net, Resend)
    _shared/pending-invitations.js                      token-less acceptance (unit-tested from Node)
    _shared/failure-log.js                              sanitised stage-tagged error logs (unit-tested)
    _shared/invitation-token.js                         token, hash, AES-GCM sealing and the exact RPC payload
    _shared/build-info.ts                               X-DBA-Build marker ('dev'; CI stamps the commit)
    _shared/                                            Edge Function CORS and authentication helpers
  seed.sql                    global exercise + food catalogues (no users, no secrets)
  tests/
    supabase_shim.sql         LOCAL ONLY: minimal auth/storage/roles so migrations run on plain Postgres
    010_rls_and_flows.sql     83 RLS and flow assertions
    0x0_*.sql                 feature assertions; 070_service_role_grants.sql guards service_role grants
scripts/sql-invite-payload-test.mjs  generated SQL test: send-invite's real payload -> issue_client_invitation
scripts/validate-sql.sh       throwaway Postgres cluster: shim + migrations + seed + tests + "RLS on every table" check
js/supabase/                  browser modules (auth, accounts, intake, voice chat, nutrition, workouts)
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

## Client invitations

`send-invite` creates a seven-day `client_invitations` row, stores a SHA-256 token hash and an
AES-GCM-encrypted copy of the token, and returns the `/?invite=<token>` link to the signed-in trainer.
The encryption key is the Edge Function secret `INVITATION_TOKEN_KEY` (legacy v1 rows: derived from the
service-role key; see «Invitation security» below); plaintext tokens are
never stored or returned by table queries. A trainer can copy the original pending link without
sending another email. Resends reuse the pending row and are rate-limited to one per 24 hours.
It sends new-account
invitations with Supabase Auth's Invite User template; for an existing account it requests a
Supabase Auth magic link. If either email request fails, the invitation link is still returned
for the trainer to copy and share. `accept-invite` verifies the token, expiry, email, and client
account, then activates or reuses the `trainer_clients` row. A new client can set a password from
the invitation page, so accepting the trainer's link does not depend on the invitation email.
Raw tokens are returned only to the trainer by `send-invite` and its authenticated copy-link action;
they are never returned by invitation table queries. Encrypted token material is cleared when an
invitation is accepted, expired, or revoked. The database records delivery state and a sanitized
provider error code, not the provider response or personal data.

Both functions log failures to the project's function logs with the failing stage and the
error code and message only (`_shared/failure-log.js`: e-mails, tokens and JWTs masked, `details`
never logged), e.g. `send-invite failed {"stage":"profile","code":"42501",...}`. `send-invite`
also logs why an e-mail was not sent (`send-invite degraded {"stage":"email-invite",...}`).
Every response carries `X-DBA-Build: <commit>`.

### Invitation security (round 3, stage 1 — v1.8.0)

**Separate token key.** New invitations (`token_version = 2`) are sealed with the Edge Function
secret `INVITATION_TOKEN_KEY` (64 hex characters = 32 random bytes, AES-256-GCM), not with a key
derived from the service-role key. The secret is created once by the «Supabase app check» task
`set-invitation-key` (`openssl rand -hex 32` inside the runner, masked, sent straight to
`POST /v1/projects/{ref}/secrets`; never printed, never overwritten when it already exists). The
deploy workflow refuses to deploy functions while it is missing. Rows issued before v1.8.0 stay
`token_version = 1` and are still opened with the legacy derived key until they expire (≤ 7 days)
or are resent (a resend re-seals them as v2).
*Rotation:* delete the secret in Supabase → Edge Functions → Secrets and run `set-invitation-key`
again; pending v2 links can then no longer be copied (resend issues a new link).

**Trainer verification.** `account_role = 'trainer'` is self-declared at sign-up, so it is no longer
enough on its own. A trainer is *verified* when `profiles.trainer_verified_at` is set; only a
**platform admin** (`private.platform_admins`, no API access to the table) can set or withdraw it
(`set_trainer_verified`, page `#/admin/trainers`, flag `trainerVerification`). Unverified trainers:
are hidden from the trainer directory (`private.can_view_profile`), cannot insert/update
`client_invitations` (RLS) nor call `issue_client_invitation` (`trainer_not_verified`), cannot be
the trainer of a new in-app link request (`trainer_clients` insert policy, either side asks) nor
accept a client's request (`respond_trainer_client`), and `send-invite` answers 403 before any
e-mail or link. Links that already exist keep working when a verification is withdrawn
(withdrawing stops new clients, it is not a ban). Trainers that existed before the migration were
verified by it. A role change clears the verification (trigger). Add the owner as admin once in the
SQL editor:
```sql
insert into private.platform_admins (user_id) select id from auth.users where email = '<owner e-mail>';
```

**Club verification (DBA-M19-1, `20261221100000`).** A club account is self-declared too, so a new
club is *pending* until a platform admin sets `clubs.verified_at` (`set_club_verified`, page
`#/admin/clubs`, flag `clubMode`; the admin sees the owner's name and e-mail through
`list_club_verifications`). A pending club is visible only to its own members, its creator and the
platform admin, and nobody can be invited into it or ask to join it (`club_memberships` insert
policy), nor can it be the club of a new trainer–client link. Withdrawing the verification hides the
club and stops new members; existing memberships and links stay. Solo trainers (no club) are not
affected at all (`supabase/tests/260_solo_trainer_unchanged.sql`).

**Club staff, trainers and clients (DBA-M19-2, `20261221110000`).** The club screen `#/club`
(flag `clubMode`) reads `get_club_overview(club)` — owner / admin only: members (name, avatar,
role, status) and the club's clients (name, avatar, trainer) — never an e-mail, phone, the
questionnaire, weight or photos. Staff invite **verified** trainers (`invite_club_member`, the
trainer accepts on «Мои подопечные»); only the owner invites an **admin**, by the e-mail of a
club account. A verified trainer may ask to join from the club directory (`request_to_join_club`).
A client becomes the club's client only by consent: the trainer proposes (`attach_link_to_club`),
the client agrees or declines (`respond_club_link`); trainer, client or staff can take the link out
of the club (`detach_link_from_club`) — the trainer–client link itself stays. When a trainer
leaves or is removed, the club is cleared from all their links and proposals (owner's decision
2026-12-21: clients stay with the trainer). `trainer_clients.club_id` / `club_proposed_id` change
only inside these functions (trigger `trainer_clients_club_guard`). Live check: app check →
`club-e2e`.

**Club packages and reminder defaults (DBA-M19-3, `20261221120000`).** A package gets
`club_id` from the active trainer–client link when it is made (trigger `client_packages_club`;
clients cannot set it), and the active packages follow the client into the club when the client
agrees (`respond_club_link`). The club's owner and admins read those packages (policy
`client_packages_club_select`, only while the link is still in the club) and may mark them paid
or unpaid like the trainer (`set_package_paid`, owner's decision 4; `paid_marked_by` records who).
`club_reminder_defaults` (one row per club, `set_club_reminder_defaults` — staff only; club
trainers read it) is used by the reminder queue and the e-mail claim through
`private.effective_reminders(trainer, client)`: the trainer's own settings if saved, otherwise the
defaults of the club the link is in, otherwise nothing. When the trainer leaves the club or the
link leaves it, the club can no longer mark the package and its defaults stop applying.

**Consent, club report, dashboard, journal (DBA-M19-4, `20261221130000`).** The club never reads
a client's body or health data without the client's own consent (owner's decision 3):
`club_client_consents` (scope `progress`) is written only by `grant_club_consent` (the client, for a
club their active link is in) and `revoke_club_consent` (the client), and the link trigger revokes it
when the link leaves the club or ends. `private.can_view_progress_report` gains the club branch
`private.club_sees_progress`: the club's owner / admin may build and log the M18 report while the
consent is in force; for the club the report never carries photos (`photos_hidden`), the questionnaire
or chat, and `viewer` = `club`. There is no direct club policy on `body_measurements` or photos.
`get_club_dashboard(club, from, to)` (staff only; default the last 30 days) returns aggregates over
the club's links only: trainers (club clients, due / done workouts), active clients, adherence,
retention (a completed workout in each of the last 4 weeks), packages (active / unpaid / ending).
`club_audit_log` is written by triggers (memberships, club links, club payments, reminder defaults,
club report exports) and by the consent RPCs; the club's staff and the platform admin read it,
`list_club_audit` adds the actor's and the target's names (no e-mail).

**Leaked links (token hijack).** A v2 link alone no longer creates or claims an account:
- without a session, `accept-invite` sends a Supabase Auth e-mail (invite / magic link) to the
  **invited address** and answers `check_email` (at most once per 5 minutes per invitation,
  `claim_invitation_verification_email`); someone holding only the link learns nothing and gets
  no session;
- an existing account may still sign in with its password on the invitation page;
- `accept_client_invitation` accepts a v2 invitation only for a user with a **confirmed** e-mail
  equal to the invited one.
Lifetime (7 days) and one-time use are unchanged: an accepted, expired or revoked invitation is
rejected and its encrypted token cleared. The client UI part is behind flag `inviteHardening`
(off → the old form with a required password; the server rules stay on).

### E-mail delivery via Resend (DBA-M12/M01, applied 2026-12-18)

**Applied 2026-12-18 (owner: «ключ на месте»):** `set-smtp` → Auth custom SMTP
`smtp.resend.com:465`, sender `DBA — Dream Body Academy <noreply@mail.geepix.art>`, 30 e-mails/h;
function secrets `RESEND_API_KEY` / `RESEND_FROM` / `NOTIFY_CRON_SECRET` and both Vault entries
set. `set-email-change` → Russian e-mail change, invitation and sign-in letters accepted
(read-back `russian_*: true`). Live check `email-e2e` (`scripts/e2e-email.mjs`, recipients
Resend's test inbox `delivered+…@resend.dev`): registration letter sent, e-mail change — one
letter to the new address only, invitation `email_status: "sent"`, the digest tick answered
`{ sent: 1, failed: 0 }` and a second message in the same hour was not e-mailed; test users
deleted. **2026-12-19:** the sign-up confirmation («DBA: подтвердите e-mail»,
`confirmation.html`) and password reset («DBA: сброс пароля», `recovery.html`) letters are Russian
too — all five Auth letters; quick live check `email-auth-e2e` (registration + password reset).

**State before Resend (`inspect`, 2026-12-18):** no custom SMTP (`smtp_host` empty, the
built-in Supabase mailer), `rate_limit_email_sent = 2`, `mailer_secure_email_change_enabled =
false`; the Auth letters are the default English ones (the Russian template was refused with
`entitlement_required` — the free tier allows custom letters only with custom SMTP); the digest
function secrets `RESEND_API_KEY` / `RESEND_FROM` / `NOTIFY_CRON_SECRET` and the Vault entries are
not set; repository secrets `SMTP_*` are not set. The Gmail SMTP recorded for 2026-12-15 was
never saved on this project. The built-in mailer only delivers to members of the Supabase
organisation, a few messages per hour, so a client's address normally gets no e-mail:
`send-invite` answers `email_status: "failed"` and the trainer copies the link instead.
Creating the invitation, the copy-link button and acceptance all work without SMTP.

**One key, one place.** The owner creates a Resend API key (*Sending access*, domain
`mail.geepix.art`, verified in Resend → Domains) and stores it **only** as the repository secret
`RESEND_API_KEY` (Settings → Secrets and variables → Actions). It never goes into the chat or the
repository. The workflow then spreads it through the Management API:

1. Actions → **Supabase app check** → `set-smtp` (optional `email_rate_limit`, default 30/h):
   prints a masked snapshot first, then sets Auth custom SMTP — `smtp.resend.com:465`, user
   `resend`, password = the key, sender `DBA — Dream Body Academy <noreply@mail.geepix.art>` —
   and the digest: function secrets `RESEND_API_KEY`, `RESEND_FROM` (the same sender) and a fresh
   random `NOTIFY_CRON_SECRET`, plus the Vault entries `notify_unread_url` / `notify_cron_secret`
   (same value). Reads back names and flags only. Without the secret it fails and changes nothing.
2. `set-email-change` — Russian letters from `supabase/templates/` (also in `config.toml`):
   e-mail change «DBA: подтвердите новый e-mail», invitation «DBA: приглашение от тренера»
   (`send-invite` → `inviteUserByEmail`), sign-in link «DBA: вход в аккаунт» (existing users →
   `signInWithOtp`), sign-up confirmation «DBA: подтвердите e-mail», password reset «DBA: сброс
   пароля». All keep `{{ .ConfirmationURL }}`; with custom SMTP on, the read-back fails unless all
   five are Russian.
3. Checks: `inspect` (`custom_smtp_configured: true`, `russian_body: true` for all three letters,
   function secrets and Vault entries «set»), `profile-e2e`, `invite-e2e`; the owner: invite a
   real address and change the e-mail to a real one — both letters arrive in Russian from
   `noreply@mail.geepix.art`; the unread digest arrives within 10–15 minutes (checklist below).

**Rollback:** `restore-smtp` — Auth back to the built-in mailer with 2 e-mails per hour, the
digest function secrets and Vault entries removed (the function answers `{ disabled: true }`).
The Russian templates may stay; with the built-in mailer the project uses the default letters.
The older `SMTP_*` repository secrets are no longer used. Once SMTP is on, each `invite-e2e` /
deploy smoke-test run sends one invitation to a reserved `@example.com` test address, which bounces.

### Landing from e-mail links

`{{ .ConfirmationURL }}` verifies the link and redirects to the app with
`#access_token=…&type=invite|recovery|magiclink` (or `#error=…&error_code=otp_expired` for an
expired or reused link). The app routes these to `#/auth/complete` (DBA-M01): set password and name
(invite), set a new password (recovery, requested from «Забыли пароль?» on `account.html`) or accept
pending invitations (magic link). The redirect must be in the project's allowed redirect URLs
**with the `/**` wildcard** — `https://app.fitoplatform.com/**` and the GitHub Pages `/**` URL (see
`config.toml`). Without it GoTrue falls back to the Site URL and drops `?invite=<token>`; the app
then accepts the pending invitations for the client's verified e-mail through `accept-invite`
(`list-pending` / `accept-pending`); the **Supabase deploy** workflow deploys it (see
"Deploy Edge Functions" below).

The `supabase-app-check` workflow's `inspect` task prints `site_url` and `uri_allow_list`;
`set-auth-urls` sets the allow-list. `npm run test:auth-landing` (needs Playwright) drives the
landing screens with a stubbed supabase-js.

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

### Deploy Edge Functions

The **Supabase deploy** workflow's `functions` job deploys `send-invite`, `accept-invite` and `notify-unread`:

- automatically on every push to `main` that touches `supabase/functions/**` or
  `supabase/config.toml` (migrations are **not** applied on push);
- after a manual run with `dry_run = false` (and `deploy_functions`, default on), once the
  migrations are applied.

It stamps `_shared/build-info.ts` with the commit, runs
`supabase functions deploy send-invite accept-invite notify-unread --remote=yhojzgomqmqvudcmnnob --use-api`
(`verify_jwt` from `config.toml`: `send-invite` true, `accept-invite` and `notify-unread` false), then verifies:

1. each function's live `version` rose, `updated_at` is from this run, `verify_jwt` matches;
2. the re-downloaded live source carries the commit SHA and the current code markers;
3. `scripts/e2e-invite.mjs`: a temporary trainer invites a temporary client, the client accepts
   the link, the trainer sees an active client, every response has `X-DBA-Build = <commit>`.
   Skipped with a warning while a migration in the repo is not yet applied on the project.

Local alternative: `npx supabase@3.6.0 functions deploy send-invite accept-invite notify-unread
--remote=yhojzgomqmqvudcmnnob --use-api` with `SUPABASE_ACCESS_TOKEN` exported.

### Unread e-mail digest (DBA-M12, migration `20261217090000`)

How it works: a trigger on `messages` writes a `notifications` row for every
non-muted participant except the sender. pg_cron runs
`private.notify_unread_tick()` every 5 minutes; the tick POSTs to the
`notify-unread` Edge Function via pg_net, and the function sends one Resend
e-mail per (user, conversation) group — **at most one per hour per
conversation**, only the unread count and a `#/chat/<id>` link, never message
text or audio. Users with `profiles.notify_email = false` are skipped.

**Resend (2026-12-18):** the steps below are automated by `set-smtp` (see «E-mail delivery via
Resend» above) — the owner only stores the key as the repository secret `RESEND_API_KEY`.

**State on the live project (2026-12-17): deployed but DISABLED.** The
function secrets contain no `RESEND_API_KEY` and no `NOTIFY_CRON_SECRET`
(checked with `diagnose-invites`), and the Vault entries are not set, so the
tick never fires and the function would answer `{ "disabled": true }` anyway.
Nothing is sent and nothing breaks. To turn the digest on, the owner:

1. Creates a Resend account/API key and a verified sender domain (or starts
   with Resend's `onboarding@resend.dev`, which only delivers to the Resend
   account owner's own address).
2. Dashboard → Edge Functions → Secrets (or `supabase secrets set`):
   `RESEND_API_KEY`, `NOTIFY_CRON_SECRET` (any long random string),
   optionally `RESEND_FROM` (e.g. `DBA <noreply@your-domain>`).
3. Dashboard → SQL Editor (Vault UI works too):
   ```sql
   select vault.create_secret('https://yhojzgomqmqvudcmnnob.supabase.co/functions/v1/notify-unread', 'notify_unread_url');
   select vault.create_secret('<the same value as NOTIFY_CRON_SECRET>', 'notify_cron_secret');
   ```
4. Waits one tick (≤ 5 min) and checks Edge Functions → `notify-unread` →
   Logs: a run without `disabled` in the response means the chain is live.

Manual e2e checklist (after enabling): sign in as user A, send a message to
user B in a dialogue B has not read → within 10–15 minutes B receives one
e-mail «DBA: у вас N … без ответа» with the dialogue link → a second message
inside the same hour produces **no** second e-mail → B opens the dialogue
(read) → no e-mail for the already-read messages.

### Packages and reminders (round 3, stage 2 — v1.9.0)

**Packages (DBA-M16, `20261220100000`).** `client_packages` is read-only for both sides under
RLS; every change is an RPC that needs a verified trainer of an active link. A trainer-assigned
workout that becomes `completed` uses one session of the active package (trigger
`private.workout_session_package`); un-completing gives it back. The owner's view of all
packages (SQL editor): `select trainer_id, client_id, title, sessions_used, sessions_total, ends_on, paid_at from public.client_packages where status = 'active';`

**Reminders (DBA-M17, `20261220110000`).** Off until a trainer switches them on in «Мой профиль»
(a `trainer_reminder_settings` row). pg_cron job `dba-workout-reminders` (`*/5 * * * *`) queues
`workout_reminder` notifications; the existing notify-unread tick (Vault `notify_unread_url` /
`notify_cron_secret`, see the digest below) e-mails them via `claim_reminder_emails` — one e-mail
per workout and threshold, marked before sending. The function's answer now also has
`reminders`, `reminders_sent`, `reminders_failed`. Check the job: `select jobname, schedule, active from cron.job where jobname = 'dba-workout-reminders';`
Turn the e-mails off for everyone without a deploy: `update public.trainer_reminder_settings set email = false;`
(the UI: flag `reminders` in `js/features.js`; the package UI: flag `payments`).

Rollout order (migrations before the code that calls them): deploy with `ref` = the PR branch
(migrations only) → re-run the PR checks → merge → Edge Functions deploy from `main` → live
`payments-e2e`.

### Progress reports (round 3, stage 3 — v1.10.0)

**Report (DBA-M18, `20261221090000`).** `get_progress_report` (SECURITY DEFINER) answers only the
client and their active trainer; photos and the package only when the caller ticks them (photos
for the trainer only if the client shows photos to the trainer). Every «Печать / сохранить PDF»
first writes `report_exports` through `log_report_export`. The owner's view of the journal (SQL
editor): `select generated_by_name, client_id, period_from, period_to, sections, created_at from public.report_exports order by created_at desc limit 50;`
«Скачать PDF» (v1.11.0) builds the file in the browser (`js/vendor/`, `assets/fonts/`) — the report
data never leaves the browser, no file is stored; the download is journaled the same way.
UI flag: `progressReports` in `js/features.js`. Live check: app check → `report-e2e`.

### Diagnose the invitation path (read-only)

Actions → **Supabase app check** → `diagnose-invites` prints, without secrets or e-mails:
deployed function versions, `verify_jwt` and source markers; invitation RPC signatures;
invitation and trainer-client counts; `service_role` privileges on every public table and the
schema's default ACLs; request and function logs for the last 48 h (status codes, paths, the
sanitised error lines); API key types, JWT signing keys and function secret **names**.
`invite-e2e` runs the smoke test against whatever is live.

**2026-12-15 finding.** Invitation creation failed with
«Не удалось создать приглашение. Попробуйте позже.» because `send-invite`'s first query
(`profiles`, through the service-role client) got `42501 permission denied for table profiles`.
The deployed code and the database schema matched. On this project the default ACL for tables
created by migrations gives `anon` / `authenticated` / `service_role` only TRUNCATE, REFERENCES,
TRIGGER and MAINTAIN, and no migration had granted `service_role` anything except
`client_invitations`. `20261215090000_service_role_table_grants.sql` grants it DML on every
public table, plus default privileges for later tables. The SQL shim now reproduces that
hosted default ACL, so a table a migration forgets to grant fails `npm run test:sql`.
**Rule:** every new table needs explicit grants for `authenticated` (least privilege); the
default privileges cover `service_role`.

**2026-12-15 finding, second layer.** With the grants applied, the deploy smoke test failed at
`send-invite failed {"stage":"issue","code":"22023","message":"invalid invitation data"}`:
`issue_client_invitation` requires `p_token_ciphertext ~ '^[0-9a-f]{96}$'` (AES-GCM of the raw
32 token bytes: 32 + 16-byte tag = 48 bytes), but `send-invite` encrypted the token's
64-character hex **text** (64 + 16 = 80 bytes = 160 hex). The SQL tests used hand-written
`repeat('f', 96)` values and the unit tests mocked the function, so nothing ever sent the
function's real output to the RPC. `_shared/invitation-token.js` now builds the payload
(encrypting the raw bytes) for both functions, `tests/invitation-token.test.js` checks it
against the patterns parsed from the migration, and `scripts/sql-invite-payload-test.mjs`
(run by `npm run test:sql`) sends that exact payload, plus the failing legacy shape, through
the RPC on the local cluster.

### After applying
- Dashboard → Authentication → URL Configuration: Site URL `https://app.fitoplatform.com`,
  redirect URLs as in `config.toml` (including the `/**` forms).
- Dashboard → Storage: bucket `voice-messages` should exist and be **Private**.
- Dashboard → Database → Publications: `supabase_realtime` includes `messages`,
  `conversation_participants`.
- Run the Security Advisor; expected: no "RLS disabled" findings.

## Owner checklist: invitations in the browser

After the migration is applied (Supabase deploy, `dry_run = false`) and the `functions` job is green:

1. **Supabase app check** → `diagnose-invites`: `service_role privileges: profiles:
   DELETE,INSERT,SELECT,UPDATE`; both functions carry the latest `main` commit.
2. Sign in at https://app.fitoplatform.com as the trainer → «Мои подопечные» → «Пригласить клиента»
   → an e-mail with no DBA account → «Пригласить». Expected: no error, toast «Письмо не
   отправлено — ссылка готова» (or «Приглашение отправлено» once SMTP is set). DevTools →
   Network → `send-invite`: 200, header `X-DBA-Build` = latest `main` commit.
3. The address appears under «Ожидают ответа» («Не активен», «Приглашение создано: <дата>»).
   Click «Скопировать ссылку-приглашение».
4. In a private window open the link, enter the **same e-mail**, a password (8+ characters,
   letters and digits) and a name → signed in as the client. No e-mail is needed.
5. In the trainer window reload «Мои подопечные»: the client is under «Активные» with
   «Принял приглашение: <сегодня>» and gone from «Ожидают ответа». There is no push, e-mail or
   realtime notification to the trainer; a reload is needed.
6. **Questionnaire (DBA-M02).** Right after step 4 the client lands on «Расскажите о себе
   тренеру» (`#/intake?welcome=1`) with «Сохранить анкету» and «Заполнить позже».
   - «Заполнить позже» → `#/client` with the card «Заполните анкету»; the trainer's card of this
     client shows «Анкета не заполнена». The pop-up does not come back; the form stays in the
     menu under «Моя анкета».
   - Client: menu → «Моя анкета» → fill the eight answers (weight 80) → «Сохранить анкету»;
     then change the weight to 78 and save again.
   - Trainer: open the client's card → the «Анкета» block shows every answer in Russian
     (age from the birth date, goal, experience, «3 тренировки», injuries, nutrition).
     The weight history (80 → 78) is stored in `body_measurements` and shown on the card in the
     next increment (Задача 2, мини-прогресс).
   - After the trainer–client link is ended the trainer no longer sees the questionnaire.
7. Open the client and assign a workout or package.
8. With SMTP configured: invite another fresh address; the e-mail link opens `#/auth/complete`
   → set password and name → the client appears under «Активные» after a reload.

Edge cases: an address that already has a **confirmed** account must use that account's
password; a trainer address cannot accept (403); «Повторить приглашение» has a 24 h cooldown,
use «Скопировать ссылку-приглашение» to re-share.

## Owner checklist: client card — workouts and progress (step C, 2026-12-17)

After the migration `20261217091000` is applied (Supabase deploy, `dry_run = false`)
and GitHub Pages serves the new `main`:

1. Sign in as the trainer → «Мои подопечные» → open the card of **Toshimental**.
   The header shows «＋ Добавить тренировку»; under the questionnaire there is a
   «Тренировки и прогресс» block — where there is no data it explains itself
   («У клиента пока нет тренировок…», «Вес появится, когда…») instead of
   staying blank. A partially filled questionnaire adds the line «Анкета
   заполнена частично» and blocks nothing.
2. «＋ Добавить тренировку» → pick a saved workout and a date → «Назначить
   тренировку» → back on the card the workout is listed under «Предстоящие».
   With no saved workouts yet: «＋ Создать новую» → build the workout **from
   the catalogue** (hand-typed exercises cannot be assigned — the toast says
   so) → save → you return to the assignment screen with the new workout in
   the list.
3. As the client, complete the assigned workout with weights (or mark sets
   done in the session) → the trainer's card now shows it under «Выполненные»
   with the date and RPE, the week strip counts it, the tonnage bar and the
   working-weight chart have a point, and the streak reads 1.
4. A client with no workouts at all shows the instructive plaque with the
   «Добавить тренировку» button, not an empty page.

## Owner checklist: own client card after the questionnaire (bug fix 2026-12-17)

After the migration `20261217120000` is applied (Supabase deploy, `dry_run = false`)
and GitHub Pages serves the new `main`. Automated version: Actions → «Supabase app
check» → task `client-card-e2e` (temporary users, screenshots as an artifact).

1. As the trainer → «Мой профиль» → fill «Информация / специализация», «Описание»,
   «Соцсети», «Где работаю», «Регалии» → «Сохранить профиль» (now saved to the
   account, not the browser; «Как видит клиент» opens the card).
2. «Мои подопечные» → invite a **new** e-mail. In another browser (or the same one —
   old prototype data in it no longer matters) open the e-mail link → register →
   the questionnaire pops up → fill it → «Сохранить».
3. The card that opens is the client's OWN: the header is the client's name (not
   «Клиент · …»), below it «Тренер: <имя тренера>» and «Написать тренеру»; the body
   says «Тренер пока ничего не назначил». No «Алексей», no package «8 тренировок»,
   no «День 1 · Ноги и спина», no KBJU 2200, no weekly history.
4. Click the trainer's name → the trainer card with the info from step 1 →
   «Написать тренеру» → the dialog with the trainer opens.
5. As the trainer, assign a workout from the client's card → the client's card
   lists it under «Предстоящие» instead of the empty message.

## Owner checklist: editable profile (правка 1, 2026-12-18)

Automated version: Actions → «Supabase app check» → `profile-e2e` (a temporary user; the
confirmation link is generated with the admin API, no mailbox needed). With a real mailbox:

1. «Аккаунт» → «Профиль»: no «Каталоги» block; forms «Имя», «E-mail», «Пароль».
2. Change the name → «Имя сохранено» → reload: the new name stays.
3. «Пароль»: a wrong current password → «Текущий пароль неверный»; the right one →
   «Пароль изменён» → sign out and sign in with the new password.
4. «E-mail»: enter a new address you can read → «Письмо отправлено на …». The letter
   «DBA: подтвердите новый e-mail» (in Russian) arrives at the **new** address only;
   the old address gets nothing. Open the link → «E-mail изменён»; sign in with the new address.

## Owner checklist: live chat (step B, 2026-12-17)

After the migration `20261217092000` is applied (Supabase deploy, `dry_run = false`)
and GitHub Pages serves the new `main`:

1. Sign in as the trainer → the menu shows «Сообщения». Open the card of
   **Toshimental** → «Сообщение» → the dialogue opens; write a text message
   and send a voice message (🎙 → «Отправить голосовое»).
2. Sign in as Toshimental (second browser/incognito) → «Сообщения» shows
   the dialogue with an unread badge; the menu badge shows the total.
   Open it: the history is there, the voice message plays (▶, with the
   remaining time counting down); the badge clears.
3. Reply as the client → the trainer's open page gets the reply live
   (and a toast «Новое сообщение от …» when the trainer is on another
   screen).
4. End the link with the client (card / «Мои подопечные») → sign in as
   either side: the dialogue is gone from «Сообщения» and the history is
   not readable (the rows stay in the database; access is what ends).

## Claude Code sessions: read-only MCP, SQL-test hook, skills (round 3, stage 0)

- **Supabase MCP, read-only** — `.mcp.json` starts `@supabase/mcp-server-supabase@0.22.0` with
  `--read-only --project-ref=yhojzgomqmqvudcmnnob --features=database,debugging,development`.
  Tools: `list_tables`, `list_migrations`, `execute_sql` (read-only transaction), `get_advisors`,
  `query_logs`, `get_issues`, `generate_typescript_types`; there is **no** `apply_migration` or
  function deploy. Migrations still go only through «Supabase deploy».
  The server needs a Supabase personal access token in `SUPABASE_ACCESS_TOKEN` (never in the repo):
  locally — an environment variable of the shell that starts Claude Code; in a cloud session —
  the host `api.supabase.com` must be allowed in the environment's network settings and the
  token saved there as a network secret for that host (then `SUPABASE_ACCESS_TOKEN` can hold any
  placeholder; the proxy puts the real token in). Without a token the server simply does not start.
  A personal token is account-wide: `--read-only` is what keeps sessions from writing.
- **Hook** — `.claude/settings.json` → PostToolUse on Edit/Write/MultiEdit runs
  `.claude/hooks/sql-tests-on-migration.sh`: when the edited file is in `supabase/migrations/`,
  `supabase/tests/` or is `supabase/seed.sql`, it runs `scripts/validate-sql.sh`; a failure is
  returned to Claude (exit 2) with the last 40 lines. No PostgreSQL in the environment → a note
  that the tests were not run.
- **Skills** — `.claude/skills/dba-migrations` (forward-only rules, TDD order, release steps) and
  `.claude/skills/dba-rls-checklist` (tables, functions, Storage, Edge Functions, test matrix).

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
