// DBA-M06 task 3 (owner-approved 2026-12-17) on the DEPLOYED site, the owner's scenario:
//   the trainer opens the client card -> the questionnaire is collapsed (only the «Анкета»
//   row; a press opens it, another closes it) -> the upcoming workout opens by a press ->
//   «Редактировать тренировку» -> adds a catalogue exercise -> «Сохранить» -> the SAME
//   assigned session is updated (same id, no copy) -> the client opens it from their own
//   card and sees the added exercise.
// Temporary, pre-confirmed trainer and client (dba-e2e-test+…@example.com) are created with
// the admin key and deleted at the end; everything else uses the public key, like a browser.
//
// Env: DEPLOYED_URL, SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_ADMIN_KEY (masked, CI only);
//      SHOT_DIR (optional) for screenshots.
import { chromium } from 'playwright';
import { createClient } from '@supabase/supabase-js';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { createDbaClient } from '../js/supabase/client.js';
import { signIn, signOut } from '../js/supabase/auth.js';
import { requestTrainerClient, respondTrainerClient } from '../js/supabase/accounts.js';
import { saveMyIntake } from '../js/supabase/intake.js';
import { createWorkoutTemplate, listExercises } from '../js/supabase/workouts.js';
import { assignTemplate } from '../js/supabase/trainee-assign.js';
import { verifyTestTrainer } from './lib/e2e-invite-helpers.mjs';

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
const password = `E2e${randomBytes(18).toString('hex')}`; // random, never printed
const trainerEmail = `dba-e2e-test+edit-trainer-${run}@example.com`;
const clientEmail = `dba-e2e-test+edit-client-${run}@example.com`;
const CLIENT_NAME = 'E2E Клиент Правки';
const TITLE = 'TEST ARms day (e2e)';
const created = [];

async function createUser(email, role, name) {
  const res = await fetch(`${url}/auth/v1/admin/users`, {
    method: 'POST', headers: adminHeaders,
    body: JSON.stringify({ email, password, email_confirm: true, user_metadata: { account_role: role, full_name: name } }),
  });
  const body = await res.json();
  if (!body?.id) throw new Error(`cannot create a test user: ${JSON.stringify(body).slice(0, 200)}`);
  created.push(body.id);
  return body.id;
}
const sb = () => createDbaClient({
  createClient: (u, k) => createClient(u, k, { auth: { persistSession: false, autoRefreshToken: false } }),
  config: { url, anonKey },
});
async function browserSignIn(page, email) {
  await page.goto(`${base}account.html`);
  await page.waitForSelector('#status[data-state="signed-out"]', { timeout: 30000 });
  await page.fill('#signin-email', email);
  await page.fill('#signin-password', password);
  await page.click('#signin-btn');
  await page.waitForSelector('#status[data-state="signed-in"]', { timeout: 30000 });
}

const browser = await chromium.launch();
let page = null;
const diag = [];
const watch = (p) => {
  p.on('console', (m) => { if (['error', 'warning'].includes(m.type())) diag.push(`console.${m.type()}: ${m.text().slice(0, 200)}`); });
  p.on('pageerror', (e) => diag.push(`pageerror: ${String(e?.stack || e).slice(0, 400)}`));
  p.on('requestfailed', (r) => { if (!/\/rest\/v1\/exercises/.test(r.url())) diag.push(`requestfailed: ${r.url().replace(/\?.*/, '')} ${r.failure()?.errorText}`); });
  p.on('response', (r) => { if (r.status() >= 400) diag.push(`http ${r.status()}: ${r.url().replace(/\?.*/, '')}`); });
};
try {
  const trainerId = await createUser(trainerEmail, 'trainer', 'E2E Тренер Правки');
  await verifyTestTrainer(url, adminHeaders, trainerId); // round 3 stage 1: new trainers start unverified
  const clientId = await createUser(clientEmail, 'client', CLIENT_NAME);
  check('temporary trainer and client created', true);

  // Link, questionnaire, a template of two catalogue exercises, assignment (API, like the app).
  let api = sb();
  await signIn(api, { email: trainerEmail, password });
  const link = await requestTrainerClient(api, { trainerId, clientId });
  await signOut(api);
  api = sb();
  await signIn(api, { email: clientEmail, password });
  await respondTrainerClient(api, link.id, true);
  await saveMyIntake(api, { goal_code: 'muscle_gain', workouts_per_week: 3, weight_kg: 70, height_cm: 175, birth_date: '1995-05-05', injuries: 'Колено (e2e)' });
  await signOut(api);
  const trainerApi = sb();
  await signIn(trainerApi, { email: trainerEmail, password });
  const exercises = (await listExercises(trainerApi, '', { limit: 40 })).filter((e) => e.name && e.name.length <= 60);
  const [exA, exB, exC] = exercises;
  check('three catalogue exercises available', !!exC, exercises.slice(0, 3).map((e) => e.name).join('; '));
  const template = await createWorkoutTemplate(trainerApi, {
    title: TITLE,
    exercises: [
      { exercise_id: exA.id, target_sets: 3, target_reps: 10, target_weight_kg: 30 },
      { exercise_id: exB.id, target_sets: 3, target_reps: 12, target_weight_kg: 20 },
    ],
  });
  const day = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
  const sessionId = await assignTemplate(trainerApi, { templateId: template.id, clientId, scheduledOn: day });
  check('workout assigned to the client', !!sessionId);
  const clientApi = sb();
  await signIn(clientApi, { email: clientEmail, password });
  const countSessions = async () => (await clientApi.from('workout_sessions').select('id').eq('client_id', clientId)).data?.length ?? -1;
  const before = await countSessions();

  // ---- the trainer in a real browser
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  page = await ctx.newPage();
  watch(page);
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await browserSignIn(page, trainerEmail);
  await page.goto(`${base}#/trainees/${clientId}`);
  await page.waitForSelector('[data-intake-fold]', { timeout: 30000 });
  await page.waitForFunction(() => !document.querySelector('[data-intake-fold]')?.textContent.includes('загрузка'), null, { timeout: 30000 });
  const fold = page.locator('[data-intake-fold]');
  check('card: the questionnaire is collapsed — only the «Анкета» row', await fold.getAttribute('aria-expanded') === 'false'
    // since v1.3.0 (правка 3) the injury is shown on purpose in «Красные флаги здоровья» at the top of the
    // card; the collapsed questionnaire itself shows nothing of it
    && await page.locator('#trainee-intake-body').isHidden() && !(await fold.textContent()).includes('Колено (e2e)')
    && (await page.textContent('.red-flags')).includes('Колено (e2e)'),
    (await fold.textContent()).replace(/\s+/g, ' ').trim());
  await page.waitForSelector(`[data-session-row="${sessionId}"]`, { timeout: 30000 });
  if (shotDir) await page.screenshot({ path: path.join(shotDir, 'live-session-card-1280.png'), fullPage: true });
  await fold.click();
  check('a press opens the questionnaire', await page.locator('[data-intake-fold]').getAttribute('aria-expanded') === 'true'
    && (await page.textContent('#trainee-intake-body')).includes('Колено (e2e)'));
  await page.locator('[data-intake-fold]').click();
  check('a second press collapses it', await page.locator('[data-intake-fold]').getAttribute('aria-expanded') === 'false' && await page.locator('#trainee-intake-body').isHidden());

  const row = page.locator(`[data-session-row="${sessionId}"]`);
  check('the upcoming workout is a button-row', (await row.textContent()).includes(TITLE) && (await row.textContent()).includes('запланирована'));
  await row.click();
  await page.waitForSelector('.session-detail', { timeout: 30000 });
  const view = await page.textContent('.session-detail');
  check('the workout opens: exercises, sets × reps · weight', view.includes(exA.name) && view.includes('3 × 10 · 30 кг') && view.includes(exB.name) && view.includes('3 × 12 · 20 кг'), view.replace(/\s+/g, ' ').slice(0, 200));
  if (shotDir) await page.screenshot({ path: path.join(shotDir, 'live-session-view-1280.png'), fullPage: true });

  await page.getByRole('button', { name: 'Редактировать тренировку' }).click();
  await page.waitForSelector('.exBlock', { timeout: 20000 });
  check('the full editor opens right there', await page.locator('.exBlock').count() === 2 && page.url().includes(`/sessions/${sessionId}`));
  await page.getByRole('button', { name: '＋ Добавить упражнение' }).click();
  const input = page.locator('[data-ex-index="2"]');
  await input.click();
  await input.pressSequentially(exC.name.slice(0, Math.min(exC.name.length, 24)), { delay: 20 });
  await page.locator('.dba-ac-opt', { hasText: exC.name }).first().click({ timeout: 20000 });
  await page.waitForFunction((n) => document.querySelector('[data-ex-index="2"]')?.value === n, exC.name, { timeout: 20000 });
  const block = page.locator('.exBlock').nth(2);
  await block.locator('[data-ex-field="sets"]').fill('4');
  await block.getByLabel('Повторения').fill('12');
  await block.getByLabel('Вес').fill('14 кг');
  // DBA-M05 правка 3(в): the per-exercise «Рекомендация» for the client.
  await block.getByLabel('Рекомендация клиенту').fill('Локти прижаты, без рывков');
  if (shotDir) await page.screenshot({ path: path.join(shotDir, 'live-session-editor-1280.png'), fullPage: true });
  await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await page.waitForFunction((n) => document.querySelector('.session-detail')?.textContent.includes(n), exC.name, { timeout: 30000 });
  const after = await page.textContent('.session-detail');
  check('saved: the opened workout shows the added exercise', after.includes(exC.name) && after.includes('4 × 12 · 14 кг'), after.replace(/\s+/g, ' ').slice(0, 240));
  if (shotDir) await page.screenshot({ path: path.join(shotDir, 'live-session-saved-1280.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  if (shotDir) await page.screenshot({ path: path.join(shotDir, 'live-session-saved-390.png'), fullPage: true });
  check('trainer: no page errors', errors.length === 0, errors.join(' | '));
  await ctx.close();

  // ---- database: the SAME session, no copy
  const rows = (await clientApi.from('session_exercises').select('name, position, recommendation, session_sets(set_number)').eq('session_id', sessionId)).data || [];
  rows.sort((a, b) => a.position - b.position);
  check('same session id now has 3 exercises (2 -> 3)', rows.length === 3 && rows[2].name === exC.name && rows[2].session_sets.length === 4,
    rows.map((r) => `${r.position}:${r.name}×${r.session_sets.length}`).join(' | '));
  check('recommendation saved on the added exercise only', rows[2]?.recommendation === 'Локти прижаты, без рывков' && !rows[0]?.recommendation, rows[2]?.recommendation);
  check('no copy: the client has the same number of sessions', await countSessions() === before, `${before}`);

  // ---- the client in a real browser
  const cctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  page = await cctx.newPage();
  watch(page);
  const cerrors = [];
  page.on('pageerror', (e) => cerrors.push(String(e)));
  await browserSignIn(page, clientEmail);
  await page.goto(`${base}#/client`);
  await page.waitForSelector(`[data-session-row="${sessionId}"]`, { timeout: 30000 });
  await page.locator(`[data-session-row="${sessionId}"]`).click();
  await page.waitForSelector('.session-detail', { timeout: 30000 });
  const mine = await page.textContent('.session-detail');
  check('client: own card opens the same workout with the added exercise', page.url().endsWith(`#/client/sessions/${sessionId}`)
    && mine.includes(exC.name) && mine.includes('4 × 12 · 14 кг') && !(await page.locator('[data-session-edit]').count()), mine.replace(/\s+/g, ' ').slice(0, 240));
  // правка 3: every exercise is a button; the recommendation is on the exercise's own screen.
  check('client: the added exercise is marked «есть рекомендация тренера»', mine.includes('есть рекомендация тренера'));
  await page.locator('[data-session-ex-open]').nth(2).tap();
  await page.waitForSelector('[data-session-exercise]', { timeout: 30000 });
  check('client sees the trainer\'s recommendation on the exercise screen', (await page.textContent('[data-session-exercise]')).includes('Рекомендация тренера: Локти прижаты, без рывков'));
  if (shotDir) await page.screenshot({ path: path.join(shotDir, 'live-session-client-390.png'), fullPage: true });
  check('client: no page errors', cerrors.length === 0, cerrors.join(' | '));
  await cctx.close();
} catch (err) {
  check('scenario ran to the end', false, String(err?.message || err).split('\n')[0]);
  if (page) {
    const state = await page.evaluate(() => ({ hash: location.hash, h1: document.querySelector('#app h1')?.textContent,
      /* global user, trainerData */
      user: typeof user === 'undefined' ? 'undef' : user && { role: user.role },
      trainerData: typeof trainerData === 'undefined' ? 'undef' : { status: trainerData.status, clients: trainerData.clients.length, error: trainerData.error },
      auth: document.getElementById('dba-auth')?.dataset.state,
      app: document.getElementById('app')?.textContent?.replace(/\s+/g, ' ').slice(0, 300) })).catch((e) => ({ evaluateFailed: String(e) }));
    console.log('page state:', JSON.stringify(state));
    console.log('diagnostics:', diag.slice(-15).join(' | ') || 'none');
    if (shotDir) await page.screenshot({ path: path.join(shotDir, 'live-failure.png'), fullPage: true }).catch(() => {});
  }
} finally {
  await browser.close();
  for (const id of created) {
    const del = await fetch(`${url}/auth/v1/admin/users/${id}`, { method: 'DELETE', headers: adminHeaders }).catch(() => null);
    check('temporary user deleted', !!del?.ok);
  }
}
const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
