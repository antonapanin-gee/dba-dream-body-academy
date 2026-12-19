// DBA-M05 browser e2e: «тренер собирает тренировку и фильтрует упражнения по
// каждой группе мышц». With a temporary, pre-confirmed trainer (deleted at the
// end), on a desktop (1280 px) and a phone (390 px) viewport. Правка 4
// (2026-12-19): the filters offer only the 8 BIG groups (Ноги, Ягодицы, Грудь,
// Спина, Руки, Плечи, Кор, Кардио); cards keep the detailed muscle tags.
//   catalogue (#/catalogue): the select lists the 8 big groups (+ «Без группы»),
//     each group shows only its exercises; ★ one exercise per group;
//   own exercises: chips of the 15 detailed muscles (max 3, first = main), one
//     with «Шея» (→ «Спина»), one without;
//   constructor «Создать тренировку»: the select lists the 8 big groups with
//     counts, every group filters to its favourites, «Без группы» holds the own
//     exercise without a group; a workout built from 3 groups is saved and reopens;
//   «Указать группу мышц» on the own card moves it out of «Без группы» (→ «Руки»).
// Before migration 20261219120000 (exercises.big_group) is on the project the
// catalogue shows no filter and the constructor already offers the 8 big groups.
// Before migration 20261215090000 is on the project, it checks instead that the
// new page degrades safely (no catalogue filter / chips, 15 groups in the
// constructor) and reports the muscle-group scenario as PENDING.
//
// Env: DEPLOYED_URL, SUPABASE_URL, SUPABASE_ADMIN_KEY (masked, CI only).
//   node scripts/e2e-muscle-groups.mjs
// The scenario is exported so a local rehearsal stack can drive it with its own session.
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

/** Big groups of the filters (правка 4) with the detailed muscle tags they hold (cardio: by type). */
export const GROUPS = [['legs', 'Ноги', ['Квадрицепс', 'Задняя поверхность бедра', 'Приводящие', 'Икры']], ['glutes', 'Ягодицы', ['Ягодицы']],
  ['chest', 'Грудь', ['Грудь']], ['back', 'Спина', ['Спина', 'Поясница', 'Трапеции', 'Шея']], ['arms', 'Руки', ['Бицепс', 'Трицепс', 'Предплечья']],
  ['shoulders', 'Плечи', ['Плечи']], ['core', 'Кор', ['Пресс']], ['cardio', 'Кардио', null]];

/** Name of a picker / card row without the «моё» badge. */
const rowName = (el) => (el.childNodes[0]?.textContent || '').trim();

/**
 * @param {import('playwright').Page} page  signed in as a trainer, on any page of the app
 * @param {{ base: string, tag: string, check: (name: string, ok: boolean, detail?: string) => void,
 *           shot?: (name: string) => Promise<unknown>, noneBefore?: number }} o
 *   tag: makes the own exercises unique; noneBefore: favourites without a group the trainer already has
 */
export async function muscleGroupScenario(page, { base, tag, check, shot = async () => {}, noneBefore = 0 }) {
  const home = base.replace(/\/?$/, '/');
  const shown = () => page.textContent('#dba-exercise-shown');
  const cardsReady = () => page.waitForFunction(() => document.getElementById('dba-exercise-cards')?.dataset.state === 'ready', null, { timeout: 20000 });

  // 1. Catalogue: 8 big groups; every group lists only its exercises; ★ one per group.
  await page.goto(`${home}#/catalogue`);
  await page.waitForSelector('#dba-catalogue[data-state="ready"]', { timeout: 30000 });
  const opts = await page.$$eval('#dba-exercise-muscle option', (o) => o.map((x) => [x.value, x.textContent]));
  check('catalogue select: «Все группы мышц» + 8 big groups + «Без группы», no detailed muscles', opts.length === 10 && opts[0][1] === 'Все группы мышц'
    && GROUPS.every(([c, n], i) => opts[i + 1][0] === c && opts[i + 1][1] === n) && opts[9][0] === '_none', opts.map((o) => o[1]).join(' | '));
  for (const [code, name, muscles] of GROUPS) {
    await page.selectOption('#dba-exercise-muscle', code);
    await page.waitForFunction((n) => document.getElementById('dba-exercise-shown')?.textContent?.includes(`«${n}»`), name, { timeout: 20000 });
    await cardsReady();
    const cards = await page.$$eval('#dba-exercise-cards .dba-card[data-kind="exercise"]', (cs) => cs.map((c) => [...c.querySelectorAll('.tag')].map((t) => t.textContent)));
    check(`catalogue «${name}»: ${muscles ? `every card carries a muscle of the group (${muscles.join(', ')})` : 'cardio exercises (by type)'}`,
      cards.length > 0 && (!muscles || cards.every((t) => t.some((x) => muscles.includes(x)))), await shown());
    const star = page.locator('#dba-exercise-cards .dba-fav[aria-pressed="false"]').first();
    const id = await star.getAttribute('data-fav-exercise');
    await star.click();
    await page.waitForSelector(`#dba-exercise-cards .dba-fav[data-fav-exercise="${id}"][aria-pressed="true"]`, { timeout: 15000 });
  }
  await page.selectOption('#dba-exercise-muscle', 'cardio');
  await cardsReady();
  await shot('catalogue-cardio');
  await page.selectOption('#dba-exercise-muscle', '');
  await page.fill('#dba-exercise-search', 'Румынская тяга');
  await page.waitForFunction(() => [...document.querySelectorAll('#dba-exercise-cards .dba-card b')].some((b) => b.textContent === 'Румынская тяга'), null, { timeout: 15000 });
  const rdl = page.locator('#dba-exercise-cards .dba-fav[data-name="Румынская тяга"]');
  if ((await rdl.getAttribute('aria-pressed')) === 'false') {
    await rdl.click();
    await page.waitForSelector('#dba-exercise-cards .dba-fav[data-name="Румынская тяга"][aria-pressed="true"]', { timeout: 15000 });
  }
  const rdlTags = await page.locator('#dba-exercise-cards .dba-card:has(b:text-is("Румынская тяга")) .tag').allTextContents();
  check('«Румынская тяга» keeps both detailed muscle tags', rdlTags.includes('Задняя поверхность бедра') && rdlTags.includes('Ягодицы'), rdlTags.join(', '));

  // 2. Own exercises: chips (limit 3, first = main); one without a group, one with «Шея».
  await page.click('#dba-own-toggle');
  for (const c of ['chest', 'back', 'abs']) await page.click(`label[for="dba-own-group-${c}"]`);
  const disabled = await page.locator('#dba-own-form [data-group-chips] input:disabled').count();
  check('own form: 3 chips max (the other 12 disabled), first is the main group', disabled === 12
    && (await page.textContent('#dba-own-form .dba-chip.main')) === 'Грудь', String(disabled));
  await page.click('label[for="dba-own-group-chest"]');
  check('own form: unticking the main chip makes the next one main', (await page.textContent('#dba-own-form .dba-chip.main')) === 'Спина');
  await page.click('[data-own-cancel]');
  const own = { none: `E2E без группы ${tag}`, neck: `E2E шея ${tag}` };
  for (const [key, chips] of [['none', []], ['neck', ['neck']]]) {
    const n = own[key];
    await page.click('#dba-own-toggle');
    await page.fill('#dba-own-name', n);
    for (const c of chips) await page.click(`label[for="dba-own-group-${c}"]`);
    if (chips.length) await shot('own-form-chips');
    await page.click('#dba-own-save');
    await page.waitForSelector(`#dba-exercise-cards .dba-fav[data-name="${n}"]`, { timeout: 15000 });
    await page.click(`#dba-exercise-cards .dba-fav[data-name="${n}"]`);
    await page.waitForSelector(`#dba-exercise-cards .dba-fav[data-name="${n}"][aria-pressed="true"]`, { timeout: 15000 });
  }
  const neckTags = await page.locator(`#dba-exercise-cards .dba-card:has(b:text-is("${own.neck}")) .tag`).allTextContents();
  check('own exercise saved with the group «Шея»', neckTags.includes('Шея'), neckTags.join(', '));

  // 3. Constructor «Создать тренировку»: the 8 big groups with counts; each filters to its favourites.
  const openConstructor = async () => {
    await page.goto(`${home}#/workouts`);
    await page.goto(`${home}#/workouts/new`);
    await page.reload();
    await page.waitForSelector('[data-fav-picker][data-state="ready"]', { timeout: 30000 });
  };
  const pickerCounts = async () => Object.fromEntries((await page.$$eval('#dba-favpick-muscle option', (o) => o.map((x) => [x.value, x.textContent])))
    .slice(1).map(([v, t]) => [v, Number(t.split(' · ')[1])]));
  await openConstructor();
  const popts = await page.$$eval('#dba-favpick-muscle option', (o) => o.map((x) => [x.value, x.textContent]));
  check('constructor select: «Выберите группу мышц» + 8 big groups with counts + «Без группы»', popts.length === 10 && popts[0][1] === 'Выберите группу мышц'
    && GROUPS.every(([c, n], i) => popts[i + 1][0] === c && popts[i + 1][1].startsWith(`${n} · `)), popts.map((o) => o[1]).join(' | '));
  const counts = await pickerCounts();
  check(`constructor: «Без группы · ${noneBefore + 1}»`, counts._none === noneBefore + 1, String(counts._none));
  check('constructor: every group has at least one favourite', GROUPS.every(([c]) => counts[c] >= 1), JSON.stringify(counts));
  const seen = {};
  for (const [code, name, muscles] of GROUPS) {
    await page.selectOption('#dba-favpick-muscle', code);
    const items = await page.$$eval('#dba-favpick-results .dba-favpick-item', (b) => b.map((x) => ({
      name: (x.querySelector('.dba-ac-name')?.childNodes[0]?.textContent || '').trim(), meta: x.querySelector('.dba-ac-meta')?.textContent || '' })));
    seen[code] = items.map((i) => i.name);
    check(`constructor «${name}»: ${items.length} favourite(s), all in the group`, items.length > 0 && items.length === counts[code]
      && (!muscles || items.every((i) => (i.meta.split(' · ')[1] || '').split(', ').some((x) => muscles.includes(x)))), items.map((i) => i.name).join('; '));
  }
  const rdlIn = GROUPS.filter(([c]) => seen[c].includes('Румынская тяга')).map(([, n]) => n);
  check('constructor: «Румынская тяга» in ONE big group (by its main muscle)', rdlIn.length === 1 && ['Ноги', 'Ягодицы'].includes(rdlIn[0]), rdlIn.join(', '));
  check(`constructor: «${own.neck}» (Шея) under «Спина»`, seen.back.includes(own.neck));
  await page.selectOption('#dba-favpick-muscle', '_none');
  const none = await page.$$eval('#dba-favpick-results .dba-favpick-item .dba-ac-name', (b) => b.map((x) => (x.childNodes[0]?.textContent || '').trim()));
  check('constructor «Без группы»: the own exercise without a group', none.includes(own.none), none.join(', '));
  await page.selectOption('#dba-favpick-muscle', 'back');
  await shot('constructor-back');

  // 4. Build a workout from three groups, save, reopen.
  const picked = [];
  for (const code of ['chest', 'back', 'legs']) {
    await page.selectOption('#dba-favpick-muscle', code);
    const btn = page.locator('#dba-favpick-results .dba-favpick-item:not(.is-added)').first();
    picked.push(await btn.locator('.dba-ac-name').evaluate(rowName));
    await btn.click();
    await page.waitForSelector('[data-fav-picker][data-state="ready"]');
  }
  const blocks = await page.$$eval('[data-ex-index]', (i) => i.map((x) => x.value));
  check('3 favourites from 3 groups went into the workout', picked.every((n) => blocks.includes(n)), blocks.join(' | '));
  const title = `E2E тренировка по группам ${tag}`;
  await page.fill('input[placeholder="Например, Тренировка ног"]', title);
  await page.click('button.pri:has-text("Сохранить тренировку")');
  await page.waitForFunction(() => location.hash === '#/workouts', null, { timeout: 15000 });
  await page.click(`button.workoutItem:has-text("${title}")`);
  await page.waitForSelector('[data-ex-index]');
  const reopened = await page.$$eval('[data-ex-index]', (i) => i.map((x) => x.value));
  check('saved workout reopens with the same 3 exercises', reopened.length === 3 && picked.every((n) => reopened.includes(n)), reopened.join(' | '));

  // 5. «Указать группу мышц» on the own card.
  await page.goto(`${home}#/catalogue?muscle=_none`);
  await page.waitForFunction(() => document.getElementById('dba-exercise-shown')?.textContent?.includes('без группы мышц')
    && document.getElementById('dba-exercise-cards')?.dataset.state === 'ready', null, { timeout: 30000 });
  check('#/catalogue?muscle=_none opens the catalogue filtered to own exercises without a group',
    (await page.inputValue('#dba-exercise-muscle')) === '_none' && (await page.locator('#dba-exercise-cards .dba-card b').allTextContents()).includes(own.none));
  const card = page.locator(`#dba-exercise-cards .dba-card:has(b:text-is("${own.none}"))`);
  check('own card without a group offers «Указать группу мышц»', (await card.locator('[data-own-groups]').textContent()) === 'Указать группу мышц');
  await card.locator('[data-own-groups]').click();
  await card.locator('label[for$="-biceps"]').click();
  await shot('card-group-editor');
  await card.locator('button:has-text("Сохранить группы")').click();
  await page.waitForFunction((n) => {
    const c = [...document.querySelectorAll('#dba-exercise-cards .dba-card')].find((x) => x.querySelector('b')?.textContent === n);
    return !!c && [...c.querySelectorAll('.tag')].some((t) => t.textContent === 'Бицепс');
  }, own.none, { timeout: 15000 });
  check('group saved from the card (tag «Бицепс», «Изменить группы мышц»)',
    (await page.locator(`#dba-exercise-cards .dba-card:has(b:text-is("${own.none}")) [data-own-groups]`).textContent()) === 'Изменить группы мышц');
  await openConstructor();
  const after = await pickerCounts();
  await page.selectOption('#dba-favpick-muscle', 'arms');
  const bic = await page.$$eval('#dba-favpick-results .dba-favpick-item .dba-ac-name', (b) => b.map((x) => (x.childNodes[0]?.textContent || '').trim()));
  const noneAfter = after._none ?? 0; // «Без группы» is listed only while it is not empty
  check('constructor: the own exercise moved from «Без группы» to «Руки»', noneAfter === counts._none - 1 && after.arms === counts.arms + 1
    && bic.includes(own.none), `Без группы ${counts._none}→${noneAfter}, Руки ${counts.arms}→${after.arms}`);
}

/**
 * The page before the migration: nothing that needs the new column is shown,
 * and the constructor already offers the 15 groups (mapped from the text).
 * @param {import('playwright').Page} page @param {{ base: string, check: Function }} o
 */
export async function preMigrationScenario(page, { base, check }) {
  const home = base.replace(/\/?$/, '/');
  await page.goto(`${home}#/catalogue?muscle=neck`);
  await page.waitForSelector('#dba-catalogue[data-state="ready"]', { timeout: 30000 });
  check('before the migration: no catalogue muscle filter, the link filter is ignored', (await page.locator('#dba-exercise-muscle').count()) === 0
    && /^Показано \d+ из \d+/.test((await page.textContent('#dba-exercise-shown')) || ''));
  await page.click('#dba-own-toggle');
  check('before the migration: no group chips in the own-exercise form', (await page.locator('#dba-own-form [data-group-chips]').count()) === 0);
  await page.click('[data-own-cancel]');
  await page.goto(`${home}#/workouts`);
  await page.goto(`${home}#/workouts/new`);
  await page.reload();
  await page.waitForSelector('[data-fav-picker][data-state="ready"]', { timeout: 30000 });
  const o = await page.$$eval('#dba-favpick-muscle option', (x) => x.map((y) => y.value));
  check('before the migration: the constructor already lists the 8 big groups', GROUPS.every(([c]) => o.includes(c)), o.join(','));
}

/**
 * правка 4 before migration 20261219120000: the page needs exercises.big_group
 * for the catalogue filter — without it there is no filter (no error), and the
 * constructor already offers the 8 big groups (computed in the browser).
 * @param {import('playwright').Page} page @param {{ base: string, check: Function }} o
 */
export async function preBigGroupScenario(page, { base, check }) {
  const home = base.replace(/\/?$/, '/');
  await page.goto(`${home}#/catalogue?muscle=legs`);
  await page.waitForSelector('#dba-catalogue[data-state="ready"]', { timeout: 30000 });
  check('before big_group: no catalogue muscle filter, the link filter is ignored', (await page.locator('#dba-exercise-muscle').count()) === 0
    && /^Показано \d+ из \d+/.test((await page.textContent('#dba-exercise-shown')) || ''));
  await page.goto(`${home}#/workouts`);
  await page.goto(`${home}#/workouts/new`);
  await page.reload();
  await page.waitForSelector('[data-fav-picker][data-state="ready"]', { timeout: 30000 });
  const o = await page.$$eval('#dba-favpick-muscle option', (x) => x.map((y) => y.value));
  check('before big_group: the constructor lists the 8 big groups', GROUPS.every(([c]) => o.includes(c)) && !o.includes('quads'), o.join(','));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { chromium } = await import('playwright');
  const base = process.env.DEPLOYED_URL;
  const url = process.env.SUPABASE_URL;
  const adminKey = process.env.SUPABASE_ADMIN_KEY;
  if (!base || !url || !adminKey) { console.log('DEPLOYED_URL, SUPABASE_URL and SUPABASE_ADMIN_KEY are required'); process.exit(1); }
  const headers = { apikey: adminKey, Authorization: `Bearer ${adminKey}`, 'Content-Type': 'application/json' };
  let failed = 0;
  const check = (name, ok, detail = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`); };
  const migrated = (await fetch(`${url}/rest/v1/muscle_groups?select=code`, { headers })).ok;
  console.log(`muscle-group migration 20261215090000 on the project: ${migrated ? 'yes' : 'NO (pending deploy)'}`);
  const bigMigrated = (await fetch(`${url}/rest/v1/exercises?select=big_group&limit=1`, { headers })).ok;
  console.log(`big-group migration 20261219120000 on the project: ${bigMigrated ? 'yes' : 'NO (pending deploy)'}`);

  const run = process.env.GITHUB_RUN_ID || String(Date.now());
  const email = `dba-e2e-test+mg${run}@example.com`;
  const password = `E2e${randomBytes(18).toString('hex')}`;
  const created = await (await fetch(`${url}/auth/v1/admin/users`, {
    method: 'POST', headers,
    body: JSON.stringify({ email, password, email_confirm: true, user_metadata: { account_role: 'trainer', full_name: 'DBA E2E MUSCLE GROUPS (safe to delete)' } }),
  })).json();
  const userId = created?.id;
  check('temporary trainer created', !!userId);
  const browser = await chromium.launch();
  try {
    for (const [label, viewport, tag] of [['desktop', { width: 1280, height: 900 }, 'd'], ['phone', { width: 390, height: 844 }, 'm']]) {
      console.log(`--- ${label} ${viewport.width}px`);
      const ctx = await browser.newContext({ viewport, ...(tag === 'm' ? { isMobile: true, hasTouch: true } : {}) });
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(String(e)));
      await page.goto(`${base.replace(/\/?$/, '/')}account.html`);
      await page.waitForSelector('#status[data-state="signed-out"]', { timeout: 30000 });
      await page.fill('#signin-email', email);
      await page.fill('#signin-password', password);
      await page.click('#signin-btn');
      await page.waitForSelector('#status[data-state="signed-in"]', { timeout: 30000 });
      if (migrated && !bigMigrated) {
        await preBigGroupScenario(page, { base, check });
        console.log('PENDING  big-group scenario — runs once migration 20261219120000 is applied to the project');
      } else if (migrated) {
        // The phone run starts with the desktop run's favourites: the desktop own
        // exercise without a group got «Бицепс», so «Без группы» starts at 0 again.
        await muscleGroupScenario(page, { base, tag: `${tag}${run}`, check });
      } else {
        await preMigrationScenario(page, { base, check });
        console.log('PENDING  muscle-group scenario (15 groups) — runs once migration 20261215090000 is applied to the project');
      }
      check(`${label}: no page errors`, errors.length === 0, errors.join(' | '));
      await ctx.close();
    }
  } catch (err) {
    failed++;
    console.log(`FAIL  unexpected error — ${String(err?.message || err).split('\n')[0]}`);
  } finally {
    await browser.close();
    if (userId) {
      const del = await fetch(`${url}/auth/v1/admin/users/${userId}`, { method: 'DELETE', headers });
      check('temporary trainer deleted (own exercises and favourites cascade)', del.ok);
    }
  }
  console.log(failed ? `${failed} check(s) failed` : 'all checks passed');
  process.exit(failed ? 1 : 0);
}
