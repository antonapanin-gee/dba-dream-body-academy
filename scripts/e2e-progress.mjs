// DBA-M08 раунд 2 on the DEPLOYED site — the client card «Прогресс»:
//   правка 2: the week strip and the tonnage chart have the CURRENT week in the middle (5 back,
//   5 ahead; future weeks show the plan), bars under their weeks; on a phone the strip opens
//   scrolled to the current week.
//   правка 1: «Рабочие веса» is a list of the exercises the client actually performed (no
//   dropdown), freshest first, with the last execution (sets × weight), the trainer's plan and
//   the plan→fact delta, the last 3 executions; a tap opens the weight chart.
// Temporary, pre-confirmed trainer and client (dba-e2e-test+…@example.com): the trainer assigns
// two workouts (exercises A + B) on past dates, the client completes them through the API with
// real weights, then the trainer (1280 px) and the client (390 px) open the card in a browser.
// Both users are deleted at the end.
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
import { createWorkoutTemplate, listExercises, listSessions, logSet, completeSession } from '../js/supabase/workouts.js';
import { assignTemplate } from '../js/supabase/trainee-assign.js';
import { getTraineeProgress } from '../js/supabase/trainee-progress.js';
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

const runId = `${process.env.GITHUB_RUN_ID || Date.now()}-${randomBytes(3).toString('hex')}`;
const trainerEmail = `dba-e2e-test+progress-trainer-${runId}@example.com`;
const clientEmail = `dba-e2e-test+progress-client-${runId}@example.com`;
const password = `E2e${randomBytes(18).toString('hex')}`;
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

/** Complete a session: weight per exercise id (null = leave that exercise's sets undone). */
async function completeWith(api, clientId, sessionId, weightByExercise) {
  const session = (await listSessions(api, clientId)).find((s) => s.id === sessionId);
  for (const se of session.session_exercises) {
    const w = weightByExercise[se.exercise_id];
    if (w == null) continue;
    for (const set of se.session_sets) await logSet(api, { ...set, reps: set.target_reps ?? 10, weight_kg: w, is_completed: true });
  }
  await completeSession(api, sessionId, { perceivedEffort: 7 });
}


/** Week strip + tonnage in the page: 11 columns, current in the middle, bars aligned, centred. */
async function checkWeeks(page, who) {
  await page.waitForSelector('[data-wk-scroll]', { timeout: 30000 });
  const kinds = await page.locator('.wk-cell').evaluateAll((els) => els.map((e) => e.className.replace('wk-cell wk-', '')));
  check(`${who}: weeks — 11, the current one in the middle`, kinds.length === 11 && kinds.indexOf('current') === 5, kinds.join(','));
  check(`${who}: a future week shows «план»`, (await page.locator('.wk-cell.wk-future').allTextContents()).some((t) => t.includes('план')));
  const geo = await page.evaluate(() => {
    const grids = [...document.querySelectorAll('.wk-grid')];
    const lefts = grids.map((g) => [...g.children].map((c) => Math.round(c.getBoundingClientRect().left)));
    const centred = [...document.querySelectorAll('[data-wk-scroll]')].map((el) => {
      const cur = el.querySelector('[data-wk-current]').getBoundingClientRect(); const box = el.getBoundingClientRect();
      return Math.round(Math.abs((cur.left + cur.width / 2) - (box.left + box.width / 2)));
    });
    return { aligned: lefts.length === 2 && lefts[0].every((x, i) => Math.abs(x - lefts[1][i]) <= 1), centred };
  });
  check(`${who}: tonnage bars under their weeks`, geo.aligned);
  check(`${who}: the current week centred in both rows`, geo.centred.every((d) => d <= 40), geo.centred.join(','));
}

const browser = await chromium.launch();
const diag = [];
const watch = (p, errors) => {
  p.on('pageerror', (e) => { errors.push(String(e?.message || e)); diag.push(`pageerror: ${String(e).slice(0, 300)}`); });
  p.on('response', (r) => { if (r.status() >= 400) diag.push(`http ${r.status()}: ${r.url().replace(/\?.*/, '')}`); });
};
let page = null;
try {
  const trainerId = await createUser(trainerEmail, 'trainer', 'E2E Тренер Прогресса');
  await verifyTestTrainer(url, adminHeaders, trainerId); // round 3 stage 1: new trainers start unverified
  const clientId = await createUser(clientEmail, 'client', 'E2E Клиент Прогресса');
  check('temporary trainer and client created', true);

  const trainerApi = sb();
  await signIn(trainerApi, { email: trainerEmail, password });
  const link = await requestTrainerClient(trainerApi, { trainerId, clientId });
  const clientApi = sb();
  await signIn(clientApi, { email: clientEmail, password });
  await respondTrainerClient(clientApi, link.id, true);

  const exercises = (await listExercises(trainerApi, '', { limit: 40 })).filter((e) => e.name && e.name.length <= 40);
  const [exA, exB] = exercises;
  check('catalogue exercises available', !!exB, `${exA?.name}; ${exB?.name}`);
  const template = await createWorkoutTemplate(trainerApi, {
    title: `E2E прогресс ${runId}`,
    exercises: [{ exercise_id: exA.id, target_sets: 3, target_reps: 10, target_weight_kg: 50 },
                { exercise_id: exB.id, target_sets: 2, target_reps: 12, target_weight_kg: 20 }],
  });
  const s1 = await assignTemplate(trainerApi, { templateId: template.id, clientId, scheduledOn: day(-8) });
  const s2 = await assignTemplate(trainerApi, { templateId: template.id, clientId, scheduledOn: day(-1) });
  // Session 1: A 3×50, B 2×20. Session 2: A 3×55 (above the plan), B not done.
  await completeWith(clientApi, clientId, s1, { [exA.id]: 50, [exB.id]: 20 });
  await completeWith(clientApi, clientId, s2, { [exA.id]: 55 });
  check('two workouts completed by the client', true);
  const s3 = await assignTemplate(trainerApi, { templateId: template.id, clientId, scheduledOn: day(15) });
  check('a future workout assigned (+15 days)', !!s3);

  const progress = await getTraineeProgress(trainerApi, clientId);
  const ww = progress.working_weights.exercises;
  check('RPC: both performed exercises listed, freshest first', ww.length === 2 && ww[0].exercise_id === exA.id && ww[1].exercise_id === exB.id,
    ww.map((e) => `${e.name}@${e.last_on}`).join(', '));
  const a = ww[0] || {};
  check('RPC: A last = 3 × 55 kg on day −1, plan 3 × 50', a.last?.sets === 3 && Number(a.last?.weight_kg) === 55 && a.last_on === day(-1)
    && a.plan?.sets === 3 && Number(a.plan?.weight_kg) === 50, JSON.stringify({ last: a.last, plan: a.plan }));
  check('RPC: A history 55, 50 and 2 chart points', (a.history || []).map((h) => Number(h.weight_kg)).join(',') === '55,50' && (a.points || []).length === 2);
  const wk = progress.weeks;
  check('RPC: 11 weeks, the current one at index 5, 5 future', wk.length === 11 && wk[5]?.is_current === true && wk.filter((w) => w.is_future).length === 5);
  check('RPC: the future workout is planned in a future week', wk.some((w) => w.is_future && Number(w.scheduled) >= 1));
  await signOut(clientApi);
  await signOut(trainerApi);

  // ---- the trainer, desktop: the client card on the deployed site.
  const tctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  page = await tctx.newPage();
  const terrors = [];
  watch(page, terrors);
  await browserSignIn(page, trainerEmail);
  await page.goto(`${base}#/trainees/${clientId}`);
  await page.waitForSelector('.ww-list', { timeout: 30000 });
  await checkWeeks(page, 'trainer 1280');
  const order = await page.locator('.ww-item').evaluateAll((els) => els.map((e) => e.getAttribute('data-ww')));
  check('trainer 1280: «Рабочие веса» is a list, freshest first, no dropdown', order.join(',') === `${exA.id},${exB.id}`
    && await page.locator('.card:has(.ww-list) select').count() === 0, order.join(','));
  const blockA = (await page.textContent(`[data-ww="${exA.id}"]`)).replace(/\s+/g, ' ');
  check('trainer 1280: A block — last 3×55 кг, «план 3×50 · факт 3×55 ↑», two executions', blockA.includes('3×55 кг')
    && blockA.includes('план 3×50 · факт 3×55 ↑') && blockA.includes('· 55') && blockA.includes('· 50'), blockA);
  check('trainer 1280: B block — plan 2×20 = fact', (await page.textContent(`[data-ww="${exB.id}"]`)).includes('план 2×20 · факт 2×20 ='));
  await page.click(`[data-ww="${exA.id}"] .ww-head`);
  await page.waitForSelector(`[data-ww-chart="${exA.id}"] svg`, { timeout: 15000 });
  check('trainer 1280: tap opens the weight chart (50 → 55 кг)', (await page.textContent(`[data-ww-chart="${exA.id}"]`)).includes('50 кг → 55 кг'));
  if (shotDir) await page.screenshot({ path: path.join(shotDir, 'live-working-weights-trainer-1280.png'), fullPage: true });
  check('trainer: no page errors', terrors.length === 0, terrors.join(' | '));
  await tctx.close();

  // ---- the client, phone-sized: their own card shows the same list.
  const cctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  page = await cctx.newPage();
  const cerrors = [];
  watch(page, cerrors);
  await browserSignIn(page, clientEmail);
  await page.goto(`${base}#/client`);
  await page.waitForSelector('.ww-list', { timeout: 30000 });
  await checkWeeks(page, 'client 390');
  check('client 390: the same list on the own card', await page.locator('.ww-item').count() === 2);
  await page.tap(`[data-ww="${exB.id}"] .ww-head`);
  await page.waitForSelector(`[data-ww-chart="${exB.id}"]`, { timeout: 15000 });
  check('client 390: one execution → «График появится со второй тренировкой»', (await page.textContent(`[data-ww-chart="${exB.id}"]`)).includes('График появится'));
  check('client 390: no horizontal scroll', !(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)));
  if (shotDir) await page.screenshot({ path: path.join(shotDir, 'live-working-weights-client-390.png'), fullPage: true });
  check('client: no page errors', cerrors.length === 0, cerrors.join(' | '));
  await cctx.close();
} catch (err) {
  check('scenario ran to the end', false, String(err?.message || err).split('\n')[0]);
  if (page) {
    const state = await page.evaluate(() => ({ hash: location.hash, app: document.getElementById('app')?.textContent?.replace(/\s+/g, ' ').slice(0, 300) })).catch((e) => ({ evaluateFailed: String(e) }));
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
