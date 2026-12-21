// DBA-M06/M08/M12 правка 3 (owner-approved 2026-12-18) on the DEPLOYED site, the owner's scenario:
//   the trainer assigns a workout with a per-exercise «Рекомендация» -> the client opens it,
//   every exercise is a button -> the exercise screen shows the plan, the recommendation and
//   «В прошлый раз» (the fact of an earlier workout of the same exercise) -> the client types
//   the fact and ticks sets (saved at once; the rest timer starts) -> «Завершить тренировку» ->
//   questionnaire -> the trainer gets a live toast and a notification row, and sees the fact
//   and the answers in the opened workout; progress counts the finished workouts.
// Раунд 4, этап 1 (v1.16.0): RPE of a set and of the workout; «Было …» under every set; plan → fact
//   with ↑ / = per done set, on the exercise screen and in the trainer's opened workout.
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
import { createWorkoutTemplate, listExercises } from '../js/supabase/workouts.js';
import { assignTemplate } from '../js/supabase/trainee-assign.js';
import { getSessionDetail } from '../js/supabase/session-editor.js';
import { completeMySession, saveSetFact, startMySession } from '../js/supabase/session-run.js';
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
const trainerEmail = `dba-e2e-test+run-trainer-${run}@example.com`;
const clientEmail = `dba-e2e-test+run-client-${run}@example.com`;
const CLIENT_NAME = 'E2E Клиент Выполнения';
const TITLE = 'TEST ARms day (run e2e)';
const REC = 'Спина прямая, локти прижаты (e2e)';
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
const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);

const browser = await chromium.launch();
let page = null;
const diag = [];
const watch = (p) => {
  p.on('console', (m) => { if (['error', 'warning'].includes(m.type())) diag.push(`console.${m.type()}: ${m.text().slice(0, 200)}`); });
  p.on('pageerror', (e) => diag.push(`pageerror: ${String(e?.stack || e).slice(0, 400)}`));
  p.on('response', (r) => { if (r.status() >= 400) diag.push(`http ${r.status()}: ${r.url().replace(/\?.*/, '')}`); });
};
try {
  const trainerId = await createUser(trainerEmail, 'trainer', 'E2E Тренер Выполнения');
  await verifyTestTrainer(url, adminHeaders, trainerId); // round 3 stage 1: new trainers start unverified
  const clientId = await createUser(clientEmail, 'client', CLIENT_NAME);
  check('temporary trainer and client created', true);

  // Link and two assigned workouts of the same template (API, like the app).
  let api = sb();
  await signIn(api, { email: trainerEmail, password });
  const link = await requestTrainerClient(api, { trainerId, clientId });
  await signOut(api);
  const clientApi = sb();
  await signIn(clientApi, { email: clientEmail, password });
  await respondTrainerClient(clientApi, link.id, true);
  const trainerApi = sb();
  await signIn(trainerApi, { email: trainerEmail, password });
  const exercises = (await listExercises(trainerApi, '', { limit: 40 })).filter((e) => e.name && e.name.length <= 60);
  const [exA, exB] = exercises;
  check('two catalogue exercises available', !!exB, `${exA?.name}; ${exB?.name}`);
  const template = await createWorkoutTemplate(trainerApi, {
    title: TITLE,
    exercises: [
      { exercise_id: exA.id, target_sets: 3, target_reps: 10, target_weight_kg: 30, recommendation: REC },
      { exercise_id: exB.id, target_sets: 2, target_reps: 12, target_weight_kg: 20 },
    ],
  });
  const earlierId = await assignTemplate(trainerApi, { templateId: template.id, clientId, scheduledOn: day(-7) });
  const sessionId = await assignTemplate(trainerApi, { templateId: template.id, clientId, scheduledOn: day(0) });
  check('two workouts assigned (a week ago and today)', !!earlierId && !!sessionId);

  // ---- the earlier workout, done through the same service the screen uses: it becomes «В прошлый раз».
  const earlier = await getSessionDetail(clientApi, earlierId);
  check('the recommendation reached the client\'s workout', earlier.exercises[0].recommendation === REC, String(earlier.exercises[0].recommendation));
  await startMySession(clientApi, earlier);
  const [s1, s2] = earlier.exercises[0].sets;
  await saveSetFact(clientApi, { setId: s1.id, reps: '10', weight: '30', rpe: '8' });
  await saveSetFact(clientApi, { setId: s2.id, reps: '8', weight: '27,5', rpe: '9,5' });
  const done0 = await completeMySession(clientApi, { sessionId: earlierId, energy: 3, fatigue: 4, nextLoad: 'same', effort: '7' });
  check('API: the earlier workout finished with the questionnaire', done0?.completed_sets === 2, JSON.stringify(done0));
  const e0 = (await clientApi.from('workout_sessions').select('perceived_effort').eq('id', earlierId).single()).data;
  const e0sets = (await clientApi.from('session_sets').select('rpe').in('id', [s1.id, s2.id]).order('set_number')).data || [];
  check('API: RPE of the workout (7) and of the sets (8; 9,5) saved', e0?.perceived_effort === 7
    && e0sets.map((x) => Number(x.rpe)).join(',') === '8,9.5', JSON.stringify({ e0, e0sets }));
  let badRpe = '';
  try { await completeMySession(clientApi, { sessionId, energy: 3, fatigue: 3, nextLoad: 'same', effort: '11' }); } catch (e) { badRpe = e.message; }
  check('API: workout RPE 11 is refused before the call', /RPE/.test(badRpe), badRpe);
  let twice = '';
  try { await completeMySession(clientApi, { sessionId: earlierId, energy: 3, fatigue: 4, nextLoad: 'same' }); } catch (e) { twice = e.message; }
  check('API: a finished workout cannot be finished again', /уже завершена/.test(twice), twice);
  let foreign = '';
  try { await completeMySession(trainerApi, { sessionId, energy: 3, fatigue: 3, nextLoad: 'same' }); } catch (e) { foreign = e.message; }
  check('API: the trainer cannot finish for the client', /только клиент/.test(foreign), foreign);

  // ---- the trainer keeps the client card open: the live toast must arrive.
  const tctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const tpage = await tctx.newPage();
  watch(tpage);
  const terrors = [];
  tpage.on('pageerror', (e) => terrors.push(String(e)));
  await browserSignIn(tpage, trainerEmail);
  await tpage.goto(`${base}#/trainees/${clientId}`);
  await tpage.waitForSelector(`[data-session-row="${sessionId}"]`, { timeout: 30000 });
  await tpage.evaluate(() => {
    window.__toasts = [];
    const t = document.getElementById('toast');
    new MutationObserver(() => window.__toasts.push(t.textContent)).observe(t, { childList: true, characterData: true, subtree: true });
  });

  // ---- the client in a real phone-sized browser
  const cctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  page = await cctx.newPage();
  watch(page);
  const cerrors = [];
  page.on('pageerror', (e) => cerrors.push(String(e)));
  await browserSignIn(page, clientEmail);
  await page.goto(`${base}#/client`);
  await page.waitForSelector(`[data-session-row="${sessionId}"]`, { timeout: 30000 });
  await page.locator(`[data-session-row="${sessionId}"]`).click();
  await page.waitForSelector('.session-run [data-session-ex-open]', { timeout: 30000 });
  const links = page.locator('[data-session-ex-open]');
  check('client: both exercises are buttons on the workout screen', await links.count() === 2
    && (await page.textContent('.session-run')).includes('3 × 10 · 30 кг') && (await page.textContent('.session-run')).includes('есть рекомендация тренера'));
  if (shotDir) await page.screenshot({ path: path.join(shotDir, 'live-run-session-390.png'), fullPage: true });
  await links.first().tap();
  await page.waitForSelector('[data-session-exercise]', { timeout: 30000 });
  await page.waitForFunction(() => /27,5/.test(document.querySelector('[data-ex-last]')?.textContent || ''), null, { timeout: 30000 });
  const ex = await page.textContent('[data-session-exercise]');
  check('exercise screen: plan, recommendation', ex.includes(exA.name) && ex.includes('3 × 10 · 30 кг') && ex.includes(`Рекомендация тренера: ${REC}`), ex.replace(/\s+/g, ' ').slice(0, 240));
  check('exercise screen: «В прошлый раз» = the earlier fact 10 × 30, 8 × 27,5', ex.includes('В прошлый раз') && ex.includes('10 × 30 кг') && ex.includes('8 × 27,5 кг'));
  // раунд 4 (пункт 1): «Было …» under each set, with the RPE of the last time.
  await page.waitForFunction(() => /Было/.test(document.querySelector('[data-set-was="1"]')?.textContent || ''), null, { timeout: 30000 });
  const was = await page.evaluate(() => [1, 2, 3].map((n) => document.querySelector(`[data-set-was="${n}"]`)?.textContent ?? null));
  check('exercise screen: «Было 10 × 30 кг · RPE 8» / «Было 8 × 27,5 кг · RPE 9,5» under sets 1–2, nothing under set 3',
    was[0] === 'Было 10 × 30 кг · RPE 8' && was[1] === 'Было 8 × 27,5 кг · RPE 9,5' && was[2] === '', JSON.stringify(was));
  await page.locator('[data-rest-preset="60"]').tap();
  const [setA1, setA2] = (await getSessionDetail(clientApi, sessionId)).exercises[0].sets;
  check('exercise screen: an RPE choice per set', await page.locator('[data-set-rpe]').count() === 3);
  await page.selectOption(`[data-set-rpe="${setA1.id}"]`, '8');
  await page.fill(`[data-set-reps="${setA1.id}"]`, '11');
  await page.fill(`[data-set-weight="${setA1.id}"]`, '32,5');
  await page.locator(`[data-set-done="${setA1.id}"]`).tap();
  await page.waitForSelector('[data-set-row="1"][data-done="true"]', { timeout: 30000 });
  check('a ticked set starts the rest timer (60 s preset)', await page.getAttribute('[data-rest-timer]', 'data-running') === 'true'
    && /^(1:00|0:[0-5]\d)$/.test((await page.textContent('#rest-timer-value')).trim()), await page.textContent('#rest-timer-value'));
  await page.locator(`[data-set-done="${setA2.id}"]`).tap(); // nothing typed = as planned
  await page.waitForSelector('[data-set-row="2"][data-done="true"]', { timeout: 30000 });
  const cmp1 = await page.textContent('[data-set-row="1"] [data-set-compare]'), cmp2 = await page.textContent('[data-set-row="2"] [data-set-compare]');
  check('exercise screen: plan → fact per set «… → факт 11 × 32,5 кг ↑ · RPE 8» and «… 10 × 30 кг =»',
    cmp1 === 'план 10 × 30 кг → факт 11 × 32,5 кг ↑ · RPE 8' && cmp2 === 'план 10 × 30 кг → факт 10 × 30 кг =', `${cmp1} | ${cmp2}`);
  if (shotDir) await page.screenshot({ path: path.join(shotDir, 'live-run-exercise-390.png'), fullPage: true });
  await page.locator('[data-ex-next]').tap();
  await page.waitForFunction(() => /Упражнение 2 из 2/.test(document.querySelector('.ex-kicker')?.textContent || ''), null, { timeout: 30000 });
  await page.locator('[data-ex-finish]').tap();
  await page.waitForSelector('[data-session-finish]', { timeout: 30000 });
  check('back on the workout: «идёт сейчас», 2 of 5 sets', (await page.textContent('.session-run')).includes('идёт сейчас')
    && (await page.textContent('.session-run')).includes('Сделано подходов: 2 из 5'));
  await page.locator('[data-session-finish]').tap();
  await page.waitForSelector('#session-finish-form', { timeout: 30000 });
  await page.locator('[data-finish-scale="energy"] .finish-option', { hasText: '4' }).tap();
  await page.locator('[data-finish-scale="fatigue"] .finish-option', { hasText: '2' }).tap();
  await page.locator('[data-finish-scale="next"] .finish-option', { hasText: 'Тяжелее' }).tap();
  await page.locator('[data-finish-scale="effort"] .finish-option', { hasText: /^7$/ }).tap();
  await page.fill('#finish-notes', 'Последний подход тяжело (e2e)');
  if (shotDir) await page.screenshot({ path: path.join(shotDir, 'live-run-finish-390.png'), fullPage: true });
  await page.locator('[data-finish-submit]').tap();
  await page.waitForSelector('.session-run[data-status="completed"]', { timeout: 30000 });
  const fin = await page.textContent('.session-run');
  check('client: «выполнена» with their answers and the RPE 7 из 10', fin.includes('выполнена') && fin.includes('Ваш отзыв') && fin.includes('4 из 5') && fin.includes('Тяжелее')
    && fin.includes('Тяжесть (RPE)') && fin.includes('7 из 10'));
  await page.goto(`${base}#/client`);
  await page.waitForSelector(`[data-session-row="${sessionId}"]`, { timeout: 30000 });
  check('client: «Выполненные» shows «RPE 7» on the finished workout', (await page.textContent(`[data-session-row="${sessionId}"]`)).includes('RPE 7'));
  if (shotDir) await page.screenshot({ path: path.join(shotDir, 'live-run-done-390.png'), fullPage: true });
  check('client: no page errors', cerrors.length === 0, cerrors.join(' | '));
  await cctx.close();

  // ---- database
  const row = (await clientApi.from('workout_sessions').select('status, energy_level, fatigue_level, next_load, client_notes, completed_at, perceived_effort').eq('id', sessionId).single()).data;
  check('database: completed with the questionnaire and RPE 7', row?.status === 'completed' && row.energy_level === 4 && row.fatigue_level === 2 && row.perceived_effort === 7
    && row.next_load === 'harder' && row.client_notes === 'Последний подход тяжело (e2e)' && !!row.completed_at, JSON.stringify(row));
  const sets = (await clientApi.from('session_sets').select('id, reps, weight_kg, rpe, is_completed').in('id', [setA1.id, setA2.id])).data || [];
  const byId = Object.fromEntries(sets.map((x) => [x.id, x]));
  check('database: the typed fact (11 × 32,5, RPE 8) and the plan for an untyped set (10 × 30, no RPE)', byId[setA1.id]?.reps === 11 && Number(byId[setA1.id]?.weight_kg) === 32.5
    && Number(byId[setA1.id]?.rpe) === 8 && byId[setA2.id]?.reps === 10 && Number(byId[setA2.id]?.weight_kg) === 30 && byId[setA2.id]?.rpe === null, JSON.stringify(sets));
  const notes = (await trainerApi.from('notifications').select('kind, workout_session_id').eq('kind', 'workout_completed')).data || [];
  check('trainer: one «workout completed» notification per finished workout', notes.filter((n) => n.workout_session_id === sessionId).length === 1
    && notes.filter((n) => n.workout_session_id === earlierId).length === 1, JSON.stringify(notes));

  // ---- the trainer: live toast, then the opened workout with the fact and the answers
  await tpage.waitForFunction(() => (window.__toasts || []).some((t) => /выполнил тренировку/.test(t)), null, { timeout: 30000 }).catch(() => {});
  const toasts = await tpage.evaluate(() => window.__toasts || []);
  check('trainer: live toast «Клиент … выполнил тренировку «…»»', toasts.some((t) => t.includes(CLIENT_NAME) && t.includes(TITLE)), JSON.stringify(toasts));
  await tpage.goto(`${base}#/trainees/${clientId}/sessions/${sessionId}`);
  await tpage.waitForSelector('.session-detail [data-session-feedback]', { timeout: 30000 });
  const tv = await tpage.textContent('.session-detail');
  check('trainer: the opened workout shows plan → fact per set with RPE and the client\'s answers', tv.includes('план 10 × 30 кг → факт 11 × 32,5 кг ↑ · RPE 8')
    && tv.includes('план 10 × 30 кг → факт 10 × 30 кг =') && tv.includes('Отзыв клиента')
    && tv.includes('4 из 5') && tv.includes('Тяжелее') && tv.includes('Тяжесть (RPE)') && tv.includes('7 из 10') && tv.includes('Последний подход тяжело (e2e)'), tv.replace(/\s+/g, ' ').slice(0, 300));
  if (shotDir) await tpage.screenshot({ path: path.join(shotDir, 'live-run-trainer-1280.png'), fullPage: true });
  await tpage.goto(`${base}#/trainees/${clientId}`);
  await tpage.waitForSelector(`[data-session-row="${sessionId}"]`, { timeout: 30000 });
  check('trainer: the client card «Выполненные» shows «RPE 7»', (await tpage.textContent(`[data-session-row="${sessionId}"]`)).includes('RPE 7')
    && (await tpage.textContent(`[data-session-row="${earlierId}"]`)).includes('RPE 7'));
  const progress = (await trainerApi.rpc('get_trainee_progress', { p_client_id: clientId })).data;
  const completed = (progress?.weeks || []).reduce((n, w) => n + Number(w.completed || 0), 0);
  check('progress counts both finished workouts', completed >= 2, `completed=${completed}`);
  check('trainer: no page errors', terrors.length === 0, terrors.join(' | '));
  await tctx.close();
} catch (err) {
  check('scenario ran to the end', false, String(err?.message || err).split('\n')[0]);
  if (page) {
    const state = await page.evaluate(() => ({ hash: location.hash, app: document.getElementById('app')?.textContent?.replace(/\s+/g, ' ').slice(0, 300) }))
      .catch((e) => ({ evaluateFailed: String(e) }));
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
