// Browser e2e against the app (deployed GitHub Pages site, or a local static
// server in PR checks). With a temporary, pre-confirmed test user it checks:
//   account.html sign-in, profile and catalogue counts;
//   the home page (index.html) recognising that same session (shared sign-in),
//   rendering the exercise/food catalogue cards from the database;
//   sign-out from the home page (also signs out account.html), sign-in from the
//   home page form (also signs in account.html); then deletes the user.
//
// Env: DEPLOYED_URL, SUPABASE_URL, SUPABASE_ADMIN_KEY (masked, CI only).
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
    exists (select 1 from pg_proc where proname = 'create_own_exercise') as own`);
  return rows?.[0] ?? { exercises: null, movekit: 0, foods: null, draft: false, own: false };
}
const truth = await dbTruth();
console.log(`database: ${truth.exercises} global exercises (${truth.movekit} from MoveKit), ${truth.foods} global foods; draft workout ${truth.draft ? 'deployed' : 'not deployed'}; own exercises ${truth.own ? 'deployed' : 'not deployed'}`);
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
  await page.waitForFunction(() => document.getElementById('count-foods')?.textContent !== '…', null, { timeout: 20000 });
  check('profile name shown (signup trigger)', (await page.textContent('#me-name')) === name);
  check('profile role shown', (await page.textContent('#me-role')) === 'тренер');
  check(`exercise catalogue count = ${truth.exercises}`, (await page.textContent('#count-exercises')) === String(truth.exercises), await page.textContent('#count-exercises'));
  check('food catalogue count = 14', (await page.textContent('#count-foods')) === '14', await page.textContent('#count-foods'));

  // --- Home page: shared session + catalogue cards ---------------------------
  const home = `${base}/`;
  const homeReady = () => page.waitForSelector('#dba-catalogue[data-state="ready"], #dba-catalogue[data-state="error"], #dba-catalogue[data-state="signed-out"]', { timeout: 30000 });
  const countCards = async () => ({
    ex: await page.locator('#dba-exercise-cards .dba-card').count(),
    food: await page.locator('#dba-food-cards .dba-card').count(),
  });
  await page.goto(home, { waitUntil: 'domcontentloaded' });
  await homeReady();
  check('home page recognises the account.html session', (await page.getAttribute('#dba-catalogue', 'data-state')) === 'ready'
    && (await page.getAttribute('#dba-auth', 'data-state')) === 'signed-in', await page.getAttribute('#dba-catalogue', 'data-state'));
  const authText = (await page.textContent('#dba-auth')) || '';
  check('home header shows name and email', authText.includes(name) && authText.includes(email));
  let c = await countCards();
  const PAGE = Math.min(24, truth.exercises);
  check(`home shows first page of exercise cards (${PAGE})`, c.ex === PAGE, String(c.ex));
  check('home shows 14 food cards', c.food === 14, String(c.food));
  check(`card counters show ${truth.exercises} / 14`, (await page.textContent('#dba-exercise-count')) === String(truth.exercises) && (await page.textContent('#dba-food-count')) === '14',
    `${await page.textContent('#dba-exercise-count')} / ${await page.textContent('#dba-food-count')}`);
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
  // --- «+» on exercise cards: add to the trainer's draft workout -------------
  check('food cards have no «+» button', (await page.locator('#dba-food-cards .dba-add').count()) === 0);
  if (truth.draft) {
    const plusBtns = page.locator('#dba-exercise-cards .dba-add');
    check(`every exercise card has a «+» button (${PAGE})`, (await plusBtns.count()) === PAGE, String(await plusBtns.count()));
    const btn = plusBtns.nth(1);
    const exId = await btn.getAttribute('data-add-exercise');
    const exName = await btn.getAttribute('data-name');
    check('«+» has Russian aria-label and title', (await btn.getAttribute('aria-label')) === `Добавить в тренировку: ${exName}`
      && (await btn.getAttribute('title')) === 'Добавить в тренировку');
    await btn.click();
    const sel = `#dba-exercise-cards .dba-add[data-add-exercise="${exId}"]`;
    await page.waitForSelector(`${sel}[aria-pressed="true"]`, { timeout: 15000 });
    check('clicking «+» switches the card to the added state', (await page.getAttribute(sel, 'aria-label')) === `Добавлено в тренировку: ${exName}`);
    await page.waitForFunction((n) => (document.getElementById('toast')?.textContent || '').includes(n), exName, { timeout: 5000 });
    check('toast confirms the add', true, await page.textContent('#toast'));
    check('«Черновик упражнений» button shows count 1', ((await page.textContent('#dba-draft-badge')) || '').trim() === '1');
    await page.click('#dba-draft-toggle');
    await page.waitForSelector('#dba-draft-list', { timeout: 15000 });
    const draftNames = await page.locator('#dba-draft-list .dba-draft-name').allTextContents();
    check('exercise appears in «Черновик упражнений»', draftNames.length === 1 && draftNames[0] === exName, draftNames.join(' | '));
    await page.click(sel);
    await page.waitForTimeout(800);
    check('second click does not add a duplicate', (await page.locator('#dba-draft-list li').count()) === 1);
    const inDb = await dbQuery(`select t.title, t.is_draft, count(x.id)::int as items, bool_and(x.exercise_id = '${exId}') as same
      from public.workout_templates t join public.workout_template_exercises x on x.template_id = t.id
      where t.owner_id = '${userId}' group by t.id`);
    check('database: one draft workout with that exercise once', inDb?.length === 1 && inDb[0].is_draft && inDb[0].items === 1 && inDb[0].same,
      JSON.stringify(inDb));
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#dba-catalogue[data-state="ready"]', { timeout: 30000 });
    check('added state survives reload', (await page.getAttribute(sel, 'aria-pressed')) === 'true');
    await page.click('#dba-draft-toggle');
    await page.waitForSelector('#dba-draft-list', { timeout: 15000 });
    check('draft survives reload', ((await page.locator('#dba-draft-list .dba-draft-name').allTextContents())[0]) === exName);
    await page.fill('#dba-exercise-search', exName);
    await page.waitForFunction(() => /Найдено/.test(document.getElementById('dba-exercise-shown')?.textContent || ''), null, { timeout: 15000 });
    check('added state kept in search results', (await page.getAttribute(sel, 'aria-pressed')) === 'true');
    await page.fill('#dba-exercise-search', '');
    await page.waitForFunction(() => !/Найдено/.test(document.getElementById('dba-exercise-shown')?.textContent || ''), null, { timeout: 15000 });
    await page.click('#dba-draft-list .dba-draft-remove');
    await page.waitForSelector('#dba-draft-empty', { timeout: 15000 });
    check('removing from the draft resets the card to «+»', (await page.getAttribute(sel, 'aria-pressed')) === 'false');
    check('empty draft: «Собрать тренировку» disabled, count 0', (await page.locator('#dba-build-btn').isDisabled())
      && ((await page.textContent('#dba-draft-badge')) || '').trim() === '0');

    if (truth.own) {
      // --- «Создать своё упражнение» ------------------------------------------
      const badge = async () => ((await page.textContent('#dba-draft-badge')) || '').trim();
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

      // --- «Черновик упражнений» → «Собрать тренировку» -----------------------
      await page.locator(`${ownCard} .dba-add`).click();
      await page.waitForFunction(() => document.getElementById('dba-draft-badge')?.textContent?.trim() === '1', null, { timeout: 15000 });
      await page.fill('#dba-exercise-search', '');
      await page.waitForFunction(() => !/Найдено/.test(document.getElementById('dba-exercise-shown')?.textContent || ''), null, { timeout: 15000 });
      const pick = [page.locator('#dba-exercise-cards .dba-add').nth(2), page.locator('#dba-exercise-cards .dba-add').nth(5)];
      const pickedIds = [];
      for (const [k, b] of pick.entries()) {
        pickedIds.push(await b.getAttribute('data-add-exercise'));
        await b.click();
        await page.waitForFunction((n) => document.getElementById('dba-draft-badge')?.textContent?.trim() === String(n), k + 2, { timeout: 15000 });
      }
      check('«Черновик упражнений» count shows 3', (await badge()) === '3');
      if (!(await page.isVisible('#dba-draft-list'))) await page.click('#dba-draft-toggle');
      await page.waitForSelector('#dba-draft-list', { timeout: 15000 });
      const ownItem = await page.locator('#dba-draft-list li', { hasText: ownName }).innerText();
      check('draft shows the own exercise with 4 × 12 and its note', /4 × 12/.test(ownItem) && /медленно вниз/.test(ownItem), ownItem.replace(/\s+/g, ' '));
      const draftRow = await dbQuery(`select x.target_sets, x.target_reps, x.notes from public.workout_template_exercises x
        join public.workout_templates t on t.id = x.template_id where t.owner_id = '${userId}' and t.is_draft and x.exercise_id = '${ownDb?.[0]?.id}'`);
      check('database: draft row uses the own exercise sets/reps/notes', draftRow?.[0]?.target_sets === 4 && draftRow?.[0]?.target_reps === 12
        && draftRow?.[0]?.notes === 'E2E заметка: медленно вниз', JSON.stringify(draftRow));
      await page.click('#dba-build-btn');
      check('«Собрать тренировку» opens the title form with a default', /^Тренировка \d\d\.\d\d\.\d{4}$/.test(await page.inputValue('#dba-build-title')));
      await page.fill('#dba-build-title', 'E2E собранная тренировка');
      await page.click('#dba-build-save');
      await page.waitForSelector('#dba-saved', { timeout: 15000 });
      check('build: toast says workout built and draft cleared', /собрана: 3 упражнения\. Черновик очищен/.test((await page.textContent('#toast')) || ''), await page.textContent('#toast'));
      check('build: draft is empty, count 0, cards back to «+»', (await page.isVisible('#dba-draft-empty')) && (await badge()) === '0'
        && (await page.locator('#dba-exercise-cards .dba-add[aria-pressed="true"]').count()) === 0);
      check('build: «Мои собранные тренировки» lists it', /E2E собранная тренировка/.test(await page.textContent('#dba-saved')) && (await page.textContent('#dba-saved')).includes(ownName));
      const built = await dbQuery(`select t.title, t.is_draft, count(x.id)::int as n, array_agg(x.exercise_id::text order by x.position) as ids
        from public.workout_templates t join public.workout_template_exercises x on x.template_id = t.id where t.owner_id = '${userId}' group by t.id`);
      check('database: one saved (non-draft) workout with those 3 exercises, no draft left', built?.length === 1 && !built[0].is_draft
        && built[0].title === 'E2E собранная тренировка' && built[0].n === 3
        && JSON.stringify(built[0].ids) === JSON.stringify([ownDb?.[0]?.id, ...pickedIds]), JSON.stringify(built));
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#dba-catalogue[data-state="ready"]', { timeout: 30000 });
      check('after reload the draft stays empty', (await badge()) === '0');
    }
  } else {
    check('no «+» buttons before the draft-workout migration is deployed', (await page.locator('#dba-exercise-cards .dba-add').count()) === 0);
  }

  const firstFood = (await page.textContent('#dba-food-cards .dba-card')) || '';
  check('food card has KBJU per 100 g', /ккал/.test(firstFood) && /Б /.test(firstFood) && /на 100 г/.test(firstFood), firstFood.slice(0, 80));
  const firstEx = (await page.textContent('#dba-exercise-cards .dba-card b')) || '';
  check('exercise card has a name', firstEx.trim().length > 0, firstEx);
  check('no exercise card links MoveKit media', (await page.locator('#dba-exercise-cards [src*="previews.movekit.com"], #dba-exercise-cards [href*="previews.movekit.com"]').count()) === 0);
  check('prototype app still renders', ((await page.innerHTML('#app')) || '').length > 100);

  await page.click('#dba-signout-btn');
  await page.waitForSelector('#dba-catalogue[data-state="signed-out"]', { timeout: 15000 });
  c = await countCards();
  check('sign-out from home: sign-in prompt, no cards', c.ex + c.food === 0 && (await page.isVisible('#dba-signin-form')));
  check('home header shows sign-in link', (await page.getAttribute('#dba-auth', 'data-state')) === 'signed-out');
  await page.goto(`${base}/account.html`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#status[data-state="signed-out"], #status[data-state="signed-in"], #status[data-state="error"]', { timeout: 30000 });
  check('sign-out from home also signs out account.html', (await page.getAttribute('#status', 'data-state')) === 'signed-out');

  await page.goto(home, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#dba-catalogue[data-state="signed-out"]', { timeout: 30000 });
  await page.fill('#dba-signin-email', email);
  await page.fill('#dba-signin-password', password);
  await page.click('#dba-signin-btn');
  await page.waitForSelector('#dba-catalogue[data-state="ready"], #dba-catalogue[data-state="error"]', { timeout: 30000 });
  c = await countCards();
  check(`sign-in from home page form -> cards ${PAGE} / 14`, c.ex === PAGE && c.food === 14, `${c.ex} / ${c.food}`);
  await page.goto(`${base}/account.html`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#status[data-state="signed-in"], #status[data-state="signed-out"], #status[data-state="error"]', { timeout: 30000 });
  check('home sign-in also signs in account.html', (await page.getAttribute('#status', 'data-state')) === 'signed-in');

  await page.click('#signout-btn');
  await page.waitForSelector('#status[data-state="signed-out"]', { timeout: 15000 });
  check('sign-out from account.html', true);
  // --- Prototype trainer area: sticky menu only (duplicate tiles removed) --
  await page.goto(home, { waitUntil: 'domcontentloaded' });
  await page.fill('#liLogin', 'trainer');
  await page.fill('#liPass', 'trainer123');
  await page.click('#app button:text-is("Войти")');
  const SECTIONS = [['Мой профиль', 'Мой профиль'], ['Мои подопечные', 'Мои подопечные'], ['Мои тренировки', 'Мои тренировки'], ['Мои пакеты', 'Мои пакеты']];
  await page.waitForSelector('#nav button:has-text("Мой профиль")', { timeout: 15000 });
  const appButtons = (await page.locator('#app button').allTextContents()).map((t) => t.trim());
  check('duplicate trainer tiles removed from the page', !appButtons.some((t) => SECTIONS.some(([n]) => t.endsWith(n))), appButtons.filter((t) => /Мо[йи]/.test(t)).join(' | '));
  for (const [label, heading] of SECTIONS) {
    const btn = page.locator('#nav button', { hasText: label });
    const ok = (await btn.count()) === 1;
    if (ok) await btn.click();
    const h2 = ok ? await page.locator('#app h2').allTextContents() : [];
    const on = ok ? ((await btn.getAttribute('class')) || '').includes('on') : false;
    check(`sticky menu «${label}» opens its section`, ok && on && h2.some((t) => t.includes(heading)), h2.slice(0, 2).join(' | '));
  }
  {
  // --- Exercise-name autocomplete in the workout constructor -------------
  // Supabase is signed out here (account.html sign-out above): hint, no errors.
  await page.locator('#nav button', { hasText: 'Мои тренировки' }).click();
  await page.locator('.createPlaque').click();
  const acInput = (i) => page.locator('[data-exercise-autocomplete]').nth(i);
  const acType = async (i, text) => { await acInput(i).click(); await acInput(i).fill(''); await page.keyboard.type(text, { delay: 40 }); };
  const acState = () => page.waitForSelector('.dba-ac[data-state="results"], .dba-ac[data-state="empty"], .dba-ac[data-state="error"], .dba-ac[data-state="signin"]', { timeout: 20000 }).then((h) => h.getAttribute('data-state'));
  await acType(0, 'присед');
  check('autocomplete signed out: sign-in hint', (await acState()) === 'signin' && /после входа/.test(await page.textContent('.dba-ac')));
  await page.keyboard.press('Escape');
  check('autocomplete: Esc closes the dropdown', (await page.locator('.dba-ac').count()) === 0);
  await page.fill('#dba-signin-email', email);
  await page.fill('#dba-signin-password', password);
  await page.click('#dba-signin-btn');
  await page.waitForSelector('#dba-catalogue[data-state="ready"]', { timeout: 30000 });
  check('constructor kept after signing in on the same page', (await page.locator('[data-exercise-autocomplete]').count()) === 1);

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
  await page.waitForTimeout(400);
  const listText = (await page.textContent('#app')) || '';
  check('saved workout lists the picked exercises', listText.includes('E2E autocomplete (temporary)') && listText.includes(picked) && listText.includes(kbdName) && (!truth.own || listText.includes(ownName)));
  await page.click('#dba-signout-btn').catch(() => {});
  }

  await page.click('#nav button:has-text("Выйти")');
  await page.waitForSelector('#nav button:has-text("О приложении")', { timeout: 15000 });

  // Before the catalogue/draft migrations are deployed, the search retry and the
  // draft lookup log a 400 in the browser; after them, no errors at all.
  const errors = truth.movekit > 0 && truth.draft ? consoleErrors : consoleErrors.filter((e) => !/status of 400/.test(e));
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
