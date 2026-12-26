// Browser e2e against the app (deployed GitHub Pages site, or a local static
// server in PR checks). With a temporary, pre-confirmed test user it checks:
//   account.html sign-in and the editable profile (no catalogue counts since 2026-12-18);
//   the home page (index.html) recognising that same session (shared sign-in),
//   rendering the exercise catalogue cards from the database (the food / KBJU catalogue is
//   hidden by the foodCatalogue flag since 2026-12-18 — its absence is checked);
//   sign-out from the home page (also signs out account.html); the single
//   sign-in (home «Войти» -> account.html -> back home with catalogue AND app
//   open); no prototype login / test credentials on the page; then deletes the user.
//
// Env: DEPLOYED_URL, SUPABASE_URL, SUPABASE_ADMIN_KEY (masked, CI only).
import { checkFavoritesRoute } from './e2e-favorites-route.mjs';
import { chromium } from 'playwright';
import { randomBytes } from 'node:crypto';

const base = process.env.DEPLOYED_URL;
const url = process.env.SUPABASE_URL;
const adminKey = process.env.SUPABASE_ADMIN_KEY;
const headers = { apikey: adminKey, Authorization: `Bearer ${adminKey}`, 'Content-Type': 'application/json' };
const adminHeaders = headers;

let failed = 0;
const check = (name, ok, detail = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`); };

// Ground truth from the database via the Management API SQL endpoint (CI only;
// the access token is a masked secret): global exercises, MoveKit rows (0 before
// the import migration exists), global foods.
async function dbQuery(query) {
  const token = process.env.SUPABASE_ACCESS_TOKEN;
  const ref = process.env.PROJECT_REF;
  if (!token || !ref) return null;
  const res = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }),
  });
  if (!res.ok) { console.log(`database query failed: HTTP ${res.status}`); return null; }
  return res.json();
}
async function dbTruth() {
  const rows = await dbQuery(`select
    (select count(*) from public.exercises where owner_id is null)::int as exercises,
    (select count(*) from public.exercises e where owner_id is null and to_jsonb(e)->>'source' = 'movekit')::int as movekit,
    (select count(*) from public.foods where owner_id is null)::int as foods,
    exists (select 1 from pg_proc where proname = 'add_exercise_to_draft_workout') as draft,
    exists (select 1 from pg_proc where proname = 'create_own_exercise') as own,
    exists (select 1 from pg_proc where proname = 'list_favorite_exercises') as fav,
    exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'exercises' and column_name = 'big_group') as big`);
  return rows?.[0] ?? { exercises: null, movekit: 0, foods: null, draft: false, own: false, fav: false, big: false };
}
const truth = await dbTruth();
console.log(`database: ${truth.exercises} global exercises (${truth.movekit} from MoveKit), ${truth.foods} global foods; draft workout ${truth.draft ? 'deployed' : 'not deployed'}; own exercises ${truth.own ? 'deployed' : 'not deployed'}; favourites ${truth.fav ? 'deployed' : 'not deployed'}`);
if (process.env.EXPECT_EXERCISES) {
  check(`database has ${process.env.EXPECT_EXERCISES} global exercises`, truth.exercises === Number(process.env.EXPECT_EXERCISES), String(truth.exercises));
}

const email = `dba-e2e-test+web${process.env.GITHUB_RUN_ID || Date.now()}@example.com`;
const password = `E2e${randomBytes(18).toString('hex')}`;
const name = 'DBA E2E WEB TEST (safe to delete)';
const ownName = `E2E своё упражнение ${process.env.GITHUB_RUN_ID || Date.now()}`;

const created = await (await fetch(`${url}/auth/v1/admin/users`, {
  method: 'POST', headers,
  body: JSON.stringify({ email, password, email_confirm: true, user_metadata: { account_role: 'trainer', full_name: name } }),
})).json();
const userId = created?.id;
check('temporary web test user created', !!userId);

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  const consoleErrors = [];
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  await page.goto(`${base}/account.html`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#status[data-state="signed-out"], #status[data-state="error"]', { timeout: 30000 });
  check('deployed account.html connects to Supabase', (await page.getAttribute('#status', 'data-state')) === 'signed-out',
    await page.textContent('#status'));
  check('page reports the new project', (await page.textContent('#project'))?.includes('yhojzgomqmqvudcmnnob'));

  await page.fill('#signin-email', email);
  await page.fill('#signin-password', password);
  await page.click('#signin-btn');
  await page.waitForSelector('#status[data-state="signed-in"], #status[data-state="error"]', { timeout: 30000 });
  check('sign-in through the deployed page', (await page.getAttribute('#status', 'data-state')) === 'signed-in',
    await page.textContent('#status'));
  await page.waitForFunction((n) => document.getElementById('me-name')?.textContent === n, name, { timeout: 20000 }).catch(() => {});
  check('profile name shown (signup trigger)', (await page.textContent('#me-name')) === name);
  check('profile role shown', (await page.textContent('#me-role')) === 'тренер');
  // DBA-M01 (правка 1, 2026-12-18): the profile is editable and has no «Каталоги» block.
  check('profile: name / e-mail / password forms, no «Каталоги» block',
    (await page.locator('#name-form, #email-form, #password-form').count()) === 3
    && (await page.locator('#count-exercises, #count-foods').count()) === 0
    && !((await page.textContent('#signed-in')) || '').includes('Каталоги'));

  // --- Home page: shared session + catalogue cards ---------------------------
  const home = `${base}/`;
  const homeReady = () => page.waitForSelector('#dba-catalogue[data-state="ready"], #dba-catalogue[data-state="error"], #dba-catalogue[data-state="signed-out"]', { timeout: 30000 });
  const countCards = async () => ({
    ex: await page.locator('#dba-exercise-cards .dba-card').count(),
    food: await page.locator('#dba-food-cards .dba-card').count(),
  });
  // Since the M15 hash router the catalogue lives on its own route and the
  // section stays hidden on #/home — open it directly (same pattern as
  // e2e-muscle-groups.mjs). All "home page" checks below run in this view.
  await page.goto(`${home}#/catalogue`, { waitUntil: 'domcontentloaded' });
  await homeReady();
  check('home page recognises the account.html session', (await page.getAttribute('#dba-catalogue', 'data-state')) === 'ready'
    && (await page.getAttribute('#dba-auth', 'data-state')) === 'signed-in', await page.getAttribute('#dba-catalogue', 'data-state'));
  // Aggregate checks only. Do not read names, identifiers or the participant list.
  const flags = await page.evaluate(() => window.DBA_FEATURES);
  check('M11: booking UI loaded without waitlist',
    flags?.rolloutControls === true && flags.selfBooking === true && flags.bookingWaitlist === false);
  // The live check follows migration 20261225192500. PR checks run before it.
  if (base === 'https://app.fitoplatform.com') {
    const settings = await dbQuery('select enabled from private.workout_version_settings where singleton');
    check('M05: version capture enabled', settings?.length === 1 && settings[0].enabled === true);
  }
  const releasedFeatures = ['homeV21', 'compactSets', 'exerciseHistoryV21', 'clientCardV21', 'clubTeamV21', 'multiWeekPrograms', 'workoutVersions', 'reviewReplies', 'reviewUndo'];
  check('DBA: released features enabled', releasedFeatures.every(name => flags?.[name] === true));
  if (flags?.selfBooking) {
    const rows = await dbQuery(`select
      (select count(*) = 1 from private.platform_admins) as single_admin,
      exists(select from private.booking_settings where not enabled and not waitlist_enabled) as closed`);
    check('M11: one platform administrator and both booking switches off',
      rows?.[0]?.single_admin === true && rows[0].closed === true);
    await page.goto(home + '#/admin/rollout');
    await page.getByText('Раздел доступен администратору платформы.', { exact: true }).waitFor({ state: 'attached', timeout: 15000 });
    check('M11: ordinary trainer cannot open rollout panel', (await page.locator('[data-rollout]').count()) === 0);
    const [access] = await Promise.all([
      page.waitForResponse(r => r.url().includes('/rpc/my_booking_access') && r.request().method() === 'POST'),
      page.goto(home + '#/calendar'),
    ]);
    await page.locator('[data-booking-access]').waitFor({ state: 'attached' });
    check('M11: server denies booking and trainer controls stay hidden',
      access.ok() && (await access.json()) === false &&
      (await page.locator('[data-booking-access]:visible').count()) === 0);
    await page.goto(home + '#/catalogue');
    await homeReady();
  }
  const noPrototypeLogin = async () => {
    // Only the Supabase sign-in on account.html: no login form or password field here.
    const html = await page.content();             // full HTML incl. inline script source
    return !/Тестовые аккаунты|Вход по логину и паролю/.test(html)
      && (await page.locator('input[type="password"], #dba-signin-form').count()) === 0;
  };
  check('home: no prototype login / test credentials in the page (signed in)', await noPrototypeLogin());
  await page.click('#menu-toggle');
  check('home: the same session opens the app (trainer menu)', (await page.locator('#nav a[href="#/trainer"]', { hasText: 'Мой профиль' }).count()) === 1);
  await page.click('#menu-close');
  const authText = (await page.textContent('#dba-auth')) || '';
  check('home header shows name and email', authText.includes(name) && authText.includes(email));
  let c = await countCards();
  const PAGE = Math.min(24, truth.exercises);
  check(`home shows first page of exercise cards (${PAGE})`, c.ex === PAGE, String(c.ex));
  // DBA-M07 правка 4 (2026-12-18): the food (KBJU) catalogue is hidden by the foodCatalogue flag.
  check('no «Продукты (КБЖУ)» block on the catalogue page', c.food === 0 && (await page.locator('#dba-food-cards, #dba-food-count').count()) === 0
    && !/Продукты \(КБЖУ\)/.test((await page.textContent('#dba-catalogue')) || ''), String(c.food));
  check('catalogue title and menu say «Каталог упражнений»', (await page.textContent('#dba-catalogue-title')) === 'Каталог упражнений'
    && (await page.locator('#nav a[href="#/catalogue"]').textContent()) === 'Каталог упражнений');
  check(`exercise counter shows ${truth.exercises}`, (await page.textContent('#dba-exercise-count')) === String(truth.exercises), await page.textContent('#dba-exercise-count'));
  if (truth.exercises > 24) {
    await page.click('#dba-exercise-more');
    await page.waitForFunction((n) => document.querySelectorAll('#dba-exercise-cards .dba-card').length > n, 24, { timeout: 15000 });
    c = await countCards();
    check('"Показать ещё" loads the next page', c.ex === Math.min(48, truth.exercises), String(c.ex));
    check('page reports shown / total', ((await page.textContent('#dba-exercise-shown')) || '').includes(`из ${truth.exercises}`), await page.textContent('#dba-exercise-shown'));
  }
  await page.fill('#dba-exercise-search', 'присед');
  await page.waitForFunction(() => /Найдено/.test(document.getElementById('dba-exercise-shown')?.textContent || ''), null, { timeout: 15000 });
  const names = await page.locator('#dba-exercise-cards .dba-card b').allTextContents();
  check('search by Russian name filters the cards', names.length > 0 && names.every((n) => /присед/i.test(n)), `${names.length} cards: ${names.slice(0, 3).join('; ')}`);
  if (truth.movekit > 0) {
    await page.fill('#dba-exercise-search', 'Pendlay');
    await page.waitForFunction(() => /Тяга Пендлея/.test(document.getElementById('dba-exercise-cards')?.textContent || ''), null, { timeout: 15000 });
    check('search by English name finds the MoveKit exercise', true, 'Pendlay -> Тяга Пендлея');
    check('MoveKit attribution shown', /MoveKit/.test((await page.textContent('.dba-credit')) || '') && /CC BY 4\.0/.test((await page.textContent('.dba-credit')) || ''));
  }
  await page.fill('#dba-exercise-search', '');
  await page.waitForFunction(() => /Показано/.test(document.getElementById('dba-exercise-shown')?.textContent || '') && !/Найдено/.test(document.getElementById('dba-exercise-shown')?.textContent || ''), null, { timeout: 15000 });
  // --- «Избранные упражнения»: ★ on exercise cards (former «Черновик упражнений») ---
  check('no «+» (draft) buttons on cards any more', (await page.locator('#dba-exercise-cards .dba-add').count()) === 0);
  check('no «Черновик упражнений» on the page', !/Черновик упражнений/.test((await page.textContent('body')) || ''));
  const favBadge = async () => ((await page.textContent('#dba-fav-badge')) || '').trim();
  const favNames = async () => page.locator('#dba-fav-list .dba-draft-name').allTextContents();
  if (truth.fav) {
    const stars = page.locator('#dba-exercise-cards .dba-fav');
    check(`every exercise card has a ★ (${PAGE})`, (await stars.count()) === PAGE, String(await stars.count()));
    check('tool button «Избранные упражнения» with count 0', /Избранные упражнения/.test((await page.textContent('#dba-fav-toggle')) || '') && (await favBadge()) === '0');
    const btn = stars.nth(1);
    const exId = await btn.getAttribute('data-fav-exercise');
    const exName = await btn.getAttribute('data-name');
    check('★ has Russian aria-label and title', (await btn.getAttribute('aria-label')) === `Добавить в избранное: ${exName}`
      && (await btn.getAttribute('title')) === 'Добавить в избранное');
    await btn.click();
    const sel = `#dba-exercise-cards .dba-fav[data-fav-exercise="${exId}"]`;
    await page.waitForSelector(`${sel}[aria-pressed="true"]`, { timeout: 15000 });
    check('clicking ★ marks the card as favourite', (await page.getAttribute(sel, 'aria-label')) === `Убрать из избранного: ${exName}`);
    check('toast confirms the add', ((await page.textContent('#toast')) || '').includes(`Добавлено в избранные упражнения: ${exName}`), await page.textContent('#toast'));
    check('«Избранные упражнения» count shows 1', (await favBadge()) === '1');
    await page.click('#dba-fav-toggle');
    await page.waitForSelector('#dba-fav-list', { timeout: 15000 });
    check('exercise appears in «Избранные упражнения»', JSON.stringify(await favNames()) === JSON.stringify([exName]), (await favNames()).join(' | '));
    const favDb = await dbQuery(`select exercise_id from public.favorite_exercises where owner_id = '${userId}'`);
    check('database: one favourite row', favDb?.length === 1 && favDb[0].exercise_id === exId, JSON.stringify(favDb));
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#dba-catalogue[data-state="ready"]', { timeout: 30000 });
    check('favourite star survives reload', (await page.getAttribute(sel, 'aria-pressed')) === 'true');
    await page.click(sel);
    await page.waitForSelector(`${sel}[aria-pressed="false"]`, { timeout: 15000 });
    check('★ again removes it (count 0)', (await favBadge()) === '0');
  } else {
    check('no ★ / favourites button before the favourites migration is deployed',
      (await page.locator('#dba-exercise-cards .dba-fav').count()) === 0 && (await page.locator('#dba-fav-toggle').count()) === 0);
  }

  if (truth.own) {
    // --- «Создать своё упражнение» ------------------------------------------
    await page.click('#dba-own-toggle');
    await page.waitForSelector('#dba-own-form', { timeout: 5000 });
    await page.fill('#dba-own-name', ' ');
    await page.click('#dba-own-save');
    check('own exercise: empty name refused', /Введите название/.test((await page.textContent('#dba-own-msg')) || ''));
    await page.fill('#dba-own-name', ownName);
    await page.fill('#dba-own-sets', '99');
    await page.click('#dba-own-save');
    check('own exercise: sets 99 refused', /Подходы/.test((await page.textContent('#dba-own-msg')) || ''));
    await page.fill('#dba-own-sets', '4');
    await page.fill('#dba-own-reps', '12');
    await page.fill('#dba-own-notes', 'E2E заметка: медленно вниз');
    await page.click('#dba-own-save');
    const ownCard = '#dba-exercise-cards .dba-card[data-own="true"]';
    await page.waitForSelector(ownCard, { timeout: 15000 });
    check('own exercise saved: toast + card marked «Моё упражнение» with 4 × 12',
      ((await page.textContent('#toast')) || '').includes('сохранено в ваш каталог') && /Моё упражнение/.test(await page.textContent(ownCard)) && /4 × 12/.test(await page.textContent(ownCard)));
    const ownDb = await dbQuery(`select id, name, default_sets, default_reps, default_notes from public.exercises where owner_id = '${userId}'`);
    check('database: own exercise with sets/reps/notes, owned by the trainer', ownDb?.length === 1 && ownDb[0].name === ownName
      && ownDb[0].default_sets === 4 && ownDb[0].default_reps === 12 && ownDb[0].default_notes === 'E2E заметка: медленно вниз', JSON.stringify(ownDb));
    await page.click('#dba-own-toggle');
    await page.fill('#dba-own-name', ownName.toUpperCase());
    await page.click('#dba-own-save');
    await page.waitForFunction(() => /уже есть/.test(document.getElementById('dba-own-msg')?.textContent || ''), null, { timeout: 10000 });
    const ownDb2 = await dbQuery(`select count(*)::int as n from public.exercises where owner_id = '${userId}'`);
    check('own exercise: exact duplicate refused', ownDb2?.[0]?.n === 1);
    await page.click('[data-own-cancel]');
    await page.fill('#dba-exercise-search', 'своё упражнение');
    await page.waitForFunction(() => /Найдено/.test(document.getElementById('dba-exercise-shown')?.textContent || ''), null, { timeout: 15000 });
    const found = await page.locator('#dba-exercise-cards .dba-card b').allTextContents();
    check('catalogue search finds the own exercise', found.includes(ownName), found.join(' | '));
    const anon = await fetch(`${url}/rest/v1/exercises?select=id&owner_id=not.is.null`, { headers: { apikey: process.env.SUPABASE_ANON_KEY || process.env.SUPABASE_PUBLISHABLE_KEY || '' } }).catch(() => null);
    if (anon && (process.env.SUPABASE_ANON_KEY || process.env.SUPABASE_PUBLISHABLE_KEY)) check('anonymous REST cannot read own exercises', !anon.ok || (await anon.json()).length === 0);

    if (truth.fav) {
      // --- «Избранные упражнения»: sort by use, quick search, filter, build ---
      await page.locator(`${ownCard} .dba-fav`).click();
      await page.waitForFunction(() => document.getElementById('dba-fav-badge')?.textContent?.trim() === '1', null, { timeout: 15000 });
      await page.fill('#dba-exercise-search', '');
      await page.waitForFunction(() => /Показано/.test(document.getElementById('dba-exercise-shown')?.textContent || '')
        && !/Найдено/.test(document.getElementById('dba-exercise-shown')?.textContent || ''), null, { timeout: 15000 });
      const pickedIds = [];
      const pickedNames = [];
      for (const [k, n] of [2, 5].entries()) {
        // Read the id from the SAME element that is clicked: the card list may repaint in between.
        const b = await page.locator('#dba-exercise-cards .dba-fav').nth(n).elementHandle();
        if (!b) throw new Error(`no ★ button #${n}`);
        pickedIds.push(await b.getAttribute('data-fav-exercise'));
        pickedNames.push(await b.getAttribute('data-name'));
        await b.click();
        await page.waitForFunction((n) => document.getElementById('dba-fav-badge')?.textContent?.trim() === String(n), k + 2, { timeout: 15000 });
      }
      check('«Избранные упражнения» count shows 3', (await favBadge()) === '3');
      await checkFavoritesRoute(page, home, ownName);
      check('favourites: direct link, reload, ungrouped filter and return to catalogue', true);
      if (!(await page.isVisible('#dba-fav-list'))) await page.click('#dba-fav-toggle');
      await page.waitForSelector('#dba-fav-list', { timeout: 15000 });
      const ownItem = await page.locator('#dba-fav-list li', { hasText: ownName }).innerText();
      check('favourites show the own exercise with 4 × 12, not used yet', /4 × 12/.test(ownItem) && /Ещё не использовалось/.test(ownItem), ownItem.replace(/\s+/g, ' '));
      await page.fill('#dba-fav-search', 'своё упр');
      check('quick search in favourites', JSON.stringify(await favNames()) === JSON.stringify([ownName]), (await favNames()).join(' | '));
      await page.fill('#dba-fav-search', '');
      // DBA-M05: the select always lists the 8 big groups as «Name · N» (value = code; правка 4),
      // plus «Без группы · N» while some favourites have no group.
      const groupOpts = (await page.$$eval('#dba-fav-muscle option', (o) => o.map((x) => [x.value, x.textContent || '']))).slice(1);
      check('muscle-group select lists the 8 big groups', groupOpts.filter(([v]) => v && v !== '_none').map(([v]) => v).join(',')
        === 'legs,glutes,chest,back,arms,shoulders,core,cardio', groupOpts.map((g) => g[1]).join(' | '));
      const withItems = groupOpts.find(([v, t]) => v !== '_none' && Number(t.split(' · ')[1]) > 0);
      if (withItems) {
        await page.selectOption('#dba-fav-muscle', withItems[0]);
        // The list repaints after the change event: wait for it instead of reading the old list.
        await page.waitForFunction((n) => document.querySelectorAll('#dba-fav-list .dba-draft-name').length === n,
          Number(withItems[1].split(' · ')[1]), { timeout: 10000 }).catch(() => {});
        const byGroup = await favNames();
        check('muscle-group filter narrows the list', byGroup.length >= 1 && byGroup.length < 3 && !byGroup.includes(ownName), `${withItems[1]}: ${byGroup.join(' | ')}`);
      }
      if (groupOpts.some(([v]) => v === '_none')) {
        await page.selectOption('#dba-fav-muscle', '_none');
        // Like the named group above, wait for the filtered list before reading it.
        await page.waitForFunction((name) =>
          document.querySelector('#dba-fav-muscle')?.value === '_none' &&
          [...document.querySelectorAll('#dba-fav-list .dba-draft-name')].some(el => el.textContent === name),
          ownName, { timeout: 10000 });
        check('«Без группы» holds the own exercise created without a group', (await favNames()).includes(ownName), (await favNames()).join(' | '));
      }
      await page.selectOption('#dba-fav-muscle', '');
      check('«Собрать тренировку» disabled until exercises are ticked', await page.locator('#dba-build-btn').isDisabled());
      await page.check(`[data-fav-pick="${ownDb?.[0]?.id}"]`);
      await page.check(`[data-fav-pick="${pickedIds[1]}"]`);
      await page.click('#dba-build-btn');
      check('«Собрать тренировку» opens the title form with a default', /^Тренировка \d\d\.\d\d\.\d{4}$/.test(await page.inputValue('#dba-build-title')));
      await page.fill('#dba-build-title', 'E2E собранная тренировка');
      await page.click('#dba-build-save');
      await page.waitForFunction(() => /собрана/.test(document.getElementById('toast')?.textContent || ''), null, { timeout: 15000 });
      check('build: toast', /Тренировка «E2E собранная тренировка» собрана: 2 упражнения/.test((await page.textContent('#toast')) || ''), await page.textContent('#toast'));
      check('build: favourites kept (3), ticks cleared', (await favBadge()) === '3' && (await page.locator('[data-fav-pick]:checked').count()) === 0);
      const usesList = (await page.locator('#dba-fav-list .dba-fav-uses').allTextContents()).map((t) => Number((t.match(/\d+/) || ['0'])[0]));
      check('build: list re-sorted by use, most used first', usesList.length === 3 && usesList.every((n, i) => i === 0 || n <= usesList[i - 1]), usesList.join(', '));
      check('build: own exercise now «Использовано 1 раз»', /Использовано 1 раз/.test(await page.locator('#dba-fav-list li', { hasText: ownName }).innerText()));
      check('build: «Мои собранные тренировки» lists it', /E2E собранная тренировка/.test((await page.textContent('#dba-saved')) || ''));
      const built = await dbQuery(`select t.title, t.is_draft, count(x.id)::int as n, array_agg(x.exercise_id::text order by x.position) as ids
        from public.workout_templates t join public.workout_template_exercises x on x.template_id = t.id where t.owner_id = '${userId}' group by t.id`);
      check('database: one saved workout with the 2 ticked exercises in tick order', built?.length === 1 && !built[0].is_draft
        && built[0].title === 'E2E собранная тренировка' && built[0].n === 2
        && JSON.stringify(built[0].ids) === JSON.stringify([ownDb?.[0]?.id, pickedIds[1]]), JSON.stringify(built));
    }
  }

  const firstEx = (await page.textContent('#dba-exercise-cards .dba-card b')) || '';
  check('exercise card has a name', firstEx.trim().length > 0, firstEx);
  check('no exercise card links MoveKit media', (await page.locator('#dba-exercise-cards [src*="previews.movekit.com"], #dba-exercise-cards [href*="previews.movekit.com"]').count()) === 0);
  await page.goto(home, { waitUntil: 'domcontentloaded' });
  check('prototype app still renders', ((await page.innerHTML('#app')) || '').length > 100);
  await page.goto(`${home}#/catalogue`, { waitUntil: 'domcontentloaded' });
  await homeReady();

  await page.click('#menu-toggle');
  await page.click('#dba-signout-btn');
  await page.waitForSelector('#dba-catalogue[data-state="signed-out"]', { timeout: 15000 });
  c = await countCards();
  check('sign-out from home: link to the single sign-in, no second form, no cards', c.ex + c.food === 0
    && (await page.getAttribute('#dba-signin-link', 'href')) === 'account.html?next=./' && (await page.locator('#dba-catalogue form, #dba-catalogue input[type="password"]').count()) === 0);
  check('home header shows sign-in link', (await page.getAttribute('#dba-auth', 'data-state')) === 'signed-out');
  check('sign-out from home also leaves the app', (await page.locator('#nav a[href="#/home"]', { hasText: 'О приложении' }).count()) === 1);
  check('home: no prototype login / test credentials in the page (signed out)', await noPrototypeLogin());
  const loginTargets = [await page.getAttribute('#dba-auth-link', 'href'), await page.getAttribute('#dba-signin-link', 'href')];
  for (const sel of ['#nav button.pri', '.hero button.pri:text-is("Войти в приложение")']) {
    await page.goto(home, { waitUntil: 'domcontentloaded' });
    if (sel.startsWith('#nav')) await page.click('#menu-toggle');
    await page.click(sel);
    await page.waitForURL(/account\.html/, { timeout: 15000 });
    { const u = new URL(page.url()); loginTargets.push(u.pathname.split('/').pop() + u.search); }
    await page.goto(`${home}#/catalogue`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#dba-catalogue[data-state="signed-out"]', { timeout: 30000 });
  }
  check('header, hero and catalogue «Войти» all lead to the single Supabase sign-in', loginTargets.every((t) => t === 'account.html?next=./'), loginTargets.join(' | '));
  await page.goto(`${base}/account.html`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#status[data-state="signed-out"], #status[data-state="signed-in"], #status[data-state="error"]', { timeout: 30000 });
  check('sign-out from home also signs out account.html', (await page.getAttribute('#status', 'data-state')) === 'signed-out');

  // The single sign-in: home «Войти» -> account.html -> back to the home page.
  const signInFromHome = async () => {
    await page.goto(`${home}#/catalogue`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#dba-catalogue[data-state="signed-out"]', { timeout: 30000 });
    await page.click('#menu-toggle');
    await page.click('#nav button.pri');
    await page.waitForSelector('#status[data-state="signed-out"]', { timeout: 30000 });
    await page.fill('#signin-email', email);
    await page.fill('#signin-password', password);
    await page.click('#signin-btn');
    await page.waitForURL((u) => !u.pathname.endsWith('account.html'), { timeout: 30000 });
    await page.goto(`${home}#/catalogue`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#dba-catalogue[data-state="ready"], #dba-catalogue[data-state="error"]', { timeout: 30000 });
  };
  await signInFromHome();
  c = await countCards();
  check(`single sign-in returns home with exercise cards ${PAGE}, no food cards (no second login)`, c.ex === PAGE && c.food === 0, `${c.ex} / ${c.food}`);
  await page.click('#menu-toggle');
  check('single sign-in also opens the app (trainer menu)', (await page.locator('#nav a[href="#/trainer"]', { hasText: 'Мой профиль' }).count()) === 1);
  await page.click('#menu-close');
  await page.goto(`${base}/account.html`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#status[data-state="signed-in"], #status[data-state="signed-out"], #status[data-state="error"]', { timeout: 30000 });
  check('home sign-in also signs in account.html', (await page.getAttribute('#status', 'data-state')) === 'signed-in');

  await page.click('#signout-btn');
  await page.waitForSelector('#status[data-state="signed-out"]', { timeout: 15000 });
  check('sign-out from account.html', true);
  // --- Trainer area (opened by the Supabase trainer account): sticky menu ---
  await signInFromHome();
  const SECTIONS = [['Мой профиль', 'Мой профиль'], ['Мои подопечные', 'Мои подопечные'], ['Мои тренировки', 'Мои тренировки'], ['Мои пакеты', 'Мои пакеты']];
  await page.click('#menu-toggle');
  await page.waitForSelector('#nav a[href="#/trainer"]', { timeout: 15000 });
  await page.click('#menu-close');
  await page.goto(`${home}#/trainer`, { waitUntil: 'domcontentloaded' });
  if (flags?.trainerToday) {
    const today = page.locator('#app [data-trainer-today]');
    if (flags.siteDesignV154) {
      check('M15: Fito trainer tabs and daily actions', await page.locator('html.ux154[data-screen="trainer"] #v2-shell a[href="#/review"]').count() === 1 &&
        await page.locator('#v2-shell a[aria-current="page"][href="#/trainer"]').count() === 1);
    }
    const queue = today.locator('a[href="#/review"]');
    await queue.waitFor({ state: 'visible', timeout: 15000 });
    check('M15: today shows a loaded review queue and refresh action',
      (await today.locator('h2').innerText()) === 'Сегодня' &&
      (await today.getByRole('button', {name:'Обновить'}).isVisible()) &&
      /Всё разобрано|Ждут разбора/.test(await today.innerText()));
    await queue.click();
    await page.waitForSelector('[data-review-empty], [data-review-item]', {timeout:15000});
    check('M20: today opens the review screen', new URL(page.url()).hash === '#/review');
    await page.goto(`${home}#/trainer`, {waitUntil:'domcontentloaded'});
    await today.waitFor({state:'visible'});
  } else if (flags?.homeV21) {
    const hero = page.locator('#app .home-v21');
    await hero.waitFor({ state: 'visible', timeout: 15000 });
    check('M15: trainer sees today and the review queue',
      (await hero.textContent()).includes('Дела на сегодня') && (await hero.locator('a[href="#/review"]').count()) === 1);
  }
  const appButtons = (await page.locator('#app button').allTextContents()).map((t) => t.trim());
  check('duplicate trainer tiles removed from the page', !appButtons.some((t) => SECTIONS.some(([n]) => t.endsWith(n))), appButtons.filter((t) => /Мо[йи]/.test(t)).join(' | '));
  for (const [label, heading] of SECTIONS) {
    await page.click('#menu-toggle');
    const link = page.locator('#nav a', { hasText: label });
    const ok = (await link.count()) === 1;
    if (ok) await link.click();
    const heads = ok ? await page.locator('#app h1, #app h2').allTextContents() : [];
    let on = false;
    if (ok) {
      await page.click('#menu-toggle');
      on = (await page.locator('#nav a', { hasText: label }).getAttribute('aria-current')) === 'page';
      await page.click('#menu-close');
    }
    check(`menu «${label}» opens its section`, ok && on && heads.some((t) => t.includes(heading)), heads.slice(0, 2).join(' | '));
  }
  {
  // --- Exercise-name autocomplete in the workout constructor -------------
  await page.click('#menu-toggle');
  await page.locator('#nav a[href="#/workouts"]').click();
  await page.locator('.createPlaque').click();
  const acInput = (i) => page.locator('[data-exercise-autocomplete]').nth(i);
  const acType = async (i, text) => { await acInput(i).click(); await acInput(i).fill(''); await page.keyboard.type(text, { delay: 40 }); };
  const acState = () => page.waitForSelector('.dba-ac[data-state="results"], .dba-ac[data-state="empty"], .dba-ac[data-state="error"], .dba-ac[data-state="signin"]', { timeout: 20000 }).then((h) => h.getAttribute('data-state'));
  await acType(0, 'присед');
  await acState();
  await page.keyboard.press('Escape');
  check('autocomplete: Esc closes the dropdown', (await page.locator('.dba-ac').count()) === 0);
  await page.waitForSelector('[data-fav-picker][data-state="ready"], [data-fav-picker][data-state="unavailable"], [data-fav-picker][data-state="error"]', { timeout: 20000 });
  const favState = await page.getAttribute('[data-fav-picker]', 'data-state');
  check('constructor shows «Избранные упражнения» first', favState === (truth.fav ? 'ready' : 'unavailable'), favState);
  if (truth.fav && truth.own) {
    // The constructor picker renders NO rows until a muscle group is chosen
    // (or a search is typed): with nothing chosen it only shows the «Выберите
    // группу мышц» hint, so waiting for rows in the unfiltered picker can
    // never succeed. Walk every group the select credits with favourites
    // (its options carry the counts, «Без группы» included) and collect the
    // rows exactly as rendered; within a group the rows come out of the one
    // global ranking, so their use counts must not grow down the list.
    const favGroups = (await page.$$eval('#dba-favpick-muscle option', (o) => o.map((x) => [x.value, x.textContent || ''])))
      .map(([v, t]) => [v, Number((t.split(' · ')[1] || '0'))]).filter(([v, n]) => v && n > 0);
    const favSeen = new Map();
    let favSorted = favGroups.length > 0;
    for (const [group, count] of favGroups) {
      await page.selectOption('#dba-favpick-muscle', group);
      await page.waitForFunction((n) => {
        const box = document.getElementById('dba-favpick-results');
        return !!box && (box.querySelectorAll('.dba-favpick-item').length === n || !!box.querySelector('[data-fav-state="group-empty"]'));
      }, count, { timeout: 15000 });
      const rows = await page.$$eval('#dba-favpick-results .dba-favpick-item', (b) => b.map((x) => ({
        name: (x.querySelector('.dba-ac-name')?.childNodes[0]?.textContent || '').trim(),
        uses: Number(((x.querySelector('.dba-ac-meta')?.textContent || '').match(/\d+/) || ['0'])[0]),
      })));
      if (rows.length !== count || !rows.every((r, i) => i === 0 || r.uses <= rows[i - 1].uses)) favSorted = false;
      for (const r of rows) favSeen.set(r.name, r.uses);
    }
    const favOrder = [...favSeen.entries()];
    check('constructor favourites sorted by use (most used first, 3 items)', favOrder.length === 3 && favSorted,
      favOrder.map(([n, u]) => `${n} (${u})`).join(' | '));
  }

  const dbCount = async (term) => (await dbQuery(`select count(*)::int as n from public.exercises where owner_id is null and (name ilike '%${term}%' or name_en ilike '%${term}%')`))?.[0]?.n;
  await acType(0, 'присед');
  const st1 = await acState();
  const opts = page.locator('.dba-ac-opt');
  const nOpts = await opts.count();
  const badges = await page.locator('.dba-ac-opt .dba-ac-badge').allTextContents();
  const acNames = await page.locator('.dba-ac-opt .dba-ac-name').allTextContents();
  const total = await dbCount('присед');
  const more = (await page.locator('.dba-ac-more').textContent().catch(() => '')) || '';
  check('autocomplete «присед»: matches with «+»', st1 === 'results' && nOpts > 0 && nOpts <= 8 && badges.every((b) => b.trim() === '+'), `${nOpts} options: ${acNames.slice(0, 3).join(' | ')}`);
  if (total != null) check('autocomplete «присед»: "more" hint matches the database', total > nOpts ? more.includes(`Ещё ${total - nOpts}`) : more === '', `db ${total}, hint "${more}"`);
  check('autocomplete: combobox ARIA', (await acInput(0).getAttribute('aria-expanded')) === 'true' && !!(await acInput(0).getAttribute('aria-activedescendant')));
  const picked = acNames[1] ?? acNames[0];
  await opts.nth(acNames[1] ? 1 : 0).click();
  await page.waitForFunction(() => !document.querySelector('.dba-ac'), null, { timeout: 5000 });
  check('click on a match inserts it into exercise 1', (await acInput(0).inputValue()) === picked, picked);
  check('pick feedback toast', ((await page.textContent('#toast')) || '').includes('Добавлено в тренировку'));

  await page.locator('.addEx').click();
  await acType(1, 'тяга');
  check('autocomplete «тяга»: matches', (await acState()) === 'results');
  await page.keyboard.press('ArrowDown');
  const kbdName = await page.locator('.dba-ac-opt[aria-selected="true"] .dba-ac-name').textContent();
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => !document.querySelector('.dba-ac'), null, { timeout: 5000 });
  check('ArrowDown + Enter inserts into exercise 2', (await acInput(1).inputValue()) === kbdName, kbdName);

  await page.locator('.addEx').click();
  await acType(2, picked.slice(0, Math.min(picked.length, 14)));
  await acState();
  const dupRow = page.locator('.dba-ac-opt.is-added');
  check('already-added exercise is marked in the dropdown', (await dupRow.count()) >= 1);
  if (await dupRow.count()) await dupRow.first().click();
  await page.waitForTimeout(300);
  check('duplicate refused with feedback', /уже есть в тренировке/.test((await page.textContent('#toast')) || '') && (await acInput(2).inputValue()) !== picked);
  await page.keyboard.press('Escape');
  await acType(2, 'zzqxw');
  check('no matches: «Ничего не найдено»', (await acState()) === 'empty' && /Ничего не найдено/.test(await page.textContent('.dba-ac')));
  await page.mouse.click(2, 2);
  check('outside click closes the dropdown', (await page.locator('.dba-ac').count()) === 0);
  if (truth.own) {
    await acType(2, 'E2E своё упр');
    await acState();
    const ownRow = page.locator('.dba-ac-opt', { hasText: ownName });
    check('autocomplete finds the own exercise, marked «моё»', (await ownRow.count()) === 1 && /моё/.test(await ownRow.innerText()) && /4 × 12/.test(await ownRow.innerText()));
    await ownRow.click();
    await page.waitForFunction(() => !document.querySelector('.dba-ac'), null, { timeout: 5000 });
    const blk = page.locator('.exBlock').nth(2).locator('input');
    const vals = [await blk.nth(0).inputValue(), await blk.nth(1).inputValue(), await blk.nth(2).inputValue(), await blk.nth(4).inputValue()];
    check('picking it fills sets/reps/notes in the workout block', vals[0] === ownName && vals[1] === '4' && vals[2] === '12' && vals[3] === 'E2E заметка: медленно вниз', vals.join(' | '));
  } else {
    await acInput(2).fill('');
    await page.locator('.exBlock').nth(2).locator('button', { hasText: 'Убрать' }).click().catch(() => {});
  }
  await page.fill('input[oninput^="updDraftTitle"]', 'E2E autocomplete (temporary)');
  await page.locator('#app button.pri', { hasText: 'Сохранить тренировку' }).click();
  // v1.25.0 (packageTemplates): the workout is saved in the database first, then the list is drawn.
  await page.waitForFunction(() => [...document.querySelectorAll('#app .workoutItem')].some((b) => b.textContent.includes('E2E autocomplete (temporary)')), null, { timeout: 20000 }).catch(() => {});
  const listText = (await page.textContent('#app')) || '';
  check('saved workout lists the picked exercises', listText.includes('E2E autocomplete (temporary)') && listText.includes(picked) && listText.includes(kbdName) && (!truth.own || listText.includes(ownName)),
    `${await page.evaluate(() => location.hash)} ${((await page.textContent('#toast')) || '').slice(0, 160)}`);
  }

  // «Выйти» in the app menu signs out of the single Supabase session too.
  await page.click('#menu-toggle');
  await page.click('#nav button:has-text("Выйти")');
  await page.waitForSelector('#nav button.pri', { timeout: 15000 });
  await page.goto(`${home}#/catalogue`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#dba-catalogue[data-state="signed-out"]', { timeout: 15000 });
  check('app «Выйти» signs out of Supabase (catalogue locked again)', (await page.getAttribute('#dba-auth', 'data-state')) === 'signed-out');

  // Before the catalogue/draft migrations are deployed, the search retry and the
  // draft lookup log a 400 in the browser; after them, no errors at all.
  // Before the favourites migration, its RPC lookup logs a 404 the same way.
  // Before migration 20261219120000 (правка 4) the exercises.big_group probe logs a 400.
  const errors = (truth.movekit > 0 && truth.draft && truth.big ? consoleErrors : consoleErrors.filter((e) => !/status of 400/.test(e)))
    .filter((e) => truth.fav || !/status of 404/.test(e));
  check('no console errors', errors.length === 0, errors.slice(0, 3).join(' | '));
} catch (err) {
  check('unexpected error', false, err instanceof Error ? err.message : JSON.stringify(err));
} finally {
  await browser.close();
  if (userId) {
    const del = await fetch(`${url}/auth/v1/admin/users/${userId}`, { method: 'DELETE', headers });
    check('temporary web test user deleted', del.ok);
  }
}
console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll deployed-app checks passed');
process.exit(failed ? 1 : 0);
