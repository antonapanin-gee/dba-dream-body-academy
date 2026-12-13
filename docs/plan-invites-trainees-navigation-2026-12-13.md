# Plan: Client invitations, “My trainees”, and navigation — DBA

**Date:** 2026-12-13
**Updated:** 2026-12-13 — owner addenda 1–4 added (item 6, hamburger menu and spacing; item 7, editing a workout inside a package; item 8, favourites block in the workout constructor; item 9, creating a package); see §1 items 6–9, §2.6–2.9, §3 D9–D18, §6.2, §7, §8, and §9.
**Status:** Plan Mode — planning only. No implementation in this file and no code changes are authorised by this plan.
**Branch:** `plan/invites-trainees-navigation`
**File:** `docs/plan-invites-trainees-navigation-2026-12-13.md`
**Repository:** `antonapanin-gee/dba-dream-body-academy` (branch `main` at the time of writing)
**Owner approval required:** The owner must approve this plan before any implementation starts. Implementation must be a separate task, in a separate branch / pull request, following the repository rule in `CLAUDE.md` (Plan Mode first; do not edit code in Plan Mode).

## 1. Summary

The owner reported that an email invitation to a client did not arrive, and approved two improvements to the trainer's client list plus a navigation change. Four same-day addenda add items 6–9. This plan covers all nine items:

1. Diagnose and fix email invitations (trainer → client).
2. “My trainees” («Мои подопечные»): active vs. inactive client cards, with a “Repeat invitation” («Повторить приглашение») button for inactive clients.
3. **Variant 1 (approved):** on an inactive card, show the invitation sent date and the status “no response” («ответа нет»).
4. **Variant 2 (approved):** a “Copy invitation link” («Скопировать ссылку-приглашение») button, so the trainer can send the link manually in a messenger.
5. Navigation: clicking a client and clicking any tab opens a separate page (a real route / URL), not an in-page panel at the bottom of the screen.
6. **Menu and interface density (owner addendum 1, approved):** remove the large sticky menu at the top; replace it with a compact hamburger button (three small lines); the menu slides in from the **right**; when it is closed the screen stays clean and content takes all the space; increase padding and “air” between interface elements throughout the app so nothing sticks together. The hamburger menu is the main way to navigate between pages (see §6.2).
7. **Editing a workout inside a package (owner addendum 2, approved):** on the “Edit package” («Редактировать пакет») screen, every workout row in the package currently has only ↑ ↓ and ✕ (reorder and delete) — there is no way to edit the workout itself. Add an “Edit” («Редактировать») action on every workout row, opening that workout in the editor (exercise composition and parameters) as a separate page under the navigation logic of item 5; after saving, return to editing the package. The existing DBA-M05 workout editor is reused (see §7).
8. **“★ Favourite exercises” block in the workout constructor (owner addendum 3, approved, DBA-M05):** today, when a workout is created, the block immediately shows the whole favourites list and the filter defaults to “All muscle groups” («Все группы мышц»). Change it so that by default no exercise list is shown (nothing expanded), the filter's default label becomes “Choose a muscle group” («Выберите группу мышц»), and the favourites list appears only after a specific muscle group / body part is chosen (for example, “Back” / «Спина») — showing only exercises of that category. How this combines with quick search by name is decided in §8 (D15).
9. **Creating a package (owner addendum 4, approved, DBA-M05):** today “Create package” («Создать пакет») is a panel on the same page, and every workout in the list has its exercises listed underneath it. Change it so that “Create package” opens a **separate package-constructor page** (under the separate-pages logic of item 5); the package is assembled from ready-made workouts in the “My workouts” («Мои тренировки») section (choosing workouts, and how many times / days each one repeats); and **exercises are not shown on the package-creation page** — a package consists of workouts, and exercises live inside workouts. How the constructor reuses the existing workout list and the “How many times” («Сколько раз») field is in §9.

The most important finding from the code review is in §2: **in the current code, no email is sent at all by either invitation path.** The fix is therefore not “repair the mail template” — it is to build a real, server-side invitation flow, or to accept the copy-link flow (Variant 2) as the working fallback. The plan sequences diagnosis first, then the server-side fix, then the UI, then navigation (including the hamburger menu and spacing), then the package/workout-constructor items (7–9).

## 2. What the code actually does today (evidence)

### 2.1 Module-number correction — read this first

The task as given uses labels that do not all match `MODULES.md` (the authoritative module list, DBA-M01–DBA-M14):

| Label in the task | What `MODULES.md` actually says | Plan's mapping (do not renumber) |
|---|---|---|
| DBA-M02 “invitations” | DBA-M02 = Profiles & onboarding (profiles, roles, onboarding steps) | Invitations belong to the relationship modules: **DBA-M04** (trainer–client relationships) for a trainer inviting a client, and **DBA-M03** (clubs) for a club invitation. DBA-M02 is affected only where onboarding / accepting an invitation creates or completes a profile. |
| DBA-M13 “My trainees” | DBA-M13 = Billing & subscriptions | “My trainees” is the trainer view of **DBA-M04**, not DBA-M13. DBA-M13 is out of scope for items 1–6. |
| (new) navigation / app shell | No app-shell, routing or navigation module exists in M01–M14 | **Propose DBA-M15 — App shell & navigation.** M15 is the next free number; no existing module is renumbered. See §6. |
| (new) hamburger menu + spacing | No app-shell module exists in M01–M14 | Also **DBA-M15** (see §6.2). The menu and the spacing rules are part of the app shell, not of any single feature module. |
| DBA-M13 “packages” / DBA-M05 “constructor” (items 7 and 9) | DBA-M05 = Workout programs & templates — and its own text describes the prototype «Мои пакеты» (package tiles, opening a package, editing a workout in the DBA-M05 constructor). DBA-M13 = Billing & subscriptions. The `index.html` code comments also label the packages UI “DBA-M13 «Мои пакеты»”. | **Packages and the workout constructor are DBA-M05** in `MODULES.md` terms. The “DBA-M13” label for packages exists only in code comments and in the task wording; it collides with DBA-M13 Billing. The plan uses **DBA-M05** for items 7–9 and flags the collision for the owner to confirm — do not renumber, and do not file package work under Billing. |
| DBA-M05 favourites (item 8) | DBA-M05 = Workout programs (the constructor is part of it) | **DBA-M05**, as the task states. No numbering issue for item 8. |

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
- There is **no routing anywhere**: no hash router, no separate trainee page, no `location` change on tab or client click. Tabs are switched by `go()` / `setTab()` by showing and hiding sections. The deployed site is static hosting (GitHub Pages, `CNAME`, `index.html` + `account.html`), so any routing must work as static files or client-side hash routing — see §6.

### 2.5 Relevant rules and conventions (from `CLAUDE.md`, `MODULES.md`, `README.md`)

- Plan Mode first; no code edits in Plan Mode; a separate implementation task follows approval.
- Module boundaries in `MODULES.md` are the contract; do not renumber.
- Supabase changes go through migrations in `supabase/migrations/` (timestamped names, e.g. `20261211090100_...`), with RLS and tests in `supabase/tests/`; verify with the repo's check scripts (`scripts/check-*.sh`, `tools/`, `tests/`) and `supabase db lint` / local `supabase start` where applicable.
- Never put a service-role key, SMTP password, or any secret in the browser bundle, in `supabase-config.js`, or in git. Server-side mail must run in an Edge Function / server with secrets in Supabase secrets, never in `index.html`.

### 2.6 Menu and spacing today (evidence for item 6)

Checked in `index.html` (the inline `<style>` block and the header markup):

- **Sticky top menu:** `header{position:sticky;top:0;...;z-index:5}` and `<header><div class="bar"><div class="logo">DBA <span>· Dream Body Academy</span></div><div id="dba-auth" ...>Аккаунт…</div><nav id="nav"></nav></div></header>`. The `nav()` function fills `#nav` with a button for every section, so the header grows and wraps on small screens (`nav{display:flex;gap:6px;flex-wrap:wrap;margin-left:auto}`, `.bar{...;padding:14px;display:flex;gap:10px;flex-wrap:wrap}`). That is the large sticky menu the owner wants removed.
- **Tight spacing (the “chaos”):** the base scale is small throughout the inline CSS — `main{max-width:980px;padding:14px}`, `.card{padding:14px}`, `.grid{gap:10px}`, `button{padding:8px 12px}`, `.row{gap:8px}`, `.tag{padding:2px 9px;margin:2px}`, `input,select,textarea{padding:9px}`, `h1{font-size:26px;margin:8px 0}`, `h2{font-size:18px;margin:6px 0}`, and card grids use `gap:6px` (`#dba-cards`, `.dba-card`). There is no shared spacing scale and no spacing token — every component sets its own small gaps, so elements sit close together. The header, the logo, the account block and the nav buttons all compete in one sticky bar.
- **No hamburger exists today:** there is no hamburger button, no drawer / slide-in panel, and no menu-open state in the code. This is new UI, not a restyle of an existing drawer.
- **Desktop note:** the current layout is a single centred column (`max-width:980px`) with the same sticky header on desktop and mobile; the media query only shrinks fonts/padding (`@media(max-width:600px)`). So the hamburger change must be designed once for both, not as a mobile-only patch — see §6.2 and D9–D11.

### 2.7 Packages and the workout editor today (evidence for item 7)

Checked in `index.html` (packages are `localStorage`-only prototype data: `S.packageTemplates`, `S.trainerWorkouts`; `MODULES.md` DBA-M05 describes the same prototype):

- **Two different package screens exist, and the owner is describing only one of them.** (a) The **open package** view (`packageMode='open'`): every workout is its own row **with** an «✎ Редактировать» button, calling `openPackageWorkout(t.id,i)`. (b) The **edit package** screen (`packageMode='edit'`, `editPackage(id)`): the workout rows are built from the draft (`packageDraft.workoutIds`) and have **only** ↑ ↓ and ✕ — `movePackageDraftWorkout(i,dir)` and `removePackageDraftWorkout(i)` — and no edit action. That is the gap in item 7, confirmed in code.
- **The editor already exists and is already reused for packages — answer to the plan's question: yes, reuse it.** `workoutConstructor(title, saveLabel, saveFn, backFn, backLabel, hint)` is the single DBA-M05 constructor used for: creating a workout, editing a standalone workout (`openWorkout` / `saveEditedWorkout`), and editing a workout inside a package (`openPackageWorkout` → `workoutConstructor('Редактировать тренировку в пакете','Сохранить изменения','savePackageWorkout','backToPackage','← Пакет «'+t.name+'»', hint)`). It edits the workout title and the exercise list (exercise name, sets / reps / weight / rest via `parseExercise` / `blankExercise`, add / remove / reorder exercise blocks). No second editor may be built.
- **Return path already exists for the open-package flow:** `backToPackage()` clears `workoutDraft` / `packageWorkoutIdx` and returns to `packageMode='open'`; `savePackageWorkout()` saves and then calls `backToPackage()`. Item 7 needs the same return, but back to the **edit** screen (`packageMode='edit'`), not to the open view — see §7 and D12.
- **Shared-workout rule (must be preserved):** `pkgWorkoutShared(t,i)` counts how many packages reference the workout. If it is shared, `savePackageWorkout()` creates a copy (`'tw'+Date.now()`, added to `S.trainerWorkouts`, replacing `t.workoutIds[idx]`) and the hint/toast says the change applies only in this package and the copy appears in «Мои тренировки». If it is not shared, the workout is edited in place. Item 7 must keep this rule exactly — editing from the edit-package screen must not silently change the same workout in other packages.
- **Draft problem (the main design risk for item 7):** `editPackage(id)` works on a draft — `packageDraft={name, workoutIds:[...t.workoutIds], active, fromCopy}` — which is only written back by `savePackageEdit()` («Сохранить пакет»). Opening the workout editor from the edit screen therefore happens while the package itself has unsaved changes (renamed, reordered, added/removed workouts). The plan must decide how the draft survives the round trip — see D12.
- **No database migration for item 7 in the prototype:** packages and workouts live in `localStorage` only; there is no Supabase table for packages/workouts in the migrations checked. Item 7 is an `index.html`-only change. When workouts/packages are later wired to Supabase (a separate plan), the same flow must be re-implemented against the API — the plan must not pretend this item wires them to Supabase.

### 2.8 “★ Favourite exercises” block today (evidence for item 8)

Checked in `index.html` and `js/favourites-picker.js` / `js/supabase/favourites-view.js` (DBA-M05):

- The block is the “★ Избранные упражнения” picker at the top of the workout constructor (`workoutConstructor` calls `loadFavourites(...)` with the picker state; the picker lives in `js/favourites-picker.js`, rendering in `js/supabase/favourites-view.js`).
- **Default state today:** the picker state is `{state:'loading', items:[], query:'', muscle:'', error:'', seq:0}` — `muscle:''` (empty) means “all groups”, so as soon as favourites load the whole list is shown, ranked (`rankFavourites`). The filter is rendered by `favPickerHtml(st, on)` as a `<select>` whose first option is `<option value="">Все группы мышц</option>` followed by the groups derived from the items' `muscle_group` values (`muscleGroups(items)` — a group value can be comma-separated, e.g. “плечи, ягодицы” counts under both groups).
- **Search today:** the search input (`#dba-favpick-q`, placeholder «🔍 Быстрый поиск по названию…») sets `query` and re-renders results through `paintResults` / `filterFavourites(ranked(), st)`; `filterFavourites(items, {query='', muscle=''})` filters by normalised name (`rankFavourites` / `normName`) and by `muscle_group`. The exact predicate (whether the name search is applied before or after the muscle filter, and whether an empty query returns everything) must be verified in `filterFavourites` during implementation — the plan's search rule in §8 (D15) is written so it holds either way, by defining the intended behaviour explicitly.
- **Scope warning:** the same `favourites-view.js` helpers are also used by the catalogue panel on the home page (`js/home-supabase.js` per the file header). The item-8 change must be scoped to the constructor picker (`js/favourites-picker.js` / `favPickerHtml` as used in the constructor), not to the shared filter, or the home catalogue would change too. The home panel is out of scope unless the owner says otherwise.
- **Data:** favourites come from Supabase `favourite_exercises` (with the exercise joined) or, offline, from `localStorage` (`dba-favourite-exercises`, `loadFavourites` in `favourites-view.js`). Item 8 changes only the picker's gating, not the data — **no migration**.

### 2.9 Creating a package today (evidence for item 9)

Checked in `index.html` (DBA-M05; packages are `localStorage`-only, `S.packageTemplates`, `S.trainerWorkouts`):

- **“Create package” is a panel on the same page today.** The packages page has a full-width plaque button (`<button class="createPlaque" id="pkg-create-btn">➕ Создать пакет</button>`, `.createPlaque{...}` in the inline CSS). Clicking it opens the package editor as an in-page panel (`packageMode='edit'`, `packageEditor()`), not a separate page — that is the behaviour item 9 changes.
- **The package is assembled from “My workouts” with a per-workout count — the existing “Сколько раз” field.** The creation flow lists all `S.trainerWorkouts` (the same list shown in the «Мои тренировки» section) with, per workout, `<label>Сколько раз<input id="pt_${w.id}" type="number" min="0" value="0"></label>`. Saving reads those counts and builds `workoutIds` by repeating each workout id as many times as its count (`for(let i=0;i<c;i++)ids.push(w.id)`), then creates the template (`S.packageTemplates.unshift({id:'pt'+Date.now(), name:n, workoutIds:ids})`). So “how many times” today means: how many times that workout occurs in the package (the trainer's “times / days” from the addendum). The count `0` means “not included”.
- **The draft editor (`packageEditor()`) is the other half of the flow:** name input `#pkgName`, rows built from `packageDraft.workoutIds` (each row shows the workout title **and its exercises** — `w.exercises.map(...)` — plus ↑ ↓ ✕, and, after item 7, «Редактировать»), add a workout via the select `#pkgAddWorkout` + “＋ Добавить тренировку”, and save via `savePackageEdit()` (filters ids to workouts that still exist in `S.trainerWorkouts`, writes the draft back, returns to `packageMode='open'` with a toast). The two mechanisms (count builder and draft editor) must be reconciled into one constructor page — see §9 and D16–D18. The implementation task must not keep two different “create package” flows.
- **Exercises are shown today wherever a package lists workouts:** in the draft editor rows and in the open-package view (`${ex.name} ${ex.sets}×${ex.reps}` per exercise). Item 9 removes the exercise list **only from the creation page**; exercises stay visible inside each workout through its editor (item 7) and in the workout constructor. Whether the edit-package screen also hides exercises is a decision for the owner (D18) — the default in this plan is creation page only, so item 7's edit screen is unchanged by item 9.
- **No database migration for item 9 in the prototype:** packages and workouts live in `localStorage` only. Item 9 is an `index.html`-only change (plus the DBA-M15 route).

## 3. Decisions the owner must make at approval time

These are decisions, not implementation. The plan recommends a default for each; the owner confirms or changes it when approving the plan.

| # | Decision | Recommended default | Why it matters |
|---|---|---|---|
| D1 | Module numbers | Use `MODULES.md` numbers (invitations = DBA-M04 / DBA-M03; trainees UI = DBA-M04; navigation + hamburger menu + spacing = new DBA-M15; packages / workout constructor / favourites = DBA-M05). Correct the task labels, do not renumber. | Avoids numbering collisions with DBA-M02 (profiles) and DBA-M13 (billing). |
| D2 | How email is sent | **Option A (§4):** Supabase Auth `inviteUserByEmail` called from a new Edge Function with the service-role key, plus custom SMTP in Supabase. | Browser code cannot call the admin invite API with the anon key, and cannot hold the service-role key. |
| D3 | If email cannot be fixed quickly | **Variant 2 (copy link) ships first** as the working manual fallback, even before email works. | The trainer can already reach the client in a messenger; this unblocks the owner immediately. |
| D4 | Invitation link format | Token link, e.g. `https://<site>/?invite=<token>` (or `#/invite/<token>` once M15 routing exists), single-use, 7-day expiry (owner to confirm 7 vs. 14 days). | A plain link with the client's email in the URL, or a never-expiring link, would leak PII and allow reuse. |
| D5 | Resend limits | Resend allowed, minimum 60 seconds between resends per invitation, maximum 5 resends per invitation; then the trainer must create a new invitation. Owner to confirm. | Prevents accidental spam and abuse of the mail sender. |
| D6 | What “active” means | `trainer_clients.status = 'active'` — the client accepted the invitation **and** has a profile / account. “Inactive” = `status = 'pending'` with no acceptance yet. `declined` / `ended` are shown separately (not as “inactive”). | Prevents a declined client being shown as “waiting for a reply”. |
| D7 | Old invitations | Existing `pending` rows with no invite metadata are shown as “invitation date unknown” until they are resent once through the new flow. No backfill is invented. | `created_at` is not proof an email was sent. |
| D8 | Routing approach | Hash routing in `index.html` first (no build step, works on GitHub Pages); separate HTML files only if the owner wants a multi-page app. See §6. | Keeps static hosting; a server router is not available. |
| D9 | Hamburger on desktop | **Same hamburger on desktop and mobile** (one shell, D10): a compact button in the top corner on all screen sizes; no separate desktop top nav bar is kept. Alternative (owner to choose): on wide screens the drawer is still a hamburger, but it opens as a narrower right-side panel with the same links. | The owner asked for the sticky menu to be removed, not only on mobile. Keeping a desktop top bar would keep the problem the owner reported. |
| D10 | Drawer behaviour | Slides in **from the right**, overlays content (does not push it), closes on: the close (×) button, tapping the dimmed backdrop, pressing Escape, or choosing a destination (which navigates and closes it). Focus moves into the drawer on open and returns to the hamburger button on close. | Right-side entry is the owner's requirement; overlay (not push) keeps the content from reflowing; focus handling is required for keyboard users. |
| D11 | Spacing scale | Introduce **one shared spacing scale** in the shell CSS (e.g. tokens for section gap, card gap, card padding, and element gap — exact pixel values to be set in implementation, starting from roughly doubling today's 6–14px gaps), and apply it app-wide in the same pass. No page keeps its own ad-hoc gaps. | “More air everywhere” cannot be delivered page by page without a shared scale — otherwise the app stays uneven. Owner to confirm at approval whether any dense view (e.g. tables / exercise lists) is exempt. |
| D12 | Unsaved package draft when opening the workout editor (item 7) | **Recommended: keep the draft in memory and return to it unchanged.** Opening a workout from the edit-package screen does **not** save the package; `packageDraft` (name, order, added/removed workouts) survives the round trip and the trainer returns to the still-unsaved edit screen. Alternative (owner to choose): auto-save the package first, then open the editor — simpler, but it saves a package the trainer had not finished editing. | If the draft is discarded, the trainer loses the reorder/rename work they did before tapping “Edit”. If it is auto-saved, an unfinished package becomes live. The owner must pick one. |
| D13 | Shared workout edited from the edit-package screen (item 7) | **Keep the existing `pkgWorkoutShared` copy rule:** a workout used in more than one package is copied on save, the copy replaces it only in this package, and the UI says so (same hint/toast as `savePackageWorkout` today). A workout used only in this package is edited in place. | Editing must not silently change the same workout in other packages or in «Мои тренировки». |
| D14 | Workout in a package already assigned to clients (item 7) | **Recommended: editing the template changes future assignments only; already-assigned clients keep the version they received, unless the owner says otherwise.** The implementation task must first check in code whether assigned packages are snapshots or live references, and record the answer in the PR — do not assume. | If assigned clients see live template changes, an edit mid-program changes their training without warning; if they see snapshots, the trainer must re-assign to propagate the edit. |
| D15 | Quick search vs. the muscle-group gate (item 8) | **Recommended: search searches ALL favourites immediately, even before a group is chosen.** Typing a name is explicit intent, so the search shows matching favourites across all groups (each result shows its muscle-group tag). If a group is also selected, the search narrows within that group. Clearing the search returns to the group-gated state (empty list if no group is chosen). Alternative (owner to choose): search is also gated by the group — rejected by default, because a trainer who knows the exercise name would be forced to pick a group first, which defeats “quick search”. | This is the question the owner asked in addendum 3. Without a decision, the implementation cannot know whether typing a name should show results before a group is chosen. |
| D16 | “How many times” on the create-package page (item 9) | **Keep the existing field and its meaning:** the per-workout “Сколько раз” number input (`pt_<workout-id>`, min 0, default 0) from `S.trainerWorkouts`; `0` = not included; `N` = the workout occurs `N` times in the package (in the order the workouts appear in «Мои тренировки»). The label stays «Сколько раз»; the number is the trainer's “times / days” for that workout. Reordering of the resulting package happens on the edit screen (item 7, ↑ ↓), not on the creation page. Owner to confirm the label and whether the count should instead be interpreted as days of the week. | The count already exists and already builds `workoutIds` by repetition; inventing a second counting model would create two different package shapes. |
| D17 | Save / cancel on the create-package page (item 9) | **Save** creates the template and opens the created package (consistent with `savePackageEdit()` returning to `packageMode='open'` today). **Cancel / back** returns to the packages list and discards the draft; if a name was entered or any count is > 0, ask for confirmation before discarding. | Without a confirm-on-cancel rule, a trainer can lose a half-built package by tapping back; without a defined save target, the flow has no clear end state. |
| D18 | Where exercises are hidden (item 9) | **Creation page only.** The create-package page shows workout titles (+ the “Сколько раз” input) and no exercise names. The edit-package screen (item 7) and the open-package view keep their current rows. Owner to say if the edit screen should also hide exercises. | The owner asked for the creation page only; extending the hiding to the edit screen would change item 7's screen without being asked. |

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
4. **Accept flow:** a new accept page / route (see §6, DBA-M15) that reads the token, validates it server-side (Edge Function or RPC), creates / links the profile, and flips `trainer_clients.status` from `pending` to `active` (or `club_memberships` from `invited` to `active`). Accepting must be idempotent — opening the link twice must not create two rows or two accounts.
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

## 6. Work package C — Navigation, hamburger menu and spacing (proposed DBA-M15)

### 6.1 Finding

There is **no app-shell / routing module** in `MODULES.md` (M01–M14) and **no router in the code**. `index.html` is a single page whose sections are shown/hidden by `go()` / `setTab()`; clicking a client renders the detail in-page below the list. That is the behaviour to replace. Because the change touches every tab and every detail view, it is a cross-cutting shell change — it does not belong inside DBA-M04 alone.

### 6.1 Proposal — separate pages (item 5)

- **Create DBA-M15 — App shell & navigation** (new module, next free number, no renumbering). Add it to `MODULES.md` in the implementation task, with the scope below. If the owner prefers, the same work can be tracked as a sub-task of DBA-M04, but the plan recommends a separate module because it affects all modules' pages.
- **Scope of DBA-M15:** the shell (header, tab bar, back navigation), the router, route definitions, deep links, and the rule that detail views are pages, not in-page panels. Each feature module keeps owning its own page content; M15 owns only how pages are reached.
- **Recommended approach (D8): hash routing, no build step** — e.g. `#/trainees`, `#/trainees/<client-id>`, `#/trainer`, `#/clubs`, `#/account`, and per-tab routes for every existing tab. Hash routing works on static GitHub Pages hosting without a server, keeps the back button working, and makes a client link shareable. The alternative (one HTML file per page) would duplicate the shell in every file and is not recommended for this codebase.
- **Behaviour:** clicking a client navigates to `#/trainees/<id>` and renders the client as a full page (with back to «Мои подопечные»); clicking any tab navigates to that tab's route and updates the URL. The in-page detail area (`#trainerDetail` / `renderClientDetail()` rendering below the list) and any bottom-panel pattern are removed; direct navigation to a route (paste the URL, refresh) must open the same page. Unknown routes show a “page not found” state with a link back to the trainer page.
- **Accept-invite route:** `#/invite/<token>` (or `/?invite=<token>` if the Auth email link requires a query param — decide in implementation, see D4) is part of M15's route table but its logic belongs to Package A.
- **Package routes (items 7 and 9, see §7 and §9):** `#/packages/<package-id>/edit/workouts/<workout-id>` (workout edit from the edit-package screen) and `#/packages/new` (create package) are also part of M15's route table; their content belongs to DBA-M05 (§7, §9).

### 6.2 Hamburger menu and interface spacing (item 6, owner addendum 1 — also DBA-M15)

This is part of the same module as §6.1, because the hamburger menu **is** the navigation: once the sticky top nav is removed, the hamburger is the only way to move between pages. It must therefore be built together with the router, not as a separate later change — otherwise the app would have routes with no way to reach them.

**What changes:**

1. **Remove the large sticky menu:** delete the sticky `header` / `.bar` / `#nav` top bar as it exists today (`header{position:sticky;top:0}`, `#nav` filled by `nav()` with a button per section). Nothing sticky remains at the top of the screen. The logo and the account block (`#dba-auth`) move out of that bar — see point 4 below for where they go.
2. **Compact hamburger button:** one small button, three small horizontal lines, fixed in a top corner (recommended: top-right, so it sits on the same side the menu opens from; owner to confirm top-right vs. top-left at approval — D9/D10 assume top-right). It is always visible, on every page, and it is the only persistent navigation control. Minimum touch target 44×44px even though the three lines themselves are small; label it for screen readers (`aria-label`, `aria-expanded`, `aria-controls`).
3. **Menu slides in from the right:** tapping the hamburger opens a drawer that slides in from the right edge, overlays the page (does not push content sideways), and dims the rest of the screen with a backdrop. It lists the same destinations the old top nav had (the sections built today by `nav()`, plus Account), each as one row linking to its route (§6.1). It closes on: the close (×) button inside the drawer, tapping the backdrop, pressing Escape, or choosing a destination — choosing a destination navigates (route change) and closes the drawer in the same action. Focus moves into the drawer on open and returns to the hamburger button on close; while open, the page behind it does not scroll.
4. **Clean screen when closed:** when the menu is closed, there is **no** top bar at all — no sticky header, no logo strip, no nav row. Content starts at the top of the viewport and takes the full width (within the existing `max-width:980px` centred column, or a wider column if the spacing work changes it — see D11). The logo / app name and the account entry live **inside** the drawer (top of the drawer: logo, then the account / sign-in state, then the navigation links), not on the page. The only chrome left on a closed page is the small hamburger button itself.
5. **More air everywhere:** introduce one shared spacing scale in the shell CSS and apply it across the whole app in the same pass — section gaps, card gaps, card padding, gaps between a label and its field, between buttons in a row, and between a card's title and its body. Starting point for implementation (to be confirmed by a visual check with the owner, D11): roughly double today's 6–14px gaps (e.g. card padding 14px → 20–24px, grid/card gaps 6–10px → 16–24px, section margins 10px → 20–32px), while keeping text sizes readable. The scale must be defined once (CSS variables in the shell, e.g. in `index.html`'s style block or a new `css/shell.css` if the implementation splits styles out) and reused — no page keeps its own ad-hoc gaps, or the app will stay uneven. Dense views that genuinely need compact rows (exercise lists, tables) must be named explicitly in the implementation task and agreed with the owner; the default is the airy scale everywhere.
6. **No other navigation is added:** do not add a bottom tab bar, a second sticky bar, or a floating menu as well. One hamburger, one drawer, one route system. If a page needs a back action, it uses the in-page back link (e.g. back to «Мои подопечные» on a client page), not a second nav bar.

**How it combines with the desktop version (D9):**

- **One shell for desktop and mobile (recommended).** The app today is already one centred column (`max-width:980px`) with the same header on all sizes, so there is no separate desktop shell to keep. The hamburger + right drawer is used on desktop exactly as on mobile: same button position, same drawer, same links. This is the simplest option and it is what the owner asked for (remove the sticky menu — not “remove it only on mobile”).
- **What changes on wide screens:** only the drawer's width and the content column — the drawer is a fixed-width panel on the right (e.g. 320–360px, owner to confirm) instead of near-full-width, and the content column may use the wider spacing scale. The hamburger does **not** turn back into a top nav bar above a breakpoint, and the drawer does **not** become a permanent left sidebar on desktop — either of those would reintroduce a persistent menu and contradict the “clean screen” requirement.
- **Desktop-only additions allowed:** keyboard shortcut to open the menu (e.g. a documented key, if the implementation adds one) and hover states on drawer rows. No extra visible navigation on desktop.
- **If the owner later wants a desktop sidebar**, that is a new decision and a new plan change — it must not be slipped into this implementation as a “desktop exception”.

### Files / areas (Package C, items 5 and 6)

- Changed: `index.html` (router, `go()` / `setTab()` replaced by route changes, detail rendering moved to a page view; remove sticky `header` / `.bar` / `#nav`, add hamburger button + right drawer, apply the shared spacing scale to the inline `<style>` block), `MODULES.md` (add DBA-M15), `README.md` (route list + how to open the menu, if it documents navigation).
- New (if needed): a small router module, e.g. `js/router.js` (recommended over adding more inline script to `index.html`, so the shell can be tested separately), and a shell style module if styles are split out of `index.html` (e.g. `css/shell.css` — decide in implementation; do not split styles just for this plan).
- **Migration: no.** Routing, menu and spacing are client-side only.
- **Dependency:** Package C should be built after, or in parallel with, Package B's card work — the cards are the entry point to the client page, so the two packages share the `showTrainerClients()` → client-page handoff. The hamburger menu and the router must be built in the **same** phase (they depend on each other), and the spacing pass must be applied to every page in that same phase — including the trainees cards from Package B and the client page — or the app will be half airy and half cramped. Do not build the router without the hamburger, and do not apply spacing to one page only.

## 7. Work package D — Edit a workout inside a package (DBA-M05; packages labelled DBA-M13 in code comments)

### Finding — the gap is only on the edit screen

- The workout editor **already exists and is already reused** for packages. `workoutConstructor(...)` in `index.html` is the single DBA-M05 constructor for creating a workout, editing a standalone workout (`openWorkout` / `saveEditedWorkout`), and editing a workout inside an open package (`openPackageWorkout` / `savePackageWorkout` / `backToPackage`). **Answer: yes, reuse the existing DBA-M05 editor; do not build a second editor.**
- The gap is specific: on the **open package** view (`packageMode='open'`) each workout row has «✎ Редактировать»; on the **edit package** screen (`packageMode='edit'`, `editPackage(id)`) each row has only ↑ ↓ ✕ (`movePackageDraftWorkout`, `removePackageDraftWorkout`). `MODULES.md` DBA-M05 already documents the open-view edit; it does not document the edit-screen gap — the implementation task should update that DBA-M05 text.
- The shared-workout copy rule already exists (`pkgWorkoutShared`, `savePackageWorkout`): a workout referenced by more than one package is copied on save so the change stays in this package. Keep it (D13).

### What changes

1. **“Edit” action on every workout row of the edit-package screen:** add a «Редактировать» button next to ↑ ↓ ✕ on each row rendered from `packageDraft.workoutIds` in `editPackage()`. It opens the same `workoutConstructor` used by `openPackageWorkout`, with the same title, exercise list and parameters (exercise name, sets, reps, weight, rest). No new editor, no duplicated exercise-editing code.
2. **Separate page (navigation, item 5 / DBA-M15):** the editor opens as its own route, e.g. `#/packages/<package-id>/edit/workouts/<workout-id>` (exact route to be fixed in the implementation, consistent with §6.1), not as an in-page panel or overlay. The hamburger menu stays available on that page. The back link in the editor reads e.g. «← Редактировать пакет» (back to the package edit page), not «← Пакет» — the return target is the edit screen, which is different from the existing `backToPackage()` return to the open view.
3. **Save → return to editing the package:** on «Сохранить изменения» the workout is saved (with the D13 copy rule), and the app navigates back to `#/packages/<package-id>/edit` with the package draft restored exactly as it was (D12). On cancel / back without saving, the trainer also returns to the edit screen with the draft unchanged and the workout unchanged. The edited workout's new title / exercise count must be visible in the row immediately on return.
4. **Draft preservation (D12 — owner decision required):** recommended default is to keep `packageDraft` in memory across the round trip and not save the package when opening the editor. The implementation must also decide what happens on a page refresh while the workout editor is open: the in-memory draft would be lost, so the implementation must either (a) persist the draft (e.g. `sessionStorage`) until the package is saved or cancelled, or (b) show a clear warning that unsaved package changes will be lost on refresh. The chosen behaviour must be stated in the implementation PR; silently losing the draft is not acceptable.
5. **Shared-workout handling (D13):** keep `pkgWorkoutShared` exactly. If the workout is shared, save creates the copy, replaces it only in this package's draft (`packageDraft.workoutIds`), and shows the existing hint/toast that the change applies only in this package and the copy appears in «Мои тренировки». If it is not shared, edit in place. The copy must be created at save time, not when the editor is opened (opening and cancelling must not create a copy).
6. **Assigned clients (D14 — owner decision required):** before implementing, check in code whether a package assigned to clients is a live reference or a snapshot, and record the answer in the PR. Recommended default: template edits affect future assignments only.

### Files / areas (Package D)

- Changed: `index.html` only — `editPackage()` (add the «Редактировать» button per draft row), a new `openPackageDraftWorkout()` / `savePackageDraftWorkout()` pair (or reuse `openPackageWorkout` / `savePackageWorkout` with a return-to-edit parameter — decide in implementation; do not duplicate `workoutConstructor`), the route table (§6.1, DBA-M15), and the DBA-M05 text in `MODULES.md`.
- **Migration: no.** Packages and workouts are `localStorage`-only in the prototype; there is no Supabase table for them in the migrations checked. If a later plan wires packages/workouts to Supabase, that is a separate migration and a separate plan — this item must not be used to start that wiring silently.
- **Dependency:** Package D depends on Package C (DBA-M15 routing) — the editor must open as a route, not as an in-page panel. It can be built in the same phase as Package C or immediately after it, but not before the route system exists. It does not depend on Packages A–B (invitations).

## 8. Work package E — “★ Favourite exercises” block in the workout constructor (DBA-M05)

### Finding — the list is shown before the trainer asks for it

- Today the picker starts with `muscle:''` (empty = all groups), so the full favourites list is rendered as soon as it loads, and the filter's first option says «Все группы мышц». The owner wants the opposite: nothing shown by default, and the filter must ask the trainer to choose a group first. This is a gating change in the picker, not a data change and not a new picker.

### What changes

1. **Default: no list, nothing expanded.** When the workout constructor opens, the “★ Избранные упражнения” block shows only its heading, the search input, and the group filter — the results area (`#dba-favpick-results`) is empty, with a hint instead of a list, e.g. “Выберите группу мышц, чтобы увидеть избранные упражнения”. No exercise is rendered until a group is chosen or a search is typed (see point 3).
2. **Filter default label.** The empty `<option value="">` in `favPickerHtml` changes from «Все группы мышц» to «Выберите группу мышц». The empty value must stop meaning “show all”: with no group chosen and no search typed, the list stays empty. The “All groups” option is removed — there is no way to browse all favourites at once without searching (that is the owner's requirement, not an oversight; if the owner later wants an “All” option back, that is a plan change).
3. **List appears only after a specific group is chosen — and only that group's exercises.** Choosing a group (e.g. «Спина») renders only favourites whose `muscle_group` includes that group (an exercise with a comma-separated value such as “плечи, ягодицы” appears under each of its groups, as today). Changing the group re-renders the list for the new group. If the chosen group has no favourites, show an explicit empty state, e.g. “В этой группе пока нет избранных упражнений”, instead of a blank area.
4. **Quick search by name (D15 — the owner's question, answered): search searches ALL favourites immediately, even before a group is chosen.** Typing in «🔍 Быстрый поиск по названию…» is an explicit request, so it bypasses the group gate: results are matching favourites across all groups, each result showing its muscle-group tag so the trainer can see which group it belongs to. If a group is also selected, the search narrows within that group. Clearing the search returns to the group-gated state (the chosen group's list, or the empty hint if no group is chosen). The search must keep working exactly as today otherwise (normalised-name matching via `rankFavourites` / `filterFavourites`, results re-rendered on input). The implementation must verify the exact predicate in `filterFavourites` before changing it, and must not change the search ranking.
5. **Scope: constructor picker only.** The change is made in `js/favourites-picker.js` and in `favPickerHtml` as used by the constructor. The shared helpers in `js/supabase/favourites-view.js` (`filterFavourites`, `rankFavourites`, `muscleGroups`) stay generic; the home catalogue panel (`js/home-supabase.js`), which uses the same helpers, must keep its current behaviour (it still shows its list) unless the owner explicitly asks for the same gating there. Do not change the shared filter's default to “show nothing”.
6. **State handling:** the picker state (`query`, `muscle`) is reset each time the constructor opens (a group chosen in a previous workout must not leak into the next one). The loading and error states stay as today (`state:'loading'` / `error`); while loading, the hint area shows the loading state, not a stale list.

### Files / areas (Package E)

- Changed: `js/favourites-picker.js` (default state / gating, reset on open), `js/supabase/favourites-view.js` (`favPickerHtml` — default option label, empty-state hints, results gating as used by the constructor; keep the shared filter generic), `index.html` (no change expected — the constructor block inherits the picker behaviour; verify the “★ Избранные упражнения” heading and the search input stay in place).
- **Migration: no.** Favourites data (`favourite_exercises` / `localStorage` fallback) is unchanged.
- **Dependency:** none on Packages A–D, except that the constructor is reached through the Package C routes (item 5) and the Package D edit flow (item 7) — the picker change must be verified in all three entry points (create workout, edit standalone workout, edit workout in a package).

## 9. Work package F — Creating a package (DBA-M05)

### Finding — creation is an in-page panel, and exercises leak into it

- “Create package” is a full-width plaque button (`<button class="createPlaque" id="pkg-create-btn">➕ Создать пакет</button>`) on the packages page; it opens the package editor as an in-page panel (`packageMode='edit'`, `packageEditor()`), not a separate page. That is what item 9 changes.
- The creation flow already assembles a package from “My workouts” with a per-workout count: it lists all `S.trainerWorkouts` with, per workout, `<label>Сколько раз<input id="pt_${w.id}" type="number" min="0" value="0"></label>`, and saving builds `workoutIds` by repeating each workout id as many times as its count, then creates the template (`S.packageTemplates.unshift({id:'pt'+Date.now(), name:n, workoutIds:ids})`). That count field and that list are the reuse answer — see below.
- Exercises are shown today wherever a package lists workouts (the draft editor rows render `w.exercises.map(...)`, the open-package view renders `${ex.name} ${ex.sets}×${ex.reps}` per exercise). Item 9 removes the exercise list from the **creation page only** (D18).

### What changes

1. **“Create package” opens a separate package-constructor page (DBA-M15 route, e.g. `#/packages/new`).** The button navigates to that route and renders a full page — not an in-page panel, not a plaque, not a bottom sheet. The hamburger menu stays available on that page (§6.2). The old in-page `packageMode='edit'` creation panel is removed; the edit-package screen (item 7) is a different page (`#/packages/<package-id>/edit`) and stays.
2. **The package is assembled from ready-made workouts in “My workouts” — reuse, not a new list.** The creation page lists the trainer's workouts from the same source as the «Мои тренировки» section (`S.trainerWorkouts`, in the same order), one row per workout. No second workout list, no copy of the data, no new workout picker. If «Мои тренировки» is empty, the page states that the trainer must first create a workout, with a link to the workout constructor — it must not show an empty form with no way forward.
3. **Reuse the “How many times” («Сколько раз») field — exactly as it exists (D16).** Each workout row has the existing per-workout number input (`pt_<workout-id>`, `type="number"`, `min="0"`, default `0`). `0` = not included; `N` = that workout occurs `N` times in the package (its id is repeated `N` times in `workoutIds`, in the order the workouts appear in «Мои тренировки»). Saving reads the counts with the existing builder logic and creates the template (`id:'pt'+Date.now()`, name from the package-name field, `workoutIds` as built). The package-name field is required — saving with an empty name shows an error and creates nothing. Reordering the resulting package happens on the edit screen (item 7, ↑ ↓), not on the creation page.
4. **No exercises on the creation page (D18).** Each row shows the workout title and the “Сколько раз” input (plus, if already available, a short meta line such as the workout's duration — only data the workout already has; no exercise data is rendered). No exercise names, sets, reps or weights appear anywhere on the creation page. Exercises live inside workouts: the trainer sees them by opening a workout in the editor (item 7) or in the workout constructor. The draft editor's `#pkgAddWorkout` select-add mechanism is not used on the creation page — the count inputs are the selection mechanism — so the implementation must reconcile the two creation mechanisms into this one page (see the risk in §12); it must not keep a second, hidden “create package” flow.
5. **Save / cancel (D17).** Save (“Создать пакет”) creates the template and opens the created package (consistent with `savePackageEdit()` returning to `packageMode='open'` today). Cancel / back returns to the packages list and discards the draft; if a name was entered or any count is > 0, ask for confirmation before discarding.

### Files / areas (Package F)

- Changed: `index.html` only — the “Создать пакет” button becomes a route link to `#/packages/new`; the creation panel becomes the constructor page (reuse `S.trainerWorkouts`, the `pt_<id>` “Сколько раз” inputs and the count-based save builder; remove `w.exercises` rendering from the creation rows); the route table (§6.1, DBA-M15); `MODULES.md` (DBA-M05 text — the creation flow).
- **Migration: no.** Packages and workouts are `localStorage`-only in the prototype.
- **Dependency:** Package F depends on Package C (DBA-M15 routing) — the constructor must open as a route. It can be built in the same phase as Package D (item 7) or immediately after it, but not before the route system exists. It does not depend on Packages A–B (invitations).

## 10. Order of work (recommended sequence)

| Phase | Work | Depends on | Exit criteria |
|---|---|---|---|
| 0 | Diagnosis (§4 Step 0) + owner decisions D1–D18 | Nothing | Written diagnosis (row created? Auth log? mail received?) + owner approval of this plan and D1–D18. |
| 1 | Migration + Edge Function (send / accept invite) + custom SMTP (owner dashboard action) | Phase 0 | A test invitation email arrives in a test mailbox; the accept link flips a `pending` row to `active`; no secret is in the client bundle. |
| 2 | “My trainees” cards: real data source, active / inactive split, resend, Variant 1 (date + «ответа нет»), Variant 2 (copy link) | Phase 1 (needs the token + `last_invited_at` fields) | All acceptance tests in §11 for Packages A–B pass on a preview deployment. |
| 3 | DBA-M15: hash router, client page, tab routes, remove in-page detail panel **and** hamburger menu (right drawer) + shared spacing scale applied app-wide | Phase 2 (or in parallel once the card handoff is agreed) | All acceptance tests in §11 for Package C pass; back button, refresh, and direct URL all open the same page; the menu opens/closes as specified and the closed screen is clean. |
| 4 | DBA-M05: “Edit” on every workout row of the edit-package screen, reusing `workoutConstructor`, as a separate page with return to package editing | Phase 3 (routing) | All acceptance tests in §11 for Package D pass. |
| 5 | DBA-M05: favourites picker gating (item 8) and create-package constructor page (item 9) | Phase 3 (routing, for item 9); item 8 has no routing dependency | All acceptance tests in §11 for Packages E–F pass. Item 8 may ship before item 9 in the same phase. |
| 6 | Docs + module list update | Phases 1–5 | `MODULES.md` (DBA-M04, DBA-M05 + new DBA-M15), `docs/SUPABASE.md` (SMTP + invite flow, no secrets), and `README.md` (routes + hamburger menu) are updated in the same PR(s). |

Do not start Phase 1 until the owner has approved this plan. Do not merge Phases 1–5 as one large PR if they can be reviewed separately — one PR per phase is recommended.

## 11. How to verify (acceptance tests)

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

### Package C — navigation, hamburger menu and spacing (DBA-M15)

1. Clicking a client changes the URL to the client page and shows the client as a full page; the browser back button returns to «Мои подопечные».
2. Refreshing on a client page, and pasting the client URL into a new tab, opens the same client page (no “blank page” / no redirect to the list).
3. Clicking each tab changes the URL to that tab's route; refreshing on a tab keeps that tab open.
4. No in-page bottom panel / detail area appears below the list when a client is opened.
5. An unknown route shows a not-found state with a link back.
6. **Hamburger (item 6):** on every page, the only persistent navigation control is the small three-line button; there is no sticky header or top nav bar on any page, on mobile or desktop. Tapping it slides the menu in from the **right**; it lists all destinations (same as the old top nav, plus Account); choosing one navigates and closes the menu.
7. **Menu close:** the menu closes via the close button, the backdrop, Escape, and destination choice; focus returns to the hamburger button; the page behind does not scroll while the menu is open.
8. **Clean closed screen:** with the menu closed, content starts at the top and takes the full width; the logo and account block are inside the drawer, not on the page. Check this on a phone-width viewport and on a desktop-width viewport.
9. **Spacing:** on every page (trainees list, client page, account page, and at least one form page), elements no longer touch each other — cards, buttons, labels and fields have visibly larger gaps than today's 6–14px scale. Check at phone width and desktop width; check that no dense view was silently left cramped and no view was broken by the wider gaps (no clipped text, no overlapping buttons).
10. **Desktop:** the same hamburger + right drawer is used on desktop (no top nav bar reappears above a breakpoint, no permanent sidebar). The drawer is a fixed-width right panel on desktop.

### Package D — edit a workout inside a package (DBA-M05)

1. On the “Edit package” screen, every workout row shows «Редактировать» next to ↑ ↓ ✕; tapping it opens the workout editor as a **separate page** (the URL changes to the workout-edit route) — not an in-page panel.
2. The editor is the existing DBA-M05 `workoutConstructor`: title, exercise list, and per-exercise parameters (sets, reps, weight, rest) are all editable; adding, removing and reordering exercises works.
3. Saving returns to the **edit-package** screen (not to the open-package view), with the package draft intact (name, order, added/removed workouts as before opening the editor) and the edited workout's new title / exercise count visible in its row.
4. Cancelling / going back without saving returns to the edit-package screen with the draft unchanged and the workout unchanged.
5. **Shared workout:** edit a workout that is used in two packages, save, and check the other package still has the original workout, this package has the edited copy, and the copy appears in «Мои тренировки» with the “only in this package” message.
6. **Unshared workout:** edit a workout used only in this package and save — it is edited in place, no copy is created, and no duplicate appears in «Мои тренировки».
7. **Refresh check:** refresh the browser while the workout editor is open (or follow the documented behaviour from D12) — the outcome matches what the implementation PR states (draft preserved via `sessionStorage`, or a clear warning); the draft is never silently lost.
8. The open-package view's existing «Редактировать» still works and still returns to the open-package view (no regression).

### Package E — favourites block in the workout constructor (DBA-M05)

1. Open the workout constructor (create a workout): the “★ Избранные упражнения” block shows the heading, the search input and the filter — and **no exercise list**; the filter reads «Выберите группу мышц».
2. Choose a group (e.g. «Спина»): only favourites of that group are shown; each result shows its muscle-group tag. Choose a different group: the list changes to that group's favourites only.
3. Choose a group that has no favourites: an explicit empty state is shown (“В этой группе пока нет избранных упражнений”), not a blank area.
4. **Search (D15):** with no group chosen, type an exercise name — matching favourites from **all** groups are shown. With a group chosen, typing narrows within that group. Clearing the search returns to the group-gated state (the group's list, or the empty hint if no group is chosen).
5. Reopen the constructor for a second workout: the group filter is reset (no group pre-selected, no list shown) — the previous workout's choice does not leak.
6. The home catalogue panel is unchanged: it still shows its list / filter as before (no regression from the shared helpers).
7. Adding a favourite from the gated list to the workout still works (the “＋” action adds it to the exercise list, as today).

### Package F — creating a package (DBA-M05)

1. Clicking «Создать пакет» changes the URL to `#/packages/new` and shows a **separate full page** (package constructor); no in-page panel appears on the packages page.
2. The page lists the trainer's workouts from «Мои тренировки» (same titles, same order), each row with a “Сколько раз” number input — and **no exercise names, sets, reps or weights anywhere on the page**.
3. Set counts (e.g. workout A = 2, workout B = 1, workout C = 0) and save: the created package's `workoutIds` are `[A, A, B]` — C is not included — and the created package opens.
4. Saving with an empty package name shows an error and creates no package.
5. Cancelling with a name entered or any count > 0 asks for confirmation; cancelling with an empty form returns to the packages list with no package created and no confirmation.
6. The created package can be opened and then edited on the edit-package screen (item 7), where its workouts show «Редактировать» (no regression).
7. Refreshing on `#/packages/new` reopens the same creation page (the draft is empty on refresh, or preserved per the implementation's stated behaviour — the PR must state which).

### Regression

- Run the repo's existing checks (`scripts/check-*.sh`, `tests/`, `supabase db lint` where applicable) and confirm the local Supabase stack still starts (`supabase start`) and the existing migrations still apply cleanly.
- Confirm the prototype demo data path, if kept, is labelled as demo and cannot be mistaken for a real invitation.

## 12. Risks and mitigations

| Risk | Mitigation in this plan |
|---|---|
| Email still goes to spam (shared sender / missing SPF, DKIM, DMARC) | Custom SMTP + verified domain (Phase 1); Variant 2 copy-link as the manual fallback; UI shows sent vs. failed instead of a silent toast. |
| Service-role key or SMTP secret leaks into the client bundle | All mail + token validation runs in an Edge Function with Supabase secrets; the browser only calls the function with the user's session token. Add a review checklist item (§11 A5). |
| Token in a URL is shared / forwarded / logged | Single-use, short expiry (D4), store only the hash, revoke on accept, do not log the plain token, do not put the email address in the link. |
| Resend is used to spam a mailbox | Cooldown + per-invitation resend cap (D5), per-trainer rate limit in the Edge Function, delivery status recorded. |
| A trainer invites a client who already has an account / is already a client | Reuse the existing `pending`/`active` row (unique partial index); the accept flow links the existing profile instead of creating a second account. |
| `created_at` is mistaken for the invitation date | D7: no backfill; show “date unknown” for pre-migration rows. |
| Hash routing breaks deep links if hosting changes | Document the route list in `README.md`; keep routes hash-based so static hosting works; revisit only if the app moves off static hosting. |
| Scope creep into billing (DBA-M13) or profiles (DBA-M02) | Explicitly out of scope (§13); module-number correction in §2.1 prevents mis-filing the work. |
| The deployed app differs from `main` (e.g. a bottom sheet exists only in the deployed build) | Phase 0 must confirm the deployed behaviour against `main` before Phase 3 starts; if the deployed detail UI differs, record the difference in the implementation PR and adjust §6, do not assume. |
| Hamburger hides navigation — users cannot find pages | Drawer lists every destination with the same labels as the old nav; the hamburger is always visible on every page; acceptance tests §11 C6–C8 check discoverability on mobile and desktop. Do not add a second nav system to “help” — that reintroduces the clutter. |
| Spacing pass breaks dense views or makes the app feel empty / too long | One shared scale (D11) applied in a single phase with a visual check on every page (§11 C9); dense views must be named and agreed in advance; no page is exempt by default. |
| Desktop is treated as an exception and the top bar comes back | D9: one shell for desktop and mobile; acceptance test §11 C10 forbids a top nav bar or permanent sidebar above a breakpoint. |
| Drawer is not keyboard / screen-reader usable | D10: focus moves in/out, Escape closes, `aria-expanded` / `aria-controls`, backdrop click; test with keyboard only (§11 C7). |
| Unsaved package draft is lost when opening the workout editor (item 7) | D12: draft is preserved across the round trip (in memory, plus `sessionStorage` or a refresh warning — decided in implementation and stated in the PR); acceptance tests §11 D3, D4 and D7. |
| Editing a shared workout silently changes other packages (item 7) | D13: keep the existing `pkgWorkoutShared` copy rule; copy on save only, never on open; acceptance test §11 D5. |
| Editing a workout changes training already assigned to clients without warning (item 7) | D14: check snapshot vs. live reference before implementing and record it; recommended default is future assignments only; acceptance test to be added once D14 is decided. |
| A second workout editor is built instead of reusing DBA-M05 (item 7) | §7 states reuse explicitly; the implementation PR must show the change as a call to `workoutConstructor`, not a new editor. |
| Favourites gating also changes the home catalogue (item 8) | §8 point 5: scope the change to the constructor picker; keep `filterFavourites` generic; acceptance test §11 E6 checks the home panel is unchanged. |
| Search is gated by the group and becomes useless (item 8) | D15: search bypasses the group gate by design; acceptance test §11 E4 checks search with no group chosen. |
| Two “create package” flows survive side by side (item 9) | §9 point 4: reconcile the count builder and the draft editor into one constructor page; the old in-page creation panel is removed; acceptance test §11 F1 checks there is only the route page. |
| “How many times” is misread as days of the week (item 9) | D16: keep the existing meaning (repetitions in `workoutIds`) and the existing label; the owner confirms the label at approval; if days are wanted, that is a separate change to the count's meaning. |
| Hiding exercises on the creation page hides them everywhere (item 9) | D18: creation page only; the edit and open package views keep their rows; acceptance test §11 F6 checks the edit screen still works. |

## 13. Out of scope

- Billing and subscriptions (DBA-M13) — not touched. (Note the numbering collision in §2.1: packages are DBA-M05, not DBA-M13 Billing.)
- Changing profile / onboarding fields (DBA-M02) beyond what accepting an invitation needs.
- Club invitations beyond reusing the same Edge Function / token flow for `inviteToClub()` (club UI changes are not in this plan unless the owner adds them).
- A new email provider account, domain purchase, or DNS changes beyond the SMTP setup the owner approves — the owner / project admin performs the dashboard and DNS steps; the implementation task only documents them.
- A desktop sidebar, a bottom tab bar, or any second navigation system — explicitly excluded by §6.2 point 6.
- A visual redesign beyond the spacing scale and the shell change (new colours, new branding, new fonts are not in this plan).
- Wiring packages / workouts / favourites to Supabase (items 7–9 are prototype `localStorage`-only changes; Supabase wiring for DBA-M05 is a separate plan).
- Changing the home catalogue panel's favourites behaviour (item 8 is constructor-only).
- Any code change, migration, or PR in this plan file itself. This file is the plan; implementation is a separate, owner-approved task.

## 14. Approval

- [ ] Owner approves the module-number correction in §2.1 (or states the preferred numbering), including the DBA-M13 packages vs. DBA-M13 Billing collision.
- [ ] Owner confirms decisions D1–D18 in §3.
- [ ] Owner approves the sequence in §10 (diagnosis → email fix → cards → navigation + hamburger menu + spacing → package-workout edit → favourites + create package).
- [ ] Owner confirms the SMTP provider / sender address for Phase 1, or approves starting with Variant 2 (copy link) while email is set up.
- [ ] Owner confirms D9 (same hamburger on desktop), D10 (right drawer behaviour), and D11 (shared spacing scale, and any dense view that should stay compact).
- [ ] Owner confirms D12 (unsaved package draft: keep in memory vs. auto-save), D13 (shared-workout copy rule), and D14 (assigned clients: future assignments only vs. live update).
- [ ] Owner confirms D15 (search searches all favourites before a group is chosen), D16 (“Сколько раз” meaning and label), D17 (create-package save/cancel), and D18 (exercises hidden on the creation page only).

Once approved, create a separate implementation task per phase, in a new branch, with a pull request per phase. This plan file is not a PR with code.

## 15. Change log

- 2026-12-13 (first version): plan for items 1–5 (invitations, “My trainees”, Variants 1–2, separate pages).
- 2026-12-13 (owner addendum 1, same day): item 6 added — hamburger menu from the right, removal of the large sticky top menu, clean closed screen, and app-wide spacing (§1 item 6, §2.6, §3 D9–D11, §6.2, §10 Phase 3, §11 Package C tests 6–10, §12 risks, §14). No implementation was started.
- 2026-12-13 (owner addendum 2, same day): item 7 added — “Edit” on every workout row of the edit-package screen, reusing the existing DBA-M05 `workoutConstructor`, as a separate page with return to package editing (§1 item 7, §2.1 packages numbering, §2.7, §3 D12–D14, §7, §10 Phase 4, §11 Package D tests, §12 risks, §14). No implementation was started.
- 2026-12-13 (owner addendum 3, same day): item 8 added — favourites block in the workout constructor: no list by default, filter label «Выберите группу мышц», list only after a group is chosen, and search searches all favourites before a group is chosen (D15) (§1 item 8, §2.8, §3 D15, §8, §10 Phase 5, §11 Package E tests, §12 risks, §14). No implementation was started.
- 2026-12-13 (owner addendum 4, same day): item 9 added — creating a package: separate constructor page `#/packages/new`, assembled from «Мои тренировки» with the reused “Сколько раз” field, no exercises on the creation page (§1 item 9, §2.9, §3 D16–D18, §9, §10 Phase 5, §11 Package F tests, §12 risks, §14). No implementation was started.

---

*Sources checked on `main` (2026-12-13): `MODULES.md` (DBA-M01–DBA-M14; DBA-M05 text describes «Мои пакеты» and the open-view workout edit), `CLAUDE.md` (Plan Mode rule), `index.html` (`inviteClient`, `showTrainerClients`, `selClient`, `go`/`setTab`, no router; `header{position:sticky}`, `#nav`, `.bar`, spacing values in the inline `<style>` block; packages: `editPackage`, `packageDraft`, `movePackageDraftWorkout`, `removePackageDraftWorkout`, `openPackageWorkout`, `savePackageWorkout`, `backToPackage`, `pkgWorkoutShared`, `workoutConstructor`, `packageEditor`, `savePackageEdit`, `.createPlaque` / `pkg-create-btn`, `pt_<workout-id>` “Сколько раз” inputs), `js/favourites-picker.js` (picker state `query`/`muscle`, `loadFavourites`, `paintResults`), `js/supabase/favourites-view.js` (`favPickerHtml`, `filterFavourites`, `rankFavourites`, `muscleGroups`, “Все группы мышц” option), `js/supabase/accounts.js` (`inviteToClub`, `create_trainer_client_request`, `respond_club_membership`), `js/supabase/auth.js` (no invite function), `supabase/config.toml` (`[auth.email]`, no `[auth.email.smtp]`), `supabase/migrations/20261211090100_accounts_clubs_relationships.sql` (`trainer_clients`, `club_memberships`), `docs/SUPABASE.md` (auth / email confirmation, no invitation flow), and the repository file tree (`supabase/` has no `functions/` folder). No pull request was created for this plan; the plan is saved on branch `plan/invites-trainees-navigation` only.*
