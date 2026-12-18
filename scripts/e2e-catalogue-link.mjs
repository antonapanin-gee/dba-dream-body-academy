// DBA-M05 (owner decision 2026-12-17): «Найти в каталоге: <группа>» is ALWAYS shown
// under the favourites of the selected group in «Создать тренировку» — in a group
// with favourites («Квадрицепс · 4», cards shown) and in an empty one («Пресс · 0») —
// and its text follows the dropdown. Real browser against the DEPLOYED site with a
// temporary, pre-confirmed trainer (4 catalogue «Квадрицепс» exercises in favourites),
// desktop 1280 px and phone 390 px; the trainer is deleted at the end.
//
// Env: DEPLOYED_URL, SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_ADMIN_KEY (masked, CI only);
//      SHOT_DIR (optional) for screenshots.
import { chromium } from 'playwright';
import { createClient } from '@supabase/supabase-js';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { createDbaClient } from '../js/supabase/client.js';
import { signIn } from '../js/supabase/auth.js';
import { listExercises, setFavoriteExercise } from '../js/supabase/workouts.js';

const base = (process.env.DEPLOYED_URL || '').replace(/\/?$/, '/');
const url = process.env.SUPABASE_URL;
const anonKey = process.env.SUPABASE_ANON_KEY;
const adminKey = process.env.SUPABASE_ADMIN_KEY;
const shotDir = process.env.SHOT_DIR || '';
if (!process.env.DEPLOYED_URL || !url || !anonKey || !adminKey) {
  console.error('DEPLOYED_URL, SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_ADMIN_KEY are required');
  process.exit(2);
}
const adminHeaders = { apikey: adminKey, Authorization: `Bearer ${adminKey}`, 'Content-Type': 'application/json' };
const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`); };

const run = `${process.env.GITHUB_RUN_ID || Date.now()}-${randomBytes(3).toString('hex')}`;
const email = `dba-e2e-test+findlink-${run}@example.com`;
const password = `E2e${randomBytes(18).toString('hex')}`;

let userId = null;
const browser = await chromium.launch();
try {
  const created = await fetch(`${url}/auth/v1/admin/users`, {
    method: 'POST', headers: adminHeaders,
    body: JSON.stringify({ email, password, email_confirm: true, user_metadata: { account_role: 'trainer', full_name: 'DBA E2E FIND LINK (safe to delete)' } }),
  });
  userId = (await created.json())?.id ?? null;
  check('temporary trainer created', created.ok && !!userId);
  const sb = createDbaClient({
    createClient: (u, k) => createClient(u, k, { auth: { persistSession: false, autoRefreshToken: false } }),
    config: { url, anonKey },
  });
  await signIn(sb, { email, password });
  const quads = await listExercises(sb, '', { muscle: 'quads', limit: 4 });
  for (const ex of quads) await setFavoriteExercise(sb, ex.id, true);
  check('4 «Квадрицепс» exercises in favourites, «Пресс» has none', quads.length === 4, quads.map((e) => e.name).join('; '));

  for (const [label, viewport] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 390, height: 844 }]]) {
    const ctx = await browser.newContext({ viewport, ...(label === 'phone' ? { isMobile: true, hasTouch: true } : {}) });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(`${base}account.html`);
    await page.waitForSelector('#status[data-state="signed-out"]', { timeout: 30000 });
    await page.fill('#signin-email', email);
    await page.fill('#signin-password', password);
    await page.click('#signin-btn');
    await page.waitForSelector('#status[data-state="signed-in"]', { timeout: 30000 });
    await page.goto(`${base}#/workouts`);
    await page.goto(`${base}#/workouts/new`);
    await page.reload();
    await page.waitForSelector('[data-fav-picker][data-state="ready"]', { timeout: 30000 });
    const opt = async (v) => page.$$eval('#dba-favpick-muscle option', (o, val) => o.find((x) => x.value === val)?.textContent, v);
    check(`${label}: dropdown «Квадрицепс · 4» and «Пресс · 0»`, await opt('quads') === 'Квадрицепс · 4' && await opt('abs') === 'Пресс · 0', `${await opt('quads')} / ${await opt('abs')}`);
    const link = page.locator('[data-fav-picker] [data-fav-find]');
    const below = async (sel) => {
      const l = await link.boundingBox();
      const r = await page.locator(sel).last().boundingBox();
      return !!l && !!r && l.y >= r.y + r.height - 1;
    };
    await page.selectOption('#dba-favpick-muscle', 'quads');
    await page.waitForSelector('#dba-favpick-results .dba-favpick-item', { timeout: 15000 });
    check(`${label} «Квадрицепс · 4» (with favourites): cards and «Найти в каталоге: Квадрицепс» under them`,
      await page.locator('#dba-favpick-results .dba-favpick-item').count() === 4 && await link.isVisible()
      && (await link.textContent()) === 'Найти в каталоге: Квадрицепс' && await link.getAttribute('href') === '#/catalogue?muscle=quads'
      && await below('#dba-favpick-results'), await link.textContent().catch(() => 'no link'));
    if (shotDir) await page.locator('[data-fav-picker]').screenshot({ path: path.join(shotDir, `live-find-link-quads-${viewport.width}.png`) });
    await page.selectOption('#dba-favpick-muscle', 'abs');
    check(`${label} «Пресс · 0» (no favourites): empty state and «Найти в каталоге: Пресс» under it`,
      await page.locator('[data-fav-state="group-empty"]').isVisible() && await link.isVisible()
      && (await link.textContent()) === 'Найти в каталоге: Пресс' && await link.getAttribute('href') === '#/catalogue?muscle=abs'
      && await below('[data-fav-state="group-empty"]'), await link.textContent().catch(() => 'no link'));
    if (shotDir) await page.locator('[data-fav-picker]').screenshot({ path: path.join(shotDir, `live-find-link-abs-${viewport.width}.png`) });
    // One click to the full catalogue of the group (new tab; the workout here stays).
    const [tab] = await Promise.all([ctx.waitForEvent('page'), link.click()]);
    await tab.waitForLoadState('domcontentloaded');
    await tab.waitForSelector('#dba-catalogue[data-state="ready"]', { timeout: 30000 });
    check(`${label}: the link opens the catalogue of «Пресс» in a new tab`, tab.url().endsWith('#/catalogue?muscle=abs')
      && await tab.$eval('#dba-exercise-muscle', (s) => /** @type {HTMLSelectElement} */ (s).value) === 'abs', tab.url());
    await tab.close();
    check(`${label}: the constructor is still open`, page.url().endsWith('#/workouts/new'));
    check(`${label}: no page errors`, errors.length === 0, errors.join(' | '));
    await ctx.close();
  }
} catch (err) {
  check('scenario ran to the end', false, String(err?.message || err).split('\n')[0]);
} finally {
  await browser.close();
  if (userId) {
    const del = await fetch(`${url}/auth/v1/admin/users/${userId}`, { method: 'DELETE', headers: adminHeaders });
    check('temporary trainer deleted', del.ok);
  }
}
const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
