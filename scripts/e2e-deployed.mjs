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
async function dbTruth() {
  const token = process.env.SUPABASE_ACCESS_TOKEN;
  const ref = process.env.PROJECT_REF;
  if (!token || !ref) return { exercises: null, movekit: 0, foods: null };
  const query = `select
    (select count(*) from public.exercises where owner_id is null)::int as exercises,
    (select count(*) from public.exercises e where owner_id is null and to_jsonb(e)->>'source' = 'movekit')::int as movekit,
    (select count(*) from public.foods where owner_id is null)::int as foods`;
  const res = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }),
  });
  if (!res.ok) { console.log(`database counts failed: HTTP ${res.status}`); return { exercises: null, movekit: 0, foods: null }; }
  const [row] = await res.json();
  return row;
}
const truth = await dbTruth();
console.log(`database: ${truth.exercises} global exercises (${truth.movekit} from MoveKit), ${truth.foods} global foods`);
if (process.env.EXPECT_EXERCISES) {
  check(`database has ${process.env.EXPECT_EXERCISES} global exercises`, truth.exercises === Number(process.env.EXPECT_EXERCISES), String(truth.exercises));
}

const email = `dba-e2e-test+web${process.env.GITHUB_RUN_ID || Date.now()}@example.com`;
const password = `E2e${randomBytes(18).toString('hex')}`;
const name = 'DBA E2E WEB TEST (safe to delete)';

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
  await page.click('#nav button:has-text("Выйти")');
  await page.waitForSelector('#nav button:has-text("О приложении")', { timeout: 15000 });

  // Before the catalogue migration is deployed, search retries without name_en
  // and the browser logs the first (400) attempt; after it, no errors at all.
  const errors = truth.movekit > 0 ? consoleErrors : consoleErrors.filter((e) => !/status of 400/.test(e));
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
