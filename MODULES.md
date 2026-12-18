# DBA — Dream Body Academy: module map (DBA-M01 … DBA-M15)

Backend: Supabase project **dba-dream-body-academy** (ref `yhojzgomqmqvudcmnnob`).
Frontend: static `index.html` (GitHub Pages) + ES modules in `js/supabase/`.

Status legend: **Schema+API** = tables, RLS, RPCs and JS service module exist and are
tested locally; **Prototype UI** = exists only in the localStorage test UI
(`index.html`), not yet wired to Supabase; **Planned** = defined here only.

> Numbering note: commits before this increment already used `DBA-M05` for the
> trainer workout constructor, so M05 stays "Workout programs/templates" and the
> rest of the list is ordered around it.

> **Assumption markers.** Items tagged **[ASSUMPTION]** were not specified by the
> product owner and were chosen to make the schema coherent. Confirm or change them.

---

## DBA-M01 — Auth & accounts
- **Purpose:** Sign-up/sign-in via Supabase Auth; every user has exactly one account role.
- **Key entities:** `auth.users`, `public.profiles.account_role` (`trainer` / `client` / `club`), trigger `private.handle_new_user`.
- **Dependencies:** none.
- **Status:** Schema+API (`js/supabase/auth.js`, `js/supabase/auth-redirect.js`, `js/supabase/profile.js`); editable profile UI (`account.html`); Prototype UI (test logins in `index.html`); e-mail-link landing screen `#/auth/complete`.
- **E-mail links (2026-12-15):** Supabase Auth invite / recovery / magic links land on `/#access_token=…&type=…` (or `/#error=…`). supabase-js consumes the fragment; the app keeps the link type and opens `#/auth/complete`:
  «Завершите регистрацию» (invite: name + password, role fixed by the invitation, inviting trainer shown), «Новый пароль» (recovery), «Принять приглашение» (magic link with pending invitations), or an expired-link explanation. `account.html` has «Забыли пароль?». Completion is recorded in `user_metadata.registration_completed_at`; an invited account without it is sent back to the form.
- **Editable profile (правка 1, owner-approved 2026-12-18):** `account.html` «Профиль» shows Имя / Роль / E-mail and three forms — «Имя» (`profiles.full_name` + auth `user_metadata.full_name`, 1–120 characters), «E-mail» (`auth.updateUser({ email })` with a redirect to `account.html?email=changed`; the confirmation link goes to the **new address only** — live `mailer_secure_email_change_enabled=false`, Russian letter `supabase/templates/email-change.html`, workflow task `set-email-change`; until the link is opened the old address signs in and «Ожидает подтверждения: …» is shown; same address / taken address / rate limit are explained in Russian), «Пароль» (current password checked by signing in with it — a wrong one changes nothing; new password ≥ 8 characters with letters and digits, entered twice, must differ). Role stays read-only. The «Каталоги» block (exercise / food counts) is removed. Code: `js/supabase/profile.js`; tests `tests/profile.test.js`, browser scenario P in `scripts/e2e-auth-landing.mjs` (1280 and 390 px), live `scripts/e2e-profile.mjs` (workflow «Supabase app check» → `profile-e2e`).
- **Acceptance criteria:**
  - Sign-up with `options.data.account_role` creates a `profiles` row automatically; an invalid/missing role falls back to `client`.
  - An invite, recovery or magic link never shows «Страница не найдена»; an invited user sets a password and name before using the app; an expired or reused link explains what to do next.
  - Anonymous (`anon`) role has no access to any table or RPC.
  - No service-role/secret key can be loaded by client code (`js/supabase/config.js` rejects it).
  - Account role cannot be changed after onboarding is completed.
- **[ASSUMPTION]** Email + password and magic link are the initial providers; email confirmation enabled. Account role is self-declared at sign-up (it grants no privileges by itself — club powers come from club ownership).

## DBA-M02 — Profiles & onboarding
- **Purpose:** Personal data and the client onboarding questionnaire.
- **Key entities:** `profiles` (name, avatar, bio, phone, locale, timezone, `onboarding_completed_at`), `client_intakes` (birth date, height, weight, `goal_code`, `experience_level`, injuries, `dietary_notes`, `workouts_per_week`).
- **Dependencies:** M01.
- **Status:** Schema+API+UI for the client questionnaire (`js/supabase/intake.js`, `js/supabase/intake-view.js`).
- **«Анкета клиента» (2026-12-16, owner decisions from the E2E test):** the questionnaire pops up right after a client accepts a trainer invitation (`#/intake?welcome=1`, every path: invite link, `#/auth/complete`, «Принять приглашение») and is optional — «Заполнить позже» stores `user_metadata.intake_prompt_dismissed_at` and leads to `#/client`, where a «Заполните анкету» card stays until it is filled. The client fills and edits it any time under «Моя анкета» (`#/intake`). Questions: birth date; height; weight; goal (`weight_loss` похудение / `muscle_gain` набор массы / `maintenance` поддержание / `definition` рельеф); experience (`none` / `lt_1y` до года / `1_3y` 1–3 года / `gt_3y` больше 3 лет); injuries and limitations; nutrition and allergies; workouts per week (1–7). The trainer sees the answers on the trainee card (`#/trainees/<id>`) or «Анкета не заполнена». Every weight change is written to `body_measurements` (M08) by trigger `client_intakes_weight_history`. Migration `20261216120000_client_intake_questionnaire.sql` (forward-only; the old free-text `goal` / `experience` columns stay, the UI no longer writes them).
  - **[ASSUMPTION]** Every answer is optional (only ranges are checked); the questionnaire counts as filled once it has been saved; it pops up once per account.
- **Acceptance criteria:**
  - Users edit only their own profile; only whitelisted columns are updatable.
  - Profiles of trainers are visible to all signed-in users (directory); client profiles only to themselves, their (pending/active) trainers and admins of their clubs.
  - Intake is readable by the client and their **active** trainers only; only the client writes it; club admins and former trainers see nothing (`supabase/tests/090_client_intake.sql`).
  - After accepting an invitation the client is offered the questionnaire once and can put it off; «Моя анкета» is always in the client menu.
- **[ASSUMPTION]** Trainer phone/bio are public to signed-in users.
- **After the questionnaire (bug fix 2026-12-17):** «Сохранить» / «Заполнить позже» lead to `#/client`, which is now the client's OWN card (DBA-M04). Before the fix `#/client` was the localStorage prototype hard-wired to the seed client «Алексей», so a newly invited client saw a stranger's package, workout, KBJU plan and weekly history.
- **Trainer's public card:** `profiles.trainer_details` (jsonb: `info` специализация, `social`, `contact`, `work`, `credentials`; migration `20261217120000_client_card_self_view.sql`) next to `full_name`, `avatar_url` (http(s) only), `bio`, `phone`. A signed-in trainer edits them on «Мой профиль» (`#/trainer`, saved to Supabase instead of the prototype's localStorage «Данил»); clients open the card at `#/trainers/<id>`.

## DBA-M03 — Clubs & memberships
- **Purpose:** Clubs (gyms), their owners/admins, trainers and clients.
- **Key entities:** `clubs`, `club_memberships` (role `owner/admin/trainer/client`, status `invited/requested/active/declined/removed/left`), RPCs `respond_club_membership`, `end_club_membership`.
- **Dependencies:** M01, M02.
- **Status:** Schema+API (`js/supabase/accounts.js`); Prototype UI (catalogue, club card, trainer invite).
- **Acceptance criteria:**
  - Only `club` accounts can create clubs; the creator becomes `owner` automatically.
  - Admins invite trainers/clients; only the owner invites admins; users may request to join.
  - Invites are accepted by the invitee, join requests by a club admin; no direct UPDATE/DELETE of memberships.
  - Membership role must match the user's account role.
  - Owner cannot leave or be removed.

## DBA-M04 — Trainer–client relationships
- **Purpose:** Who trains whom; the basis of every trainer permission.
- **Key entities:** `trainer_clients` (status `pending/active/declined/ended`, optional `club_id`), `client_invitations` (pending invites, delivery metadata, token hash and server-encrypted link token), RPCs `respond_trainer_client`, `end_trainer_client`, helper `private.is_trainer_of()`.
- **Dependencies:** M01–M03.
- **Status:** Schema+API.
- **Acceptance criteria:**
  - Trainer, client or a club admin may create a *pending* link; only the counterparty can accept.
  - Only **active** links grant access to client data (intake, plans, diary, workout logs, chat start).
  - Ending a link immediately revokes the trainer's access.
  - At most one open (pending/active) link per trainer–client pair.
- When the invite link's `?invite=<token>` does not survive the Supabase e-mail redirect, `accept-invite` (`list-pending` / `accept-pending`) accepts the pending invitations addressed to the client's **verified** e-mail instead; acceptance still goes through `accept_client_invitation`.
- Trainers see active clients and pending invitations from Supabase; pending invitations can be resent once per 24 hours or have their original link copied without sending another email.
- In the prototype, the trainer's list is the `#/trainees` page and each active client opens a deep-linkable `#/trainees/<client-id>` page; navigation is provided by DBA-M15.
- **[ASSUMPTION]** When a club admin pairs a trainer with a client, the client confirms (the trainer is assumed to agree as club staff).
- **The client's own card `#/client` (bug fix, owner-approved 2026-12-17):** always about the signed-in user (`auth.uid()`), never seed data. Header: the client's name (not «Клиент · <имя>»), «Тренер: <имя>» from the **active** `trainer_clients` link, linking to the trainer card `#/trainers/<id>`, and «Написать тренеру» (opens the direct dialog, DBA-M09/M10); without an active trainer — «Тренер пока не назначен». Body: workouts and progress from `get_trainee_progress(auth.uid())` (DBA-M08); until the trainer assigns anything — «Тренер пока ничего не назначил» (no package, workouts or progress). Package and KBJU blocks return when assignments for them are in Supabase (DBA-M13/M07). Code: `js/supabase/my-trainer.js`, `js/supabase/client-card-view.js`; tests `tests/client-card.test.js`, `supabase/tests/130_client_card.sql`, browser scenario M in `scripts/e2e-auth-landing.mjs`, live `scripts/e2e-client-card.mjs` (workflow «Supabase app check» → `client-card-e2e`).
- **Trainee card, task 3 (owner-approved 2026-12-17):** on `#/trainees/<id>` the questionnaire (DBA-M02) is **collapsed by default** — one full-width «Анкета» row button with its status («заполнена» / «заполнена частично» / «не заполнена»), `aria-expanded`; a press opens the answers, a second press closes them; another client's card opens collapsed again (state `traineeIntakeOpen`, not `<details>`, because the page re-renders). Every workout under «Тренировки» (upcoming and finished, on the trainer's and the client's own card) is a row-link that opens the workout itself (DBA-M06 below).

## DBA-M05 — Workout programs & templates
- **Purpose:** Exercise catalogue, trainer's reusable workouts ("constructor" blocks), multi-week programs.
- **Key entities:** `exercises` (global + custom), `workout_templates`, `workout_template_exercises`, `workout_plans`, `favorite_exercises`; RPC `create_session_from_template`.
- **Dependencies:** M04.
- **Status:** Schema+API (`js/supabase/workouts.js`); Prototype UI (workout constructor).
- **Assign from the client card (2026-12-17, step C):** the card's «Добавить тренировку» opens `#/trainees/<id>/assign/workout` (`js/supabase/trainee-assign.js`): pick a saved template + a date → `create_session_from_template` snapshot → back on the card, where the session appears under «Предстоящие». «＋ Создать новую» goes to the constructor (`#/workouts/new?for=<id>`); saving there also creates the Supabase template — only when every exercise was picked from the catalogue (a template row needs a catalogue exercise), and returns to the assignment flow.
- **«Избранные упражнения» (2026-12-13):** the former «Черновик упражнений» is the trainer's list of favourite exercises (owner decision). Table `favorite_exercises` (owner-only RLS, trainers only; draft items migrated in), RPCs `set_favorite_exercise` (★ on catalogue cards), `list_favorite_exercises` (with `use_count` = placements in the trainer's saved workouts; UI adds constructor workouts and sorts most used first), `build_workout_from_exercises` (build from ticked favourites; favourites unchanged). Panel and the constructor both show favourites with quick name search and a muscle-group filter; the constructor shows them first.
- **Muscle-group dictionary (2026-12-15, fixes «Выберите группу мышц» showing only 2 groups):** table `muscle_groups` (15 rows, `code` / `name_ru` / `sort_order`, read-only for signed-in users, none for `anon`): Шея, Трапеции, Плечи, Грудь, Спина, Поясница, Бицепс, Трицепс, Предплечья, Пресс, Ягодицы, Квадрицепс, Задняя поверхность бедра, Приводящие, Икры. `exercises.muscle_groups text[]` holds codes (first = main group, max 5; own exercises max 3); the `muscle_group` text is kept and derived from the codes by trigger `exercises_muscle_groups_sync` (old clients that send only text get codes mapped from it; unknown codes are refused). Migration `20261215120000_muscle_groups.sql` (forward-only) backfills every row; `create_own_exercise` takes `p_muscle_groups`; `list_favorite_exercises` returns `muscle_groups`. The workout constructor and the favourites panel always list the 15 groups with counts (+ «Без группы · N» when some favourites have no group); the catalogue has the same filter (`#/catalogue?muscle=<code>`, `_none` = own exercises without a group); own exercises get group chips in the form and «Указать группу мышц» / «Изменить группы мышц» on their card. Groups are by **primary** muscles only. Client list: `js/supabase/muscle-groups.js` (a unit test keeps it equal to the migration).
- **Exercise library expansion (2026-12-16, plan approved by the owner 2026-12-15):** the global catalogue grows from 697 to **1 377** exercises: 680 from [free-exercise-db](https://github.com/yuhonas/free-exercise-db) (Unlicense; data fields only, no images or instructions); 207 of its 887 records dropped as duplicates of the seed / MoveKit / earlier rows. wger (per-entry CC licences) is wired but waits for an API snapshot (`scripts/exercise-import/wger/fetch-snapshot.mjs`; `wger.de` is not reachable from the cloud build environment). Generator `scripts/exercise-import/build-migrations.mjs` (pinned + SHA-256-checked inputs, deterministic, `--check`): dedupe key «normalised English name | main group | equipment», reviewed decisions in `dedupe-decisions.txt`, precedence seed → MoveKit → free-exercise-db → wger, existing rows never changed. Every imported row carries `license` / `license_url` / `attribution` (migration `20261216090000_exercise_license.sql`; MoveKit = CC BY 4.0) and its group codes. Russian names: LLM translation with a MoveKit-derived glossary (`glossary-ru.json`); the owner reviews the sample in `scripts/exercise-import/report.md`. Counts, per-group coverage, unmapped and dropped rows: `report.md` / `report.json`. Instructions translation is a later stage (free-exercise-db only).
  - **[ASSUMPTION, approved 2026-12-15]** abductors → Ягодицы; Serratus anterior → Грудь; Brachialis → Бицепс; wger exercises with no muscles in «Arms» / «Legs» / «Cardio» are not imported (listed in the report); all categories (stretching, cardio, plyometrics, strongman, olympic lifts) are included.
  - [ASSUMPTION — approved by the owner 2026-12-15] the 15-group list above; «Кор» is renamed «Пресс» (obliques included); «Передняя большеберцовая» (5 MoveKit exercises) is merged into «Икры» (the original muscle names stay in each exercise's description); no «Ноги» / «Руки» / «Всё тело» groups; trainers' own exercises are never guessed from their names.
- **«Найти в каталоге» always visible (owner decision 2026-12-17):** in «Создать тренировку» → «Избранные упражнения» the link «Найти в каталоге: <выбранная группа>» (`#/catalogue?muscle=<code>`, new tab) stands under the group's cards **or** under its empty state — for every selected group, with favourites or without — and follows the dropdown (`favFindLinkHtml` in `js/supabase/favourites-view.js`, repainted by `js/favourites-picker.js`). Not shown for «Выберите группу мышц» and «Без группы» (no catalogue group). Tests: `tests/favourites.test.js`, browser scenario N in `scripts/e2e-auth-landing.mjs` (1280 and 390 px), live `scripts/e2e-catalogue-link.mjs` (workflow «Supabase app check» → `catalogue-link-e2e`).
- **Per-exercise «Рекомендация» (правка 3(в), owner-approved 2026-12-18):** each exercise block of the workout constructor has «Рекомендация клиенту» (≤ 1000 characters) next to «Отдых / заметка» — advice for this exercise only, in addition to the workout's general note. Columns `workout_template_exercises.recommendation` and `session_exercises.recommendation` (migration `20261218100000_exercise_recommendation.sql`); `create_session_from_template` copies it into the assigned snapshot, `update_assigned_session` accepts it per exercise. The opened workout shows «Рекомендация тренера: …» under the exercise (trainer and client); the client's exercise screen shows it prominently (DBA-M06). Tests: `supabase/tests/150_exercise_recommendation.sql`, `tests/session-editor.test.js`, browser scenario O, live `scripts/e2e-session-edit.mjs`.
- The prototype's trainer workout list and editor use `#/workouts`, `#/workouts/new` and `#/workouts/<workout-id>`; packages use `#/packages` and deep-linked package detail/edit/workout pages. `#/favorites` opens the catalogue's trainer favourites view. Route ownership stays with DBA-M15; workout and package content stays with M05.
- On the package edit screen, each workout can also be edited in the existing `workoutConstructor` at a deep-linked route; the unsaved package draft is stored locally and restored when returning to or reopening the edit screen.
- **Acceptance criteria:**
  - Templates are private to the trainer who owns them.
  - A template can be assigned only to an active client; assignment creates a planned session with exercises and target sets.
  - Programs (`workout_plans`) in `draft` are invisible to the client.

## DBA-M06 — Workout logs
- **Purpose:** What the client actually did.
- **Key entities:** `workout_sessions` (status `planned/in_progress/completed/skipped/cancelled`, session RPE, notes), `session_exercises`, `session_sets` (reps, weight, duration, RPE 1–10 in 0.5 steps, notes, completion).
- **Dependencies:** M05.
- **Status:** Schema+API; **client execution live (2026-12-18, правка 3)** — exercise screen, fact per set, rest timer, «В прошлый раз», questionnaire; **the client's own workouts (правка 2)** — two tabs, create / run / «Повторить», source «сам / от тренера».
- **Acceptance criteria:**
  - Client sees and logs own sessions; active trainers see and edit all sessions of their clients.
  - Club admins and former trainers have no access to logs.
  - `started_at` / `completed_at` and set `completed_at` are maintained automatically.
- **Open and edit an assigned workout from the client card (task 3, owner-approved 2026-12-17):** the workout row on the card opens `#/trainees/<client-id>/sessions/<session-id>` — title, date, status and every exercise with «sets × reps · weight», notes and, for completed sets, the logged fact. While the session is `planned` and has no completed set, «Редактировать тренировку» switches the same screen to the full workout constructor (DBA-M05: catalogue autocomplete, «Избранные упражнения», add / remove / reorder, sets, reps, weight, notes, date). «Сохранить» calls RPC `update_assigned_session(p_session_id, p_title, p_scheduled_on, p_exercises)` (migration `20261218090000_edit_assigned_session.sql`, SECURITY INVOKER): title, date and the exercise list of the **same** `workout_sessions` row are replaced in one transaction — same id, no copy, the template it came from is untouched (snapshot). Only the client's **active** trainer (42501 otherwise: the client, another or a former trainer, anon); a started / finished session or one with a completed set is refused (55000) so the client's logged results are never rewritten; exercises must be catalogue exercises the caller can see (a row whose catalogue exercise was deleted may be kept by name); 1–50 exercises, sets 1–50, reps 1–1000, weight 0–1000 kg. **[ASSUMPTION]** per-set targets are uniform after an edit (sets = rows, reps/weight of the first set; sessions from templates are uniform anyway). The client opens the same workout read-only from their own card (`#/client/sessions/<session-id>`). Code: `js/supabase/session-editor.js`, `js/supabase/session-view.js`; tests `tests/session-editor.test.js`, `tests/client-card.test.js`, `supabase/tests/140_edit_assigned_session.sql`, browser scenario O in `scripts/e2e-auth-landing.mjs` (1280 and 390 px), live `scripts/e2e-session-edit.mjs` (workflow «Supabase app check» → `session-edit-e2e`).
- **The client runs a workout (правка 3, owner-approved 2026-12-18):** on `#/client/sessions/<id>` every exercise is a button (row-link with the plan, «есть рекомендация тренера» and «сделано N из M») to its own screen `#/client/sessions/<id>/exercises/<session-exercise-id>`: the trainer's plan (sets × reps × weight), the trainer's per-exercise recommendation (DBA-M05), **«В прошлый раз»** — the client's completed sets of the same catalogue exercise in their last other workout (RPC `get_last_exercise_fact(p_session_exercise_id)`, SECURITY INVOKER, the client or their active trainer only), a reps and a weight field per set (the plan is the placeholder; ticking an empty field logs the plan), «✓ Подход» saves the fact **at once** into `session_sets` (the first ticked set moves the workout to `in_progress`; «Снять» unticks), a **rest timer** that starts by itself on each ticked set with presets 60 / 90 / 120 s (the choice is remembered in `localStorage`; «Стоп»; sound and vibration at the end; works offline), «← Предыдущее / Следующее упражнение →». «Завершить тренировку» (after the first ticked set) opens the questionnaire — energy 1–5, fatigue 1–5, next time «легче / так же / тяжелее», optional comment — and calls RPC `complete_my_session(p_session_id, p_energy, p_fatigue, p_next_load, p_notes)` (migration `20261218110000_session_run.sql`, SECURITY INVOKER): the session's client only (42501), planned / in progress only (55000), ranges and ≥1 ticked set (22023); new columns `workout_sessions.energy_level`, `fatigue_level`, `next_load` (comment = `client_notes`). The finished workout shows the client their answers; the trainer's opened workout shows the fact per exercise and «Отзыв клиента после тренировки». Code: `js/supabase/session-run.js`, `js/supabase/session-run-view.js`; tests `tests/session-run.test.js`, `supabase/tests/160_session_run.sql`, browser scenario R (1280 and 390 px), live `scripts/e2e-session-run.mjs` (workflow → `session-run-e2e`).
- **The client's own workouts (правка 2, owner-approved 2026-12-18):** `#/client` («Мои тренировки») has two tabs (`role=tablist`, hash `#/client?tab=trainer|own`; «Тренировки тренера» opens first when the client has an active trainer, else «Мои тренировки»). «＋ Создать тренировку» opens `#/client/workouts/new` — the same workout constructor with catalogue autocomplete, sets / reps / weight / note and a date, **without** «Избранные упражнения» and «Рекомендация клиенту» (trainer features) — and calls RPC `create_my_session(p_title, p_scheduled_on, p_exercises)` (client role only, catalogue exercises only, the same limits as `update_assigned_session`). An own workout is a workout on a date (not a template): it runs exactly like a trainer's one (fact per set, timer, questionnaire); «Редактировать» (the same constructor) while it is planned with no ticked set; **«Повторить»** (`#/client/workouts/new?repeat=<id>`) pre-fills the constructor from it and creates a NEW workout on the chosen date. **Source:** column `workout_sessions.source` (`trainer` | `client`, migration `20261218120000_client_own_sessions.sql`; backfill `created_by = client_id` → `client`), set by trigger from `auth.uid()` on insert — it cannot be faked or changed later (42501). **Who edits:** helpers `private.can_edit_session` / `can_edit_session_exercise` — the client edits only `source = client`, the active trainer only `source = trainer`; they back the write policies of `workout_sessions` (update / delete), `session_exercises` and `session_sets`, and `update_assigned_session` (42501 «the client created this workout — only they can edit it»). Reading is unchanged: the trainer sees the client's own workouts, tagged «создал сам», read-only with «Клиент создал эту тренировку сам — редактировать её может только он». Every workout row and opened workout carries the tag «сам» / «от тренера» (trainer view: «создал сам» / «от тренера»). Code: `js/supabase/own-workouts-view.js`, `createMySession` / `repeatDraft` in `js/supabase/session-editor.js`; tests `tests/own-workouts.test.js`, `supabase/tests/170_client_own_sessions.sql`, browser scenario S (1280 and 390 px), live `scripts/e2e-client-workouts.mjs` (workflow → `client-workouts-e2e`).

## DBA-M07 — KBJU nutrition plans
- **Purpose:** Calories / protein / fat / carbs targets and a food diary.
- **Key entities:** `nutrition_plans` (effective dates, status), `nutrition_daily_targets` (default + weekday overrides), `foods` (per-100 g catalogue), `meal_entries`; RPC `get_daily_nutrition`.
- **Dependencies:** M04.
- **Status:** Schema+API (`js/supabase/nutrition.js`); Prototype UI (KBJU card).
- **Acceptance criteria:**
  - Only the client's active trainer creates/edits plans; the client reads non-draft plans.
  - No two **active** plans of one client overlap in dates (DB exclusion constraint).
  - Client owns the diary; active trainer can read it but not edit.
  - Daily summary returns weekday-specific targets when present, otherwise the default.
- **Food catalogue hidden (правка 4, owner-approved 2026-12-18):** the «Продукты (КБЖУ)» block of the catalogue page (`#/catalogue`, 14 global foods) is hidden by the feature flag `foodCatalogue` in `js/features.js` (classic script in `<head>` of `index.html` and `account.html`; ES modules read it through `js/supabase/features.js`, a missing flag = off). While it is off the page makes no `foods` request, the title and the menu item read «Каталог упражнений» (was «Каталоги упражнений и КБЖУ»). Nothing is deleted: `foods`, `nutrition.js`, `foodCard` stay; `foodCatalogue: true` brings the block and the label back. Trainer nutrition plans and the client's daily summary (`get_daily_nutrition`) are not affected. Other links to the food catalogue: none (the profile's «Каталоги» counts were removed by правка 1). Tests: `tests/features.test.js`, `tests/nav-items.test.js`, browser scenario U (flag off at 1280/390 px, flag on), `scripts/e2e-deployed.mjs`.
- **[ASSUMPTION]** Macros are stored per diary entry (snapshot), not recomputed from the catalogue.

## DBA-M08 — Progress tracking
- **Purpose:** Body metrics, photos and adherence over time.
- **Key entities:** `body_measurements` (weight so far; `source` = `intake` from the questionnaire trigger or `manual`); planned: waist, body-fat %, `progress_photos` (private bucket), weekly adherence view over M06/M07.
- **Dependencies:** M02, M06, M07.
- **Status:** Schema+API for the weight history (`listWeightHistory` in `js/supabase/intake.js`, 2026-12-16) and the trainee-card progress (2026-12-17, step C); the rest Planned; Prototype UI (weekly history bars).
- **Workout feedback (2026-12-18, правка 3):** the post-workout questionnaire (energy, fatigue, next load, comment — DBA-M06) is stored on the session and shown to the trainer; finished workouts and their tonnage enter `get_trainee_progress` as before.
- **One progress for both sources (правка 2, 2026-12-18):** `get_trainee_progress` counts the trainer's and the client's own workouts together; `upcoming` / `recent` rows carry `source`, `weeks` carry `completed_self`, and the card shows «Выполнено за неделю: N (от тренера M · сам K)» for the trainer and the client.
- Weight history is append-only: the client reads and adds own manual rows, active trainers read, nobody edits or deletes; questionnaire rows are written only by the trigger.
- **Trainee-card progress (2026-12-17, step C):** RPC `get_trainee_progress(p_client_id)` returns one payload for the card (`#/trainees/<id>`): weight points (last 12), upcoming/recent sessions (DBA-M06), the 12-week strip (scheduled/completed per ISO week), weekly tonnage Σ(reps × weight) of completed sets, working weights per exercise (top 5; **[ASSUMPTION]** the heaviest completed set of a session, last 8 sessions), the soft streak (owner decision 2026-12-17: a week counts at ≥1 completed workout; an empty current week does not break the streak yet) and last activity. Access: the client's **active** trainer, and since 2026-12-17 the client for themselves (own card `#/client`, migration `20261217120000`); another client, a former trainer and anon get an error (checked inside the RPC; SECURITY INVOKER, so table RLS applies too). The card renders instructive empty states instead of blanks; assigning from the card is DBA-M05's `create_session_from_template` through `#/trainees/<id>/assign/workout`.
- **Acceptance criteria:** client-owned data, readable by active trainers; photos in a private bucket with signed URLs; weekly chart of workouts done vs planned and KBJU adherence.

## DBA-M09 — Chat
- **Purpose:** Trainer ↔ client and club ↔ member messaging.
- **Key entities:** `conversations` (direct with unique pair key, group), `conversation_participants` (read pointer `last_read_at`, mute), `messages`; RPCs `start_direct_conversation`, `create_group_conversation`, `mark_conversation_read`, `get_unread_counts`, `delete_message`; Realtime on `messages`.
- **Dependencies:** M03, M04.
- **Status:** Schema+API (`js/supabase/voice-chat.js`) + **live UI (2026-12-17, step B)**: `#/chat` inbox and `#/chat/<id>` thread in index.html, pure view helpers in `js/supabase/chat-view.js`.
- **Live access (2026-12-17, step B):** `private.can_access_conversation` gates every chat policy (conversations, participants, messages, voice storage): a direct thread lives only while `private.can_message` holds for the other participant; a club group — only while the caller is an active member of that club; a plain group — while another participant is still messageable. **When a trainer-client link ends, the history becomes invisible to BOTH sides** (rows stay in the database). `get_chat_inbox()` returns the caller's accessible conversations with previews and unread counters; `mark_conversation_read` is gated by the same predicate and also marks the caller's DBA-M12 notifications for the conversation read.
- **Acceptance criteria:**
  - A conversation can be started only with an active trainer/client or between a club admin and an active member.
  - Only participants read messages; sender identity is forced to `auth.uid()`.
  - Unread counters per conversation (total and voice) and read state per participant.
  - Messages are soft-deleted by their sender only.

## DBA-M10 — Voice messages (mandatory, first-class)
- **Purpose:** Record, send, list and play voice notes in chat.
- **Key entities:** `messages.kind = 'voice'` with `voice_storage_path`, `voice_duration_ms`, `voice_mime_type`, `voice_size_bytes`, `voice_waveform`, `transcript`, `transcript_status`; private Storage bucket `voice-messages` with RLS policies.
- **Dependencies:** M09.
- **Status:** Schema+API (`voice-chat.js`, `voice-recorder.js`, `voice-utils.js`); contract in `docs/VOICE_MESSAGES.md`. **Live UI (2026-12-17, step B):** recording from the thread composer (MediaRecorder via `VoiceRecorder`, timer + cancel), playback with a signed URL, duration countdown and a progress bar; storage policies follow `private.can_access_conversation`, so a voice file stops being readable when the relationship ends.
- **Acceptance criteria:**
  - Upload only to `<conversation_id>/<own user id>/…` of a conversation the user participates in; files readable only by participants; bucket is private (signed URLs).
  - A voice message row is rejected unless the audio object exists and the path matches the conversation and sender.
  - Allowed formats webm/ogg/mp4/m4a/mp3/aac/wav, ≤ 20 MB, ≤ 10 min.
  - Transcripts can only be written by a backend using the service role; clients may only request one (`pending`).
- **[ASSUMPTION]** Transcription provider not chosen; the worker contract is defined but no worker is deployed.

## DBA-M11 — Scheduling
- **Purpose:** Booking personal training slots.
- **Key entities (planned):** `trainer_availability`, `bookings` (links to `workout_sessions`), package balance consumption.
- **Dependencies:** M04, M06, M13.
- **Status:** Planned; Prototype UI (session dates in packages).
- **Acceptance criteria:** no double booking of a trainer slot; client cancels within policy window; booked session appears in both calendars.

## DBA-M12 — Notifications
- **Purpose:** Push / e-mail / in-app notifications (new message, voice note, invite, assigned workout).
- **Key entities:** `notifications` (kind `message` / `voice_message` / `assigned_workout` / `workout_completed`, `read_at`, `emailed_at`), `push_subscriptions` (planned); Edge Function `notify-unread`.
- **Dependencies:** M09, M10, M04, M06.
- **Status:** Schema+API for the table, the message trigger and the e-mail digest (2026-12-17); **in-app layer live (2026-12-17, step B)**: `notifications` joined the Realtime publication, `js/supabase/notifications.js` (list / unread count / mark read / sender lookup / subscription), the «Сообщения» menu badge shows the total unread count, and a toast («Новое сообщение от …» / «Новое голосовое сообщение от …») fires on each new notification; opening a conversation marks its notifications read together with the messages.
- **E-mail digest (2026-12-17, owner-approved):** a trigger on `messages` writes one notification per non-muted participant except the sender. pg_cron + pg_net call the `notify-unread` Edge Function every 5 minutes; it sends through Resend **at most one e-mail per hour per conversation**, containing only «У вас N непрочитанных» and a link to the conversation — never message text or audio. Selection and the hourly limit live in `get_digest_candidates` / `mark_digest_emailed` (service role only). `profiles.notify_email` (default true) opts a user out. The function is deployed **disabled**: without the `RESEND_API_KEY` secret it sends nothing; the cron tick also needs the Vault entries `notify_unread_url` / `notify_cron_secret` (see `docs/SUPABASE.md`). On the live project neither exists yet (checked 2026-12-17 via `diagnose-invites`).
- **«Клиент выполнил тренировку» (правка 3, 2026-12-18):** when a session becomes `completed`, the trigger `private.notify_workout_completed` (SECURITY DEFINER) writes one `workout_completed` notification per **active** trainer of the client (unique per session and trainer, so a status flip does not repeat it). The trainer gets the realtime toast «Клиент <имя> выполнил тренировку «…»»; an open client card or that workout refreshes. The e-mail digest still takes only message kinds.
- **Acceptance criteria:** user receives a notification for a new message within 1 minute; per-user mute respected (`conversation_participants.muted`).

## DBA-M13 — Billing & subscriptions
- **Purpose:** Training packages, club/trainer subscriptions, payments.
- **Key entities (planned):** `packages`, `package_purchases`, `subscriptions`, payment-provider webhooks (Edge Function, service role only).
- **Dependencies:** M03, M04, M11.
- **Status:** Planned; Prototype UI (packages without payment).
- **Prototype UI — trainer «Мои пакеты» (2026-12-13):** each package is a tile (large name, «N тренировок · M упражнений», workout titles, «Назначен N клиентам»), with «Редактировать», an «Активен / Не активен» switch and «Дублировать пакет». Package detail and edit views expose per-workout «Редактировать» actions using the existing DBA-M05 constructor; shared workouts are copied for this package, and package-edit drafts survive navigation and reload until saved or cancelled. Assigned workouts are snapshots created at assignment time; template edits affect future assignments only. Inactive packages cannot be attached to a client but stay editable. Still localStorage only (`index.html`).
- **Acceptance criteria:** payment state only written by the webhook (service role); client sees own purchases; trainer sees remaining sessions of own clients.
- **[ASSUMPTION]** Payment provider not chosen.

## DBA-M14 — Admin & analytics
- **Purpose:** Platform operations and club/trainer dashboards.
- **Key entities (planned):** `platform_admins` (service-role managed), aggregated views/materialised views for club dashboards (active clients, sessions per trainer, retention).
- **Dependencies:** all.
- **Status:** Planned.
- **Acceptance criteria:** club dashboards show only aggregates for their own club (no access to chats, diaries or workout logs); platform admin actions are audited.

## DBA-M15 — App shell & navigation
- **Purpose:** Shared application shell, page routing, deep links, and navigation between feature-owned pages.
- **Key entities:** Hash routes (`#/home`, `#/clubs`, `#/trainer`, `#/trainees`, `#/trainees/<client-id>`, `#/trainees/<client-id>/assign/workout` (DBA-M05 assignment flow, step C), `#/trainees/<client-id>/sessions/<session-id>` and `#/client/sessions/<session-id>` (an assigned workout opened from the card, DBA-M06, task 3), `#/client?tab=trainer|own` and `#/client/workouts/new[?repeat=<session-id>]` (the client's two workout tabs and own workout constructor, DBA-M06, правка 2), `#/intake` (client «Моя анкета», `?welcome=1` after an accepted invitation, owned by M02), `#/workouts` (with `#/workouts/new?for=<client-id>` returning to the assign flow, step C), `#/packages`, `#/favorites`, `#/catalogue` (with an optional `?muscle=<code>` filter owned by M05), `#/account`, `#/client`, `#/club`, `#/auth/complete`); Supabase Auth fragments (`#access_token=…`, `#error=…`) are recognised and never treated as page paths; right-side navigation drawer; shared CSS spacing tokens.
- **Dependencies:** M01–M05 (routes connect their screens; feature data and behavior remain owned by those modules).
- **Status:** Prototype UI (`index.html`); static-hosting-compatible hash router.
- **Acceptance criteria:**
  - Main screens and existing detail/edit screens have route-backed URLs; direct links, refresh, browser back and forward resolve to the same page.
  - Unknown paths show a not-found page; trainee detail pages are separate from the trainee list.
  - A compact hamburger is the only persistent app navigation control. It opens the same right-side drawer on desktop and mobile, with backdrop, Escape, close-button and destination closing; focus returns to the trigger and background scrolling is locked while open.
  - The drawer contains the app identity, account entry and role-appropriate destinations.
  - One shared CSS spacing scale is applied to app screens, including the account page, without changing the existing visual language.
- **Role-aware drawer on every page (правка 2, owner-approved 2026-12-18):** `account.html` used a static drawer that showed the trainer items «Мои подопечные» / «Мои пакеты» / «Избранные упражнения» to clients. It now builds the drawer from `navDestinations(role)` (`js/supabase/nav-items.js`) after the profile loads (signed out: common items only); a client gets «Мои тренировки» (`#/client`) and «Моя анкета». `tests/nav-items.test.js` runs index.html's inline `nav()` for every role and requires the same list, so the two drawers cannot drift. Browser scenario Q in `scripts/e2e-auth-landing.mjs`; live check inside `scripts/e2e-profile.mjs`.
- **Route boundary:** M15 determines how screens are reached; it does not own screen content, Supabase permissions, or feature behavior.
