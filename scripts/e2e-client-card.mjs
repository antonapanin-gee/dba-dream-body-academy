// DBA-M04 client card bug fix (owner-approved 2026-12-17): the owner's scenario
// against the DEPLOYED site in a real browser, with temporary users:
//
//   trainer (pre-confirmed) fills the public trainer card -> «Пригласить клиента»
//   (send-invite, the same link the e-mail carries) -> the client opens the link
//   in a browser that already holds the old prototype localStorage, registers on
//   the page -> the questionnaire pops up -> «Сохранить» -> #/client must be the
//   client's OWN empty card: their name in the header (no «Клиент ·»), «Тренер:
//   <имя>» linking to #/trainers/<id>, «Написать тренеру», no seed client
//   «Алексей» / package / workouts / progress. Then the trainer card and the
//   dialog open from there. Правка 3 (2026-12-19): the questionnaire is filled
//   step by step (block 1, the required medical block, block 3), and the
//   trainer sees the answers and the red flags on top of the client card.
//   Both users are deleted at the end.
//
// Env: DEPLOYED_URL, SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_ADMIN_KEY (masked, CI only);
//      SHOT_DIR (optional) for screenshots at 1280 px and 390 px.
import { chromium } from 'playwright';
import { createClient } from '@supabase/supabase-js';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { createDbaClient } from '../js/supabase/client.js';
import { signIn } from '../js/supabase/auth.js';
import { saveMyTrainerCard } from '../js/supabase/my-trainer.js';
import { emailLink, verifyTestTrainer } from './lib/e2e-invite-helpers.mjs';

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

const runId = `${process.env.GITHUB_RUN_ID || Date.now()}-${randomBytes(3).toString('hex')}`;
const trainerEmail = `dba-e2e-test+card-trainer-${runId}@example.com`;
const clientEmail = `dba-e2e-test+card-client-${runId}@example.com`;
const trainerPassword = `E2e${randomBytes(18).toString('hex')}`;
const clientPassword = `E2e${randomBytes(18).toString('hex')}`;
const TRAINER_NAME = 'Тренер E2E Карточка';
const CLIENT_NAME = 'Клиентка E2E Новая';

const newClient = () => createDbaClient({
  createClient: (u, k) => createClient(u, k, { auth: { persistSession: false, autoRefreshToken: false } }),
  config: { url, anonKey },
});

let trainerId = null;
let clientId = null;
/** @type {import('playwright').Page | null} */
let page = null;
const consoleErrors = [];
const browser = await chromium.launch();
try {
  // 1. Trainer with a filled public card.
  const created = await fetch(`${url}/auth/v1/admin/users`, {
    method: 'POST', headers: adminHeaders,
    body: JSON.stringify({ email: trainerEmail, password: trainerPassword, email_confirm: true,
      user_metadata: { account_role: 'trainer', full_name: TRAINER_NAME, locale: 'ru' } }),
  });
  trainerId = (await created.json())?.id ?? null;
  check('test trainer created', created.ok && !!trainerId);
  // Раунд 3, этап 1: inviting needs a verified trainer (a platform admin approves real ones).
  await verifyTestTrainer(url, adminHeaders, trainerId);
  const trainer = newClient();
  const signed = await signIn(trainer, { email: trainerEmail, password: trainerPassword });
  const trainerToken = signed?.session?.access_token;
  check('trainer signs in', !!trainerToken);
  await saveMyTrainerCard(trainer, { name: TRAINER_NAME, bio: 'Силовая подготовка (e2e)', phone: '+7 900 000-00-00',
    details: { info: 'Персональный тренер (e2e)', work: 'Клуб E2E', credentials: 'КМС (e2e)', social: '@e2e.coach' } })
    .then(() => check('trainer saves the public card (profiles.trainer_details)', true))
    .catch((err) => check('trainer saves the public card (profiles.trainer_details)', false, err.message));

  // 2. «Пригласить клиента»: the link the invitation e-mail carries.
  const inviteRes = await fetch(`${url}/functions/v1/send-invite`, {
    method: 'POST', headers: { apikey: anonKey, Authorization: `Bearer ${trainerToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: clientEmail }),
  });
  const invitation = await inviteRes.json().catch(() => ({}));
  const token = /[?&]invite=([0-9a-f]{64})(?:&|$)/.exec(String(invitation.invite_url || ''))?.[1] || '';
  check('invitation created with a link', inviteRes.ok && !!token, `HTTP ${inviteRes.status}`);

  // 3. The client's browser already ran the old prototype (the owner's case).
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    window.__h1 = [];
    new MutationObserver(() => document.querySelectorAll('#app h1').forEach((h) => {
      const t = h.textContent.trim(); if (window.__h1.at(-1) !== t) window.__h1.push(t);
    })).observe(document, { childList: true, subtree: true });
  });
  await page.goto(base + '#/home');
  await page.waitForFunction(() => typeof S === 'object', null, { timeout: 15000 });
  await page.evaluate(() => {
    /* global S, KEY */
    if (S.packages?.[0]) S.packages[0].left = 6;
    if (S.workouts?.[0]) { Object.assign(S.workouts[0], { status: 'done', date: '2026-12-12' }); if (S.workouts[0].exercises?.[2]) S.workouts[0].exercises[2].fact = '1212'; }
    localStorage.setItem(KEY, JSON.stringify(S));
  });

  // 4. Invitation link -> registration on the page -> questionnaire -> «Сохранить».
  await page.goto(`${base}?invite=${token}`);
  // Wait until the page knows there is no session: the first render of the form is
  // replaced once Supabase has initialised, which would clear fields filled earlier.
  await page.waitForSelector('#dba-auth[data-state="signed-out"]', { state: 'attached', timeout: 30000 }); // inside the closed drawer
  await page.locator('#invite-accept').waitFor({ timeout: 20000 });
  if (await page.locator('#invite-email').count()) await page.fill('#invite-email', clientEmail);
  // Раунд 3, этап 1 (inviteHardening): a new client leaves the password empty — the account is made
  // after the confirmation e-mail. The old form (flag off / before the release) needs it.
  const passwordRequired = await page.$eval('#invite-password', (i) => i.required);
  if (passwordRequired) await page.fill('#invite-password', clientPassword);
  await page.fill('#invite-name', CLIENT_NAME);
  await page.click('#invite-accept');
  await page.waitForFunction(() => location.hash === '#/intake?welcome=1' || !!document.querySelector('[data-invite-check-email]'), null, { timeout: 30000 });
  if (await page.locator('[data-invite-check-email]').count()) {
    check('v2: «Проверьте почту» shown — no account until the e-mail link', true,
      String(await page.getAttribute('[data-invite-check-email]', 'data-invite-check-email')));
    // The letter's link (generate_link: the same Auth link, without sending another e-mail).
    const link = await emailLink(url, adminHeaders, clientEmail, `${base}?invite=${token}`);
    await page.goto(link.actionLink);
    await page.getByRole('heading', { name: 'Завершите регистрацию' }).waitFor({ timeout: 30000 });
    await page.fill('#auth-name', CLIENT_NAME);
    await page.fill('#auth-password', clientPassword);
    await page.fill('#auth-password2', clientPassword);
    await page.click('#auth-submit');
  }
  await page.waitForFunction(() => location.hash === '#/intake?welcome=1', null, { timeout: 30000 }).catch(async (err) => {
    const state = await page.evaluate(() => ({ hash: location.hash, error: document.getElementById('invite-error')?.textContent || '',
      h1: document.querySelector('#app h1')?.textContent || '' }));
    if (shotDir) await page.screenshot({ path: path.join(shotDir, 'live-failure-after-accept.png'), fullPage: true });
    throw new Error(`no questionnaire after accepting: ${JSON.stringify(state)} (${err.message.split('\n')[0]})`);
  });
  check('after registration the questionnaire pops up', true);
  // правка 3: 7 blocks step by step; the medical block is required.
  check('questionnaire: step 1 of 7 with the block list', (await page.textContent('.intake-progress-text')).includes('Шаг 1 из 7')
    && await page.locator('.intake-step').count() === 7);
  await page.fill('#intake-weight_kg', '64');
  await page.check('input[name="goal_code"][value="maintenance"]');
  await page.click('#intake-save');
  await page.waitForFunction(() => location.hash === '#/intake?welcome=1&step=medical', null, { timeout: 20000 });
  check('block 1 saved → block «Здоровье»', true);
  await page.click('#intake-save');
  await page.locator('#intake-err-pressure').waitFor({ timeout: 10000 });
  check('medical block is required: empty «Сохранить» shows the errors', await page.locator('#intake-form .intake-error[id^="intake-err-"]').count() >= 14);
  for (const box of await page.locator('#intake-form .intake-yn').all()) await box.locator('input[value="no"]').check();
  await page.check('input[name="pressure"][value="high"]');
  if (await page.locator('input[name="pregnancy"]').count()) await page.check('input[name="pregnancy"][value="no"]');
  await page.check('input[name="injuries_any"][value="yes"]');
  await page.fill('#intake-injuries', 'Колено (e2e)');
  if (shotDir) await page.screenshot({ path: path.join(shotDir, 'live-intake-medical-1280.png'), fullPage: true });
  await page.click('#intake-save');
  await page.waitForFunction(() => location.hash === '#/intake?welcome=1&step=experience', null, { timeout: 20000 });
  check('medical block saved → block «Опыт»', (await page.textContent('[data-step="medical"]')).includes('✓'));
  await page.check('input[name="workouts_per_week"][value="3"]');
  await page.click('#intake-exit');
  await page.waitForFunction(() => location.hash === '#/client', null, { timeout: 20000 });
  await page.waitForFunction(() => document.querySelector('#app .client-head') || /Не удалось/.test(document.getElementById('app').textContent), null, { timeout: 20000 });
  clientId = await page.evaluate(() => /* global user */ user?.id ?? null);
  const app = await page.textContent('#app');
  // правка 6 (v1.6.0): the avatar initials sit inside the heading; compare the name itself.
  const h1 = (await page.textContent('#app h1 > span:last-child')).trim();
  check('«Сохранить» opens the client\'s OWN card: their name, no «Клиент ·»', h1 === CLIENT_NAME, h1);
  check('no seed client «Алексей» or their data', !['Алексей', 'Пакет 8', 'Ноги и спина', '1212', '2200', 'Неделя 1', 'Выполнено тренировок всего', 'осталось'].some((t) => app.includes(t)), app.slice(0, 200));
  check('empty card until the trainer assigns', app.includes('Тренер пока ничего не назначил'), app.slice(0, 300));
  const trainerLine = `Тренер: ${(await page.textContent('#app .client-head-trainer a')).trim()}`;
  check('header: «Тренер: <имя тренера>»', trainerLine === `Тренер: ${TRAINER_NAME}`, trainerLine);
  const link = page.locator('#app .client-head-trainer a');
  check('trainer name links to the trainer card', await link.getAttribute('href') === `#/trainers/${trainerId}`);
  check('«Написать тренеру» on the card', await page.getByRole('button', { name: 'Написать тренеру' }).isVisible());
  if (shotDir) await page.screenshot({ path: path.join(shotDir, 'live-client-card-1280.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  check('390 px: header and «Написать тренеру» visible', await page.getByRole('button', { name: 'Написать тренеру' }).isVisible()
    && await page.locator('#app .client-head-trainer a').isVisible());
  if (shotDir) await page.screenshot({ path: path.join(shotDir, 'live-client-card-390.png'), fullPage: true });
  await page.setViewportSize({ width: 1280, height: 800 });

  // 5. Trainer card, then the dialog.
  await link.click();
  await page.getByRole('heading', { name: TRAINER_NAME }).waitFor({ timeout: 20000 });
  const card = await page.textContent('#app');
  check('trainer card shows the trainer\'s info', ['Силовая подготовка (e2e)', 'Персональный тренер (e2e)', 'Клуб E2E', 'КМС (e2e)', '@e2e.coach'].every((t) => card.includes(t)), card.slice(0, 300));
  if (shotDir) await page.screenshot({ path: path.join(shotDir, 'live-trainer-card-1280.png'), fullPage: true });
  await page.getByRole('button', { name: 'Написать тренеру' }).click();
  await page.waitForFunction(() => /^#\/chat\/[0-9a-f-]{36}$/.test(location.hash), null, { timeout: 20000 });
  check('«Написать тренеру» opens the dialog with the trainer', true, await page.evaluate(() => location.hash.replace(/[0-9a-f-]{36}/, '<id>')));
  const seen = await page.evaluate(() => window.__h1);
  check('«Клиент · Алексей» never shown', !seen.some((t) => t.includes('Алексей')), seen.join(' → '));
  check('no page errors', errors.length === 0, errors.join('; '));
  await ctx.close();

  // 6. правка 3: the trainer reads the questionnaire; red flags on top of the client card.
  const rest = await fetch(`${url}/rest/v1/client_intakes?client_id=eq.${clientId}&select=injuries,weight_kg,workouts_per_week,answers`,
    { headers: { apikey: anonKey, Authorization: `Bearer ${trainerToken}` } }).then((r) => r.json()).catch(() => null);
  const row = Array.isArray(rest) ? rest[0] : null;
  check('trainer reads the 7-block questionnaire (REST, RLS)', row?.injuries === 'Колено (e2e)' && Number(row?.weight_kg) === 64
    && row?.workouts_per_week === 3 && row?.answers?.medical?.pressure === 'high' && row?.answers?.medical?.parq_chest === 'no',
    JSON.stringify(row?.answers?.medical ?? null));
  const tctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const tpage = await tctx.newPage();
  const terrors = [];
  tpage.on('pageerror', (e) => terrors.push(e.message));
  await tpage.goto(`${base}account.html`);
  await tpage.waitForSelector('#status[data-state="signed-out"]', { timeout: 30000 });
  await tpage.fill('#signin-email', trainerEmail);
  await tpage.fill('#signin-password', trainerPassword);
  await tpage.click('#signin-btn');
  await tpage.waitForSelector('#status[data-state="signed-in"]', { timeout: 30000 });
  await tpage.goto(`${base}#/trainees/${clientId}`);
  await tpage.locator('.red-flags').waitFor({ timeout: 30000 });
  const flags = (await tpage.textContent('.red-flags')).replace(/\s+/g, ' ');
  check('trainer card: red flags on top — травмы, давление', flags.includes('Красные флаги') && flags.includes('Травмы и операции')
    && flags.includes('Колено (e2e)') && flags.includes('Давление') && flags.includes('Повышенное'), flags.slice(0, 200));
  await tpage.click('[data-intake-fold]');
  const summary = (await tpage.textContent('#trainee-intake-body')).replace(/\s+/g, ' ');
  check('trainer card: the questionnaire by blocks', ['Основное и цели', 'Здоровье', 'Опыт и возможности', '64 кг', 'Форма', '3 тренировки'].every((t) => summary.includes(t)), summary.slice(0, 200));
  if (shotDir) await tpage.screenshot({ path: path.join(shotDir, 'live-trainee-flags-1280.png'), fullPage: true });
  check('trainer: no page errors', terrors.length === 0, terrors.join('; '));
  await tctx.close();
} catch (err) {
  check('scenario ran to the end', false, err?.message || String(err));
  if (page) {
    const state = await page.evaluate(() => ({
      url: location.href.replace(/invite=[0-9a-f]+/, 'invite=<token>'),
      auth: document.getElementById('dba-auth')?.dataset.state, authText: document.getElementById('dba-auth')?.textContent?.trim(),
      h1: document.querySelector('#app h1')?.textContent, inviteError: document.getElementById('invite-error')?.textContent,
      app: document.getElementById('app')?.textContent?.replace(/\s+/g, ' ').slice(0, 300),
    })).catch((e) => ({ evaluateFailed: String(e) }));
    console.log('page state:', JSON.stringify(state));
    console.log('console errors:', consoleErrors.slice(0, 10).join(' | ') || 'none');
    if (shotDir) await page.screenshot({ path: path.join(shotDir, 'live-failure.png'), fullPage: true }).catch(() => {});
  }
} finally {
  await browser.close();
  if (!clientId) {
    const r = await fetch(`${url}/auth/v1/admin/users?per_page=200`, { headers: adminHeaders }).then((x) => x.json()).catch(() => null);
    clientId = r?.users?.find((u) => u.email === clientEmail)?.id ?? null;
  }
  for (const [label, id] of [['trainer', trainerId], ['client', clientId]]) {
    if (!id) continue;
    const del = await fetch(`${url}/auth/v1/admin/users/${id}`, { method: 'DELETE', headers: adminHeaders });
    check(`test ${label} deleted`, del.ok);
  }
}
const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
