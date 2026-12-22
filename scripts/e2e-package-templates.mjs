// Раунд 5 (DBA-M16, v1.25.0, флаг packageTemplates) on the DEPLOYED site and the hosted project — «Мои тренировки»
// и «Мои пакеты» в базе: save_workout_template creates and replaces a workout (catalogue exercises only); the
// package templates (repeats, sessions, term, active switch, duplicate «(копия)») are seen and changed only by
// their trainer — another trainer, a client and anon are refused. In the browser the trainer sees both lists from
// the database, edits a workout, creates a package with a repeat and a term, and moves a prototype workout with
// «Перенести из этого браузера»; on a phone the packages fit the screen.
// Temporary users are created and deleted with the admin key; everything the app does uses the public key.
// No e-mail is sent (…@example.com).
//
// Env: DEPLOYED_URL, SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_ADMIN_KEY (masked, CI only); SHOT_DIR (optional).
import { chromium } from 'playwright';
import { createClient } from '@supabase/supabase-js';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { createDbaClient } from '../js/supabase/client.js';
import { signIn } from '../js/supabase/auth.js';
import { listExercises } from '../js/supabase/workouts.js';
import { listWorkouts, saveWorkout, listPackages, savePackage, setPackageActive, duplicatePackage } from '../js/supabase/package-templates.js';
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
const trainerEmail = `dba-e2e-test+ci-trainer-${run}@example.com`;
const clientEmail = `dba-e2e-test+ci-client-${run}@example.com`;
const otherEmail = `dba-e2e-test+ci-other-${run}@example.com`;
const created = [];
const outcome = (p) => p.then(() => 'allowed', (e) => e?.cause?.code || e?.code || String(e?.message || e).slice(0, 80));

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
  p.on('console', (m) => { if (m.type() === 'error') diag.push(`console.error: ${m.text().slice(0, 200)}`); });
  p.on('pageerror', (e) => diag.push(`pageerror: ${String(e?.stack || e).slice(0, 400)}`));
};
try {
  const trainerId = await createUser(trainerEmail, 'trainer', 'Тренер Пакетов');
  await verifyTestTrainer(url, adminHeaders, trainerId);
  await createUser(clientEmail, 'client', 'Клиент Пакетов');
  const otherId = await createUser(otherEmail, 'trainer', 'Другой Тренер');
  await verifyTestTrainer(url, adminHeaders, otherId);
  const trainerApi = sb();
  await signIn(trainerApi, { email: trainerEmail, password });
  const clientApi = sb();
  await signIn(clientApi, { email: clientEmail, password });
  const otherApi = sb();
  await signIn(otherApi, { email: otherEmail, password });
  const [exA, exB] = (await listExercises(trainerApi, '', { limit: 40 })).filter((e) => !e.owner_id && e.name && e.name.length <= 60);

  // ---- the server: «Мои тренировки»
  const w1 = await saveWorkout(trainerApi, { title: 'Пакеты e2e: ноги', exercises: [{ name: exA.name, exerciseId: exA.id, sets: '4', reps: '8', weight: '40 кг', note: '' }] });
  const same = await saveWorkout(trainerApi, { id: w1, title: 'Пакеты e2e: ноги', exercises: [
    { name: exA.name, exerciseId: exA.id, sets: '5', reps: '5', weight: '', note: '' }, { name: exB.name, exerciseId: exB.id, sets: '3', reps: '12', weight: '', note: '' }] });
  const mine = (await listWorkouts(trainerApi)).find((w) => w.id === w1);
  check('a workout is saved and replaced by id, exercises in order, from the catalogue', same === w1 && mine?.exercises.length === 2
    && mine.exercises[0].exerciseId === exA.id && mine.exercises[0].sets === '5' && mine.exercises[1].exerciseId === exB.id, JSON.stringify(mine?.exercises.map((e) => e.sets)));
  check('another trainer cannot change the workout', await outcome(saveWorkout(otherApi, { id: w1, title: 'x', exercises: [{ name: exA.name, exerciseId: exA.id, sets: '1' }] })) === '42501');
  check('a client cannot save a workout', await outcome(saveWorkout(clientApi, { title: 'x', exercises: [{ name: exA.name, exerciseId: exA.id, sets: '1' }] })) === '42501');
  const otherW = await saveWorkout(otherApi, { title: 'Чужая e2e', exercises: [{ name: exA.name, exerciseId: exA.id, sets: '1' }] });

  // ---- the server: «Мои пакеты»
  const p1 = await savePackage(trainerApi, { name: 'Пакеты e2e: две недели', workoutIds: [w1, w1], validDays: 14 });
  let pk = (await listPackages(trainerApi))?.find((p) => p.id === p1);
  check('a package keeps the repeat, sessions default to the workouts, the term', pk?.workoutIds.join() === [w1, w1].join() && pk.sessionsTotal === 2 && pk.validDays === 14 && pk.active,
    JSON.stringify(pk && { n: pk.workoutIds.length, s: pk.sessionsTotal, d: pk.validDays }));
  check('another trainer\'s workout cannot go into the package', await outcome(savePackage(trainerApi, { name: 'x', workoutIds: [otherW] })) === '42501');
  check('another trainer sees no packages of the trainer', (await listPackages(otherApi))?.length === 0);
  check('another trainer cannot change, switch off or duplicate it', await outcome(savePackage(otherApi, { id: p1, name: 'x', workoutIds: [otherW] })) === '42501'
    && await outcome(setPackageActive(otherApi, p1, false)) === '42501' && await outcome(duplicatePackage(otherApi, p1)) === '42501');
  check('a client sees no package templates and cannot make one', (await listPackages(clientApi))?.length === 0
    && await outcome(savePackage(clientApi, { name: 'x', workoutIds: [w1] })) === '42501');
  const anon = createClient(url, anonKey, { auth: { persistSession: false } });
  const anonRead = await anon.from('package_templates').select('id');
  check('anon cannot read package templates', !!anonRead.error, anonRead.error?.code || 'read');
  check('the trainer switches it off and on', await setPackageActive(trainerApi, p1, false) === false && await setPackageActive(trainerApi, p1, true) === true);
  const copy = await duplicatePackage(trainerApi, p1);
  pk = (await listPackages(trainerApi))?.find((p) => p.id === copy);
  check('duplicate: «(копия)» with the same workouts and term', pk?.name === 'Пакеты e2e: две недели (копия)' && pk.workoutIds.length === 2 && pk.validDays === 14);
  const bad = await outcome(savePackage(trainerApi, { name: 'x', workoutIds: [w1], sessionsTotal: 501 }));
  check('more than 500 sessions are refused', bad === '22023', bad);

  // ---- the trainer in the browser (wide screen)
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  page = await ctx.newPage();
  watch(page);
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await browserSignIn(page, trainerEmail);
  await page.goto(`${base}#/workouts`);
  await page.waitForSelector('.workoutItem', { timeout: 30000 });
  const wl = await page.textContent('#app');
  check('browser: «Мои тренировки» are the database ones', wl.includes('Пакеты e2e: ноги') && !wl.includes('Тренировка ног'));
  await page.locator('.workoutItem', { hasText: 'Пакеты e2e: ноги' }).click();
  await page.waitForFunction((id) => location.hash === `#/workouts/${id}`, w1, { timeout: 30000 });
  await page.fill('input[oninput*="updDraftTitle"]', 'Пакеты e2e: ноги v2');
  await page.getByRole('button', { name: 'Сохранить изменения' }).click();
  await page.waitForFunction(() => location.hash === '#/workouts', null, { timeout: 30000 });
  check('browser: editing a workout saves it in the database', (await listWorkouts(trainerApi)).find((w) => w.id === w1)?.title === 'Пакеты e2e: ноги v2');
  await page.goto(`${base}#/packages`);
  await page.waitForSelector(`[data-pkg="${p1}"]`, { timeout: 30000 });
  check('browser: the package tile shows «2 занятия · 14 дней»', (await page.textContent(`[data-pkg="${p1}"]`)).includes('2 занятия · 14 дней'));
  if (shotDir) await page.screenshot({ path: path.join(shotDir, 'package-templates-1280.png'), fullPage: true });
  await page.goto(`${base}#/packages/new`);
  await page.waitForSelector(`#pt_${w1}`, { timeout: 30000 });
  await page.fill('#pkgNewName', 'Пакеты e2e: из браузера');
  await page.fill(`#pt_${w1}`, '3');
  await page.fill('#pkgNewSessions', '6');
  await page.fill('#pkgNewDays', '21');
  await page.getByRole('button', { name: 'Создать пакет' }).click();
  await page.waitForSelector('[data-pkg-terms]', { timeout: 30000 });
  pk = (await listPackages(trainerApi))?.find((p) => p.name === 'Пакеты e2e: из браузера');
  check('browser: a new package — 3 repeats, 6 sessions, 21 days', pk?.workoutIds.length === 3 && pk.sessionsTotal === 6 && pk.validDays === 21);
  // «Перенести из этого браузера»: one prototype workout with a catalogue exercise (the seed ones are hand-typed).
  await page.goto(`${base}#/packages`);
  await page.waitForSelector(`[data-pkg="${p1}"]`, { timeout: 30000 });
  await page.evaluate((ex) => {
    /* global S, save, render */
    S.trainerWorkouts.unshift({ id: 'tw-e2e', title: 'Пакеты e2e: из прототипа', exercises: [{ name: ex.name, exerciseId: ex.id, sets: '3', reps: '10', weight: '', note: '' }] });
    save(); render();
  }, { id: exA.id, name: exA.name });
  await page.waitForSelector('[data-tpl-import] button', { timeout: 30000 });
  await page.click('[data-tpl-import] button');
  await page.waitForSelector('[data-tpl-import-result]', { timeout: 30000 });
  const msg = await page.textContent('[data-tpl-import-result]');
  check('browser: «Перенести» moves the catalogue workout, lists the rest', msg.includes('Перенесено: 1 тренировка') && msg.includes('«Тренировка ног»')
    && (await listWorkouts(trainerApi)).some((w) => w.title === 'Пакеты e2e: из прототипа'), msg.slice(0, 160));
  check('browser: no page errors', errors.length === 0, errors.join('; ').slice(0, 300));
  await ctx.close();

  // ---- on a phone
  const pctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  page = await pctx.newPage();
  watch(page);
  const perrors = [];
  page.on('pageerror', (e) => perrors.push(String(e)));
  await browserSignIn(page, trainerEmail);
  await page.goto(`${base}#/packages/${copy}`);
  await page.waitForSelector('[data-pkg-terms]', { timeout: 30000 });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
  check('phone: the package card fits the screen', !overflow && (await page.textContent('#app')).includes('(копия)'));
  if (shotDir) await page.screenshot({ path: path.join(shotDir, 'package-templates-390.png'), fullPage: true });
  check('phone: no page errors', perrors.length === 0, perrors.join('; ').slice(0, 300));
  await pctx.close();
  page = null;
} catch (err) {
  check('scenario ran to the end', false, String(err?.message || err).split('\n')[0]);
  if (page) {
    const state = await page.evaluate(() => ({ hash: location.hash, h1: document.querySelector('#app h1')?.textContent || '' })).catch((e) => ({ evaluateFailed: String(e) }));
    console.log('page state:', JSON.stringify(state));
    if (shotDir) await page.screenshot({ path: path.join(shotDir, 'live-failure.png'), fullPage: true }).catch(() => {});
  }
  console.log('diagnostics:', diag.slice(-15).join(' | ') || 'none');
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
