# Plan: Client invitations, “My trainees”, and navigation — DBA

**Date:** 2026-12-13
**Status:** Plan Mode — planning only. No implementation in this file and no code changes are authorised by this plan.
**Branch:** `plan/invites-trainees-navigation`
**File:** `docs/plan-invites-trainees-navigation-2026-12-13.md`
**Repository:** `antonapanin-gee/dba-dream-body-academy` (branch `main` at the time of writing)
**Owner approval required:** The owner must approve this plan before any implementation starts. Implementation must be a separate task, in a separate branch / pull request, following the repository rule in `CLAUDE.md` (Plan Mode first; do not edit code in Plan Mode).

## 1. Summary

The owner reported that an email invitation to a client did not arrive, and approved two improvements to the trainer's client list plus a navigation change. This plan covers all five items:

1. Diagnose and fix email invitations (trainer → client).
2. “My trainees” («Мои подопечные»): active vs. inactive client cards, with a “Repeat invitation” («Повторить приглашение») button for inactive clients.
3. **Variant 1 (approved):** on an inactive card, show the invitation sent date and the status “no response” («ответа нет»).
4. **Variant 2 (approved):** a “Copy invitation link” («Скопировать ссылку-приглашение») button, so the trainer can send the link manually in a messenger.
5. Navigation: clicking a client and clicking any tab opens a separate page (a real route / URL), not an in-page panel at the bottom of the screen.

The most important finding from the code review is in §2: **in the current code, no email is sent at all by either invitation path.** The fix is therefore not “repair the mail template” — it is to build a real, server-side invitation flow, or to accept the copy-link flow (Variant 2) as the working fallback. The plan sequences diagnosis first, then the server-side fix, then the UI, then navigation.

## 2. What the code actually does today (evidence)

### 2.1 Module-number correction — read this first

The task as given uses the labels DBA-M02 for invitations and DBA-M13 for “My trainees”. `MODULES.md` (the authoritative module list, DBA-M01–DBA-M14) says something different:

| Label in the task | What `MODULES.md` actually says | Plan's mapping (do not renumber) |
|---|---|---|
| DBA-M02 “invitations” | DBA-M02 = Profiles & onboarding (profiles, roles, onboarding steps) | Invitations belong to the relationship modules: **DBA-M04** (trainer–client relationships) for a trainer inviting a client, and **DBA-M03** (clubs) for a club invitation. DBA-M02 is affected only where onboarding / accepting an invitation creates or completes a profile. |
| DBA-M13 “My trainees” | DBA-M13 = Billing & subscriptions | “My trainees” is the trainer view of **DBA-M04**, not DBA-M13. DBA-M13 is out of scope for this plan. |
| (new) navigation / app shell | No app-shell, routing or navigation module exists in M01–M14 | **Propose DBA-M15 — App shell & navigation.** M15 is the next free number; no existing module is renumbered. See §7. |

The plan uses the `MODULES.md` numbers above. If the owner prefers the task's labels, the owner should say so at approval time and `MODULES.md` should be corrected in the implementation task — the implementation must not silently renumber modules.

### 2.2 Invitations — there is no email sender in the repository

Verified by code search on `main` (search term `invite`, and checks for `inviteUserByEmail`, SMTP, `sendEmail`, Edge Functions):

- **Trainer → client, prototype (`index.html`):** `inviteClient()` only writes to browser `localStorage` (`dba-clients`) and shows the toast «Приглашение отправлено». There is no network request, no Supabase call, and no email call. A toast is not a delivery. This path alone fully explains “the email did not arrive”.
- **Club invitations (`js/supabase/accounts.js`):** `inviteToClub()` inserts a row into `club_memberships` with `status: 'invited'` and a note that no email is sent (the function itself states that the email is not sent). `respond_club_membership()` and `list_club_memberships()` exist; there is no mail step after the insert.
- **Auth (`js/supabase/auth.js`):** only `signUp()`, `signInWithOtp()`, `signInWithPassword()`, `resetPasswordForEmail()`, `signOut()`, `updatePassword()`, `getSession()` / `onAuthStateChange()`. There is no `inviteUserByEmail()` call and no invitation-accept function.
- **No server side:** `supabase/` contains only `config.toml`, `migrations/`, `seed.sql` and `tests/` — there is **no `supabase/functions/` (Edge Functions) folder**, so there is no server-side code that could send mail with a service-role key.
- **Supabase config (`supabase/config.toml`):** `[auth.email] enable_confirmations = true`, `enable_signup = true`, `secure_password_change = true`. There is **no `[auth.email.smtp]` section and no custom SMTP in the repository**. The assignment states custom SMTP in Supabase is not enabled; the repository is consistent with that.
- **Docs (`docs/SUPABASE.md`):** confirms `[auth] enable_signup = true`, `[auth.email] enable_confirmations = true`, and email confirmation via `supabase.auth.signUp()`. It documents no invitation flow and no SMTP setup.

**Probable cause (to be confirmed by the diagnosis in §4, Step 0):** the invitation the owner sent went through one of the two paths above, neither of which sends an email. Even if the auth confirmation email path had been used, the built-in Supabase sender is a shared, rate-limited sender (the assignment notes it is limited), so mail can also be delayed, rate-limited, or delivered to spam — but that is a secondary hypothesis. The primary, code-proven cause is: **no email is sent.**

### 2.3 Data model for invitations — what exists, what is missing

`supabase/migrations/20261211090100_accounts_clubs_relationships.sql`:

- `public.trainer_clients`: `id`, `trainer_id`, `client_id`, `status` (`pending` / `active` / `declined` / `ended`), `requested_by` (`trainer` / `client`), `created_at`, `updated_at`. Unique partial index on `(trainer_id, client_id) WHERE status IN ('pending','active')`. RLS: trainer or client may select; trainer may insert / update / delete only their own rows. A trainer client request is created with `status='pending'` and `requested_by='trainer'` (see `create_trainer_client_request()` in `js/supabase/accounts.js`).
- `public.club_memberships`: `id`, `club_id`, `user_id`, `role`, `status` (`invited` / `active` / `declined` / `removed`), `invited_by`, `created_at`, `updated_at`. `inviteToClub()` inserts `status='invited'`.
- **Missing for this plan (both tables):** there is no invited email address, no invitation sent date separate from `created_at`, no resend date, no invite count, no token, no expiry, and no delivery / failure status. `created_at` is the only date available today, and it is also overwritten in meaning by later updates — so Variant 1 cannot be implemented honestly on the current schema (see §5).
- `public.profiles` (`user_id`, `role`, `display_name`, `avatar_url`, `bio`, `created_at`, `updated_at`) is the target of an accepted invitation: a client who accepts must end up with a profile and a `trainer_clients` row in `active` status.

### 2.4 “My trainees” today (prototype, `index.html`)

- The trainer page is a section inside the single-page `index.html` (`#trainerPage`, heading «Мои подопечные»). `showTrainerClients()` renders cards from `localStorage` (`dba-clients`, seeded demo clients) — it does **not** read `trainer_clients` from Supabase. `getTrainerClients()` / `inviteClient()` / `showTrainerClients()` / `setTab()` / `go()` are local, in-page functions.
- Cards are not split into active / inactive, there is no invitation date, no “no response” status, no resend button and no copy-link button. Clicking a card sets `selClient` and renders the detail in-page (`renderClientDetail()` / `#trainerDetail` area below the list) — that is the “panel at the bottom of the screen” behaviour the owner wants removed.
- `account.html` is only the account / settings page; it is not the trainees UI.
- There is **no routing anywhere**: no hash router, no separate trainee page, no `location` change on tab or client click. Tabs are switched by `go()` / `setTab()` by showing and hiding sections. The deployed site is static hosting (GitHub Pages, `CNAME`, `index.html` + `account.html`), so any routing must work as static files or client-side hash routing — see §7.

### 2.5 Relevant rules and conventions (from `CLAUDE.md`, `MODULES.md`, `README.md`)

- Plan Mode first; no code edits in Plan Mode; a separate implementation task follows approval.
- Module boundaries in `MODULES.md` are the contract; do not renumber.
- Supabase changes go through migrations in `supabase/migrations/` (timestamped names, e.g. `20261211090100_...`), with RLS and tests in `supabase/tests/`; verify with the repo's check scripts (`scripts/check-*.sh`, `tools/`, `tests/`) and `supabase db lint` / local `supabase start` where applicable.
- Never put a service-role key, SMTP password, or any secret in the browser bundle, in `supabase-config.js`, or in git. Server-side mail must run in an Edge Function / server with secrets in Supabase secrets, never in `index.html`.

## 3. Decisions the owner must make at approval time

These are decisions, not implementation. The plan recommends a default for each; the owner confirms or changes it when approving the plan.

| # | Decision | Recommended default | Why it matters |
|---|---|---|---|
| D1 | Module numbers | Use `MODULES.md` numbers (invitations = DBA-M04 / DBA-M03; trainees UI = DBA-M04; navigation = new DBA-M15). Correct the task labels, do not renumber. | Avoids a numbering collision with DBA-M02 (profiles) and DBA-M13 (billing). |
| D2 | How email is sent | **Option A (§4):** Supabase Auth `inviteUserByEmail` called from a new Edge Function with the service-role key, plus custom SMTP in Supabase. | Browser code cannot call the admin invite API with the anon key, and cannot hold the service-role key. |
| D3 | If email cannot be fixed quickly | **Variant 2 (copy link) ships first** as the working manual fallback, even before email works. | The trainer can already reach the client in a messenger; this unblocks the owner immediately. |
| D4 | Invitation link format | Token link, e.g. `https://<site>/?invite=<token>` (or `#/invite/<token>` once M15 routing exists), single-use, 7-day expiry (owner to confirm 7 vs. 14 days). | A plain link with the client's email in the URL, or a never-expiring link, would leak PII and allow reuse. |
| D5 | Resend limits | Resend allowed, minimum 60 seconds between resends per invitation, maximum 5 resends per invitation; then the trainer must create a new invitation. Owner to confirm. | Prevents accidental spam and abuse of the mail sender. |
| D6 | What “active” means | `trainer_clients.status = 'active'` — the client accepted the invitation **and** has a profile / account. “Inactive” = `status = 'pending'` with no acceptance yet. `declined` / `ended` are shown separately (not as “inactive”). | Prevents a declined client being shown as “waiting for a reply”. |
| D7 | Old invitations | Existing `pending` rows with no invite metadata are shown as “invitation date unknown” until they are resent once through the new flow. No backfill is invented. | `created_at` is not proof an email was sent. |
| D8 | Routing approach | Hash routing in `index.html` first (no build step, works on GitHub Pages); separate HTML files only if the owner wants a multi-page app. See §7. | Keeps static hosting; a server router is not available. |

## 4. Work package A — Diagnose and fix email invitations (DBA-M04, with DBA-M01 / DBA-M03)

### Step 0 — Diagnosis (do this first; it is cheap and it decides the fix)

1. Reproduce with a test mailbox the owner controls: send one trainer invitation and one club invitation, record the exact date/time, the sender address shown in the UI, the email address entered, and the toast / UI message.
2. Check the database, not the UI: in Supabase, query `trainer_clients` / `club_memberships` for that email / that row — did a `pending` / `invited` row actually get created? If not, the failure is before any mail step.
3. Check Supabase Auth logs (Dashboard → Authentication → Logs) for that time window: was any email event logged at all (invite / confirmation / OTP)? No event = nothing was sent, confirming §2.2.
4. Check the recipient mailbox, including spam / junk and any “blocked sender” list, and check the Supabase project rate limits (Dashboard → Authentication → Rate limits; built-in sender limits). Note the sending domain: the built-in sender uses a shared Supabase domain, which is the most likely reason for spam filtering if mail was sent.
5. Check Supabase Auth settings: Site URL, Redirect URLs, email templates (Invite template), and whether “Confirm email” is enabled — a wrong Site URL breaks the accept link even when the email arrives.
6. Record the outcome in the implementation PR description as: (a) row created? (b) Auth log event? (c) mail received / spam / not received? (d) which path was used (trainer prototype vs. club)? Stop and report to the owner if the diagnosis contradicts §2.2 (for example, if an Auth log shows an invite email was sent — then the cause is deliverability, not the missing sender, and the fix is D2/custom SMTP only).

### Step 1 — Recommended fix (Option A)

1. **Enable custom SMTP in Supabase** (owner / project admin action in the Supabase dashboard, not a code change): add the project's own SMTP provider, sender name and address, and verify SPF / DKIM / DMARC for that domain. Keep the built-in sender only as a fallback. Record the provider and sender address in `docs/SUPABASE.md` (no passwords or keys).
2. **Add a new Edge Function** `supabase/functions/send-invite/` (new folder — none exists today): it receives `{ email, trainer_id, club_id? }`, validates the caller is the trainer, creates (or reuses) the invitation row and token (see §5), and calls `supabase.auth.admin.inviteUserByEmail(email, { redirectTo: <accept URL> })` with the service-role key from Supabase secrets. The browser never sees the service-role key.
3. **Wire the UI to the Edge Function:** replace the `localStorage`-only `inviteClient()` in `index.html` with a call to the Edge Function (via `js/supabase/accounts.js`, e.g. a new `inviteClientByEmail()`), and do the same for `inviteToClub()` for club invitations. On success, show the real sent state; on failure, show the error and do not show «Приглашение отправлено».
4. **Accept flow:** a new accept page / route (see §7, DBA-M15) that reads the token, validates it server-side (Edge Function or RPC), creates / links the profile, and flips `trainer_clients.status` from `pending` to `active` (or `club_memberships` from `invited` to `active`). Accepting must be idempotent — opening the link twice must not create two rows or two accounts.
5. **Logging / observability (no PII in logs):** store per-invitation `last_invited_at`, `invite_count`, and a delivery status (`sent` / `failed`, plus the provider error code — never the full provider response with PII). The trainer UI shows “sent” vs. “failed”, so a future non-delivery is visible in the app instead of silent.

### Fallbacks (if Option A is blocked)

- **Option B:** Edge Function + a transactional email provider (e.g. Resend / SendGrid) instead of Supabase Auth invite email. Same Edge Function shape; the email contains the token link from §3 D4. Use this if the owner does not want Auth invite emails or needs a branded template.
- **Option C (no email at all):** Variant 2 only — the trainer copies the link and sends it in a messenger. This is already approved and must work even if email is down. It is a fallback, not a substitute for fixing email, and the UI must not claim an email was sent when only a link was copied.

### Files / areas (Package A)

- New: `supabase/functions/send-invite/index.ts` (or `.js`, per repo conventions), `supabase/functions/accept-invite/index.ts` (or a Postgres RPC — decide in implementation; do not do both).
- Changed: `js/supabase/accounts.js` (`inviteToClub`, new `inviteClientByEmail`, accept function), `js/supabase/auth.js` (accept / session handling after invite), `index.html` (`inviteClient()` wiring), `supabase/config.toml` (only if a local config value is needed — SMTP itself is a dashboard setting, not a repo secret), `docs/SUPABASE.md` (SMTP + invite flow, no secrets).
- **Migration: yes** — see §5.

## 5. Work package B — “My trainees” cards, resend, Variant 1 and Variant 2 (DBA-M04)

### What changes in the UI

- **Data source first:** `showTrainerClients()` in `index.html` must read real `trainer_clients` rows (via `js/supabase/accounts.js`, e.g. a `list_trainer_clients()` that selects the invitation fields) instead of `localStorage` demo clients. The demo / `localStorage` path stays only for the offline prototype if the owner wants it — it must be clearly labelled as demo data and must never claim an email was sent.
- **Card split:** two groups — **Active** (`status='active'`) and **Inactive / awaiting reply** (`status='pending'`). `declined` and `ended` are a third, collapsed group (or hidden with a filter), not mixed into “inactive”.
- **Resend button:** on every inactive card, «Повторить приглашение». It calls the same Edge Function as a first invite, updates `last_invited_at` and `invite_count`, respects the D5 cooldown, shows a per-card loading state, and on success shows “Invitation resent on <date>”. It must not create a duplicate `trainer_clients` row (unique partial index already prevents a second `pending`/`active` row for the same pair — the implementation must reuse the existing row).
- **Variant 1 (approved) — on an inactive card only:** the invitation sent date (`last_invited_at`, falling back to `invited_at` / `created_at` with the label “date unknown” per D7) and the status «ответа нет» (“no response”). Format the date in the user's locale (the app is Russian-language; keep the existing UI language). Do not show a sent date for a row that was never sent through the new flow.
- **Variant 2 (approved) — on an inactive card:** «Скопировать ссылку-приглашение» button. It builds the token link from §3 D4, copies it with `navigator.clipboard.writeText()` (with a fallback for browsers without clipboard permission), and shows a “Link copied” confirmation. The link itself must not be displayed in full on the card (it contains a token). Copying does not change the invitation status and does not count as a resend.
- **Active cards:** unchanged except that they must no longer show resend / copy-link buttons, and they must show the acceptance date when available (`updated_at` at the time of acceptance — see the migration note below).

### Database migration — yes, required

New migration, following the existing timestamped naming, e.g. `supabase/migrations/20261213______invitations.sql` (exact timestamp to be set when the migration is created):

- **New table (recommended) `public.client_invitations`** — one row per invitation, so resends and history are auditable without overwriting the relationship row: `id`, `trainer_id`, `client_email` (citext, lower-cased), `trainer_client_id` (FK, nullable for club invites), `club_id` (nullable), `token_hash` (never the plain token), `status` (`pending` / `accepted` / `expired` / `revoked`), `invited_at`, `last_invited_at`, `invite_count`, `expires_at`, `accepted_at`, `created_at`, `updated_at`.
- **Or, minimal alternative:** add columns to `trainer_clients` and `club_memberships` (`invited_email`, `invited_at`, `last_invited_at`, `invite_count`, `token_hash`, `expires_at`). The implementation task must choose one and justify it; the new-table option is recommended because it keeps a resend history and separates the invitation from the relationship. Do not do both.
- **RLS:** trainer may select / insert / update only invitations they created; the accept path must run as a secure RPC / Edge Function (service role), not as a direct client-side update — a client must not be able to mark their own invitation accepted or read another client's token hash.
- **Indexes:** on `(trainer_id, client_email)`, on `token_hash` (unique, for lookup on accept), and a partial index on `status='pending'`.
- **Backfill:** none, except D7 — existing `pending` rows get no invented sent date. If the owner wants, a one-off note in the migration comments can record that pre-migration rows have unknown invite dates.
- **Tests:** add a migration test in `supabase/tests/` (following the existing test files) covering: insert as trainer, insert as another user (denied), resend updates `last_invited_at` / `invite_count` without duplicating the relationship row, accept flips status to `active`, expired token is rejected, token hash is never returned to the client.

### Files / areas (Package B)

- Changed: `index.html` (`showTrainerClients()`, card template, resend + copy-link handlers), `js/supabase/accounts.js` (list / resend / copy-link helpers), `supabase/migrations/20261213______invitations.sql` (new), `supabase/tests/*invitation*.sql` (new), `MODULES.md` (DBA-M04 description — add invitations, if the owner approves the wording).
- No change to billing (DBA-M13) or to any other module's UI.

## 6. Work package C — Navigation: separate pages, not a bottom panel (proposed DBA-M15)

### Finding

There is **no app-shell / routing module** in `MODULES.md` (M01–M14) and **no router in the code**. `index.html` is a single page whose sections are shown/hidden by `go()` / `setTab()`; clicking a client renders the detail in-page below the list. That is the behaviour to replace. Because the change touches every tab and every detail view, it is a cross-cutting shell change — it does not belong inside DBA-M04 alone.

### Proposal

- **Create DBA-M15 — App shell & navigation** (new module, next free number, no renumbering). Add it to `MODULES.md` in the implementation task, with the scope below. If the owner prefers, the same work can be tracked as a sub-task of DBA-M04, but the plan recommends a separate module because it affects all modules' pages.
- **Scope of DBA-M15:** the shell (header, tab bar, back navigation), the router, route definitions, deep links, and the rule that detail views are pages, not in-page panels. Each feature module keeps owning its own page content; M15 owns only how pages are reached.
- **Recommended approach (D8): hash routing, no build step** — e.g. `#/trainees`, `#/trainees/<client-id>`, `#/trainer`, `#/clubs`, `#/account`, and per-tab routes for every existing tab. Hash routing works on static GitHub Pages hosting without a server, keeps the back button working, and makes a client link shareable. The alternative (one HTML file per page) would duplicate the shell in every file and is not recommended for this codebase.
- **Behaviour:** clicking a client navigates to `#/trainees/<id>` and renders the client as a full page (with back to «Мои подопечные»); clicking any tab navigates to that tab's route and updates the URL. The in-page detail area (`#trainerDetail` / `renderClientDetail()` rendering below the list) and any bottom-panel pattern are removed; direct navigation to a route (paste the URL, refresh) must open the same page. Unknown routes show a “page not found” state with a link back to the trainer page.
- **Accept-invite route:** `#/invite/<token>` (or `/?invite=<token>` if the Auth email link requires a query param — decide in implementation, see D4) is part of M15's route table but its logic belongs to Package A.

### Files / areas (Package C)

- Changed: `index.html` (router, `go()` / `setTab()` replaced by route changes, detail rendering moved to a page view), `MODULES.md` (add DBA-M15), `README.md` (route list, if it documents navigation).
- New (if needed): a small router module, e.g. `js/router.js` (recommended over adding more inline script to `index.html`, so the shell can be tested separately).
- **Migration: no.** Routing is client-side only.
- **Dependency:** Package C should be built after, or in parallel with, Package B's card work — the cards are the entry point to the client page, so the two packages share the `showTrainerClients()` → client-page handoff. Do not build C before the card data source is decided (Package B), or the client page will have no data to show.

## 7. Order of work (recommended sequence)

| Phase | Work | Depends on | Exit criteria |
|---|---|---|---|
| 0 | Diagnosis (§4 Step 0) + owner decisions D1–D8 | Nothing | Written diagnosis (row created? Auth log? mail received?) + owner approval of this plan and D1–D8. |
| 1 | Migration + Edge Function (send / accept invite) + custom SMTP (owner dashboard action) | Phase 0 | A test invitation email arrives in a test mailbox; the accept link flips a `pending` row to `active`; no secret is in the client bundle. |
| 2 | “My trainees” cards: real data source, active / inactive split, resend, Variant 1 (date + «ответа нет»), Variant 2 (copy link) | Phase 1 (needs the token + `last_invited_at` fields) | All acceptance tests in §8 for Packages A–B pass on a preview deployment. |
| 3 | DBA-M15 routing: hash router, client page, tab routes, remove in-page detail panel | Phase 2 (or in parallel once the card handoff is agreed) | All acceptance tests in §8 for Package C pass; back button, refresh, and direct URL all open the same page. |
| 4 | Docs + module list update | Phases 1–3 | `MODULES.md` (DBA-M04 + new DBA-M15), `docs/SUPABASE.md` (SMTP + invite flow, no secrets), and `README.md` (routes) are updated in the same PR(s). |

Do not start Phase 1 until the owner has approved this plan. Do not merge Phases 1–3 as one large PR if they can be reviewed separately — one PR per phase is recommended.

## 8. How to verify (acceptance tests)

### Package A — email invitations

1. Send an invitation to a test mailbox from the trainer UI: a `client_invitations` row (or the new columns) is created with `status='pending'`, a token hash, and `invited_at`; an email arrives within a few minutes; spam folder is checked and recorded.
2. The email link opens the accept flow; accepting creates/links the profile and flips the relationship to `active`; opening the same link again does not create a duplicate row or a second account.
3. An expired (or revoked) link is rejected with a clear message and a “request a new invitation” action.
4. Sending to an invalid email address shows an error and does **not** show «Приглашение отправлено».
5. No service-role key, SMTP password, or token appears in the browser bundle, in `supabase-config.js`, or in git history.
6. Supabase Auth logs show the invite event for the test send.

### Package B — trainees cards, Variant 1, Variant 2

1. A trainer with one active and one pending client sees two groups; the pending card shows «Повторить приглашение», the sent date, and «ответа нет»; the active card shows neither.
2. «Повторить приглашение» updates the sent date and the invite count, does not duplicate the relationship row, and is disabled during the D5 cooldown with a visible reason.
3. «Скопировать ссылку-приглашение» copies a working token link (paste it in a fresh browser session — it opens the accept flow); the full link is not printed on the card; a “Link copied” confirmation appears.
4. A declined / ended client is not shown as “awaiting a reply”.
5. Existing pre-migration `pending` rows show “invitation date unknown” until resent.
6. A trainer cannot see or resend another trainer's invitations (RLS test).

### Package C — navigation (DBA-M15)

1. Clicking a client changes the URL to the client page and shows the client as a full page; the browser back button returns to «Мои подопечные».
2. Refreshing on a client page, and pasting the client URL into a new tab, opens the same client page (no “blank page” / no redirect to the list).
3. Clicking each tab changes the URL to that tab's route; refreshing on a tab keeps that tab open.
4. No in-page bottom panel / detail area appears below the list when a client is opened.
5. An unknown route shows a not-found state with a link back.

### Regression

- Run the repo's existing checks (`scripts/check-*.sh`, `tests/`, `supabase db lint` where applicable) and confirm the local Supabase stack still starts (`supabase start`) and the existing migrations still apply cleanly.
- Confirm the prototype demo data path, if kept, is labelled as demo and cannot be mistaken for a real invitation.

## 9. Risks and mitigations

| Risk | Mitigation in this plan |
|---|---|
| Email still goes to spam (shared sender / missing SPF, DKIM, DMARC) | Custom SMTP + verified domain (Phase 1); Variant 2 copy-link as the manual fallback; UI shows sent vs. failed instead of a silent toast. |
| Service-role key or SMTP secret leaks into the client bundle | All mail + token validation runs in an Edge Function with Supabase secrets; the browser only calls the function with the user's session token. Add a review checklist item (§8 A5). |
| Token in a URL is shared / forwarded / logged | Single-use, short expiry (D4), store only the hash, revoke on accept, do not log the plain token, do not put the email address in the link. |
| Resend is used to spam a mailbox | Cooldown + per-invitation resend cap (D5), per-trainer rate limit in the Edge Function, delivery status recorded. |
| A trainer invites a client who already has an account / is already a client | Reuse the existing `pending`/`active` row (unique partial index); the accept flow links the existing profile instead of creating a second account. |
| `created_at` is mistaken for the invitation date | D7: no backfill; show “date unknown” for pre-migration rows. |
| Hash routing breaks deep links if hosting changes | Document the route list in `README.md`; keep routes hash-based so static hosting works; revisit only if the app moves off static hosting. |
| Scope creep into billing (DBA-M13) or profiles (DBA-M02) | Explicitly out of scope (§10); module-number correction in §2.1 prevents mis-filing the work. |
| The deployed app differs from `main` (e.g. a bottom sheet exists only in the deployed build) | Phase 0 must confirm the deployed behaviour against `main` before Phase 3 starts; if the deployed detail UI differs, record the difference in the implementation PR and adjust §6, do not assume. |

## 10. Out of scope

- Billing and subscriptions (DBA-M13) — not touched.

- Changing profile / onboarding fields (DBA-M02) beyond what accepting an invitation needs.
- Club invitations beyond reusing the same Edge Function / token flow for `inviteToClub()` (club UI changes are not in this plan unless the owner adds them).
- A new email provider account, domain purchase, or DNS changes beyond the SMTP setup the owner approves — the owner / project admin performs the dashboard and DNS steps; the implementation task only documents them.
- Any code change, migration, or PR in this plan file itself. This file is the plan; implementation is a separate, owner-approved task.

## 11. Approval

- [ ] Owner approves the module-number correction in §2.1 (or states the preferred numbering).
- [ ] Owner confirms decisions D1–D8 in §3.
- [ ] Owner approves the sequence in §7 (diagnosis → email fix → cards → navigation).
- [ ] Owner confirms the SMTP provider / sender address for Phase 1, or approves starting with Variant 2 (copy link) while email is set up.

Once approved, create a separate implementation task per phase, in a new branch, with a pull request per phase. This plan file is not a PR with code.

---

*Sources checked on `main` (2026-12-13): `MODULES.md` (DBA-M01–DBA-M14), `CLAUDE.md` (Plan Mode rule), `index.html` (`inviteClient`, `showTrainerClients`, `selClient`, `go`/`setTab`, no router), `js/supabase/accounts.js` (`inviteToClub`, `create_trainer_client_request`, `respond_club_membership`), `js/supabase/auth.js` (no invite function), `supabase/config.toml` (`[auth.email]`, no `[auth.email.smtp]`), `supabase/migrations/20261211090100_accounts_clubs_relationships.sql` (`trainer_clients`, `club_memberships`), `docs/SUPABASE.md` (auth / email confirmation, no invitation flow), and the repository file tree (`supabase/` has no `functions/` folder).*
