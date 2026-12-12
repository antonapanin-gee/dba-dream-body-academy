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

let failed = 0;
const check = (name, ok, detail = '') => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`); };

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
  check('exercise catalogue count = 18', (await page.textContent('#count-exercises')) === '18', await page.textContent('#count-exercises'));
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
  check('home shows 18 exercise cards', c.ex === 18, String(c.ex));
  check('home shows 14 food cards', c.food === 14, String(c.food));
  check('card counters show 18 / 14', (await page.textContent('#dba-exercise-count')) === '18' && (await page.textContent('#dba-food-count')) === '14');
  const firstFood = (await page.textContent('#dba-food-cards .dba-card')) || '';
  check('food card has KBJU per 100 g', /ккал/.test(firstFood) && /Б /.test(firstFood) && /на 100 г/.test(firstFood), firstFood.slice(0, 80));
  const firstEx = (await page.textContent('#dba-exercise-cards .dba-card b')) || '';
  check('exercise card has a name', firstEx.trim().length > 0, firstEx);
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
  check('sign-in from home page form -> cards 18 / 14', c.ex === 18 && c.food === 14, `${c.ex} / ${c.food}`);
  await page.goto(`${base}/account.html`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#status[data-state="signed-in"], #status[data-state="signed-out"], #status[data-state="error"]', { timeout: 30000 });
  check('home sign-in also signs in account.html', (await page.getAttribute('#status', 'data-state')) === 'signed-in');

  await page.click('#signout-btn');
  await page.waitForSelector('#status[data-state="signed-out"]', { timeout: 15000 });
  check('sign-out from account.html', true);
  check('no console errors', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));
} catch (err) {
  check('unexpected error', false, err instanceof Error ? err.message : String(err));
} finally {
  await browser.close();
  if (userId) {
    const del = await fetch(`${url}/auth/v1/admin/users/${userId}`, { method: 'DELETE', headers });
    check('temporary web test user deleted', del.ok);
  }
}
console.log(failed ? `\n${failed} check(s) FAILED` : '\nAll deployed-app checks passed');
process.exit(failed ? 1 : 0);
