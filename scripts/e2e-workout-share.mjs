// DBA-M09 правка 2(в) (owner-approved 2026-12-18) on the DEPLOYED site: «Показать тренеру».
//   The client opens their own workout -> «Показать тренеру» -> the direct thread with the
//   trainer holds a workout card -> the trainer opens the card: the workout, read-only,
//   «создал сам» -> the trainer answers in the same thread -> the client sees the answer.
//   The database refuses sharing a trainer's workout and a trainer attaching the workout.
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
import { createMySession } from '../js/supabase/session-editor.js';
import { listMessages } from '../js/supabase/voice-chat.js';
import { shareWorkoutWithTrainer } from '../js/supabase/workout-share.js';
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
const trainerEmail = `dba-e2e-test+share-trainer-${run}@example.com`;
const clientEmail = `dba-e2e-test+share-client-${run}@example.com`;
const OWN_TITLE = 'Показываю тренеру (share e2e)';
const REPLY = 'Отлично, в следующий раз +2,5 кг (e2e)';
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
const hashIs = (page, re) => page.waitForFunction((src) => new RegExp(src).test(location.hash), re.source, { timeout: 30000 });

const browser = await chromium.launch();
let page = null;
const diag = [];
const watch = (p) => {
  p.on('console', (m) => { if (['error', 'warning'].includes(m.type())) diag.push(`console.${m.type()}: ${m.text().slice(0, 200)}`); });
  p.on('pageerror', (e) => diag.push(`pageerror: ${String(e?.stack || e).slice(0, 400)}`));
  p.on('response', (r) => { if (r.status() >= 400) diag.push(`http ${r.status()}: ${r.url().replace(/\?.*/, '')}`); });
};
try {
  const trainerId = await createUser(trainerEmail, 'trainer', 'E2E Тренер Показа');
  await verifyTestTrainer(url, adminHeaders, trainerId); // round 3 stage 1: new trainers start unverified
  const clientId = await createUser(clientEmail, 'client', 'E2E Клиент Показа');
  check('temporary trainer and client created', true);
  let api = sb();
  await signIn(api, { email: trainerEmail, password });
  const link = await requestTrainerClient(api, { trainerId, clientId });
  await signOut(api);
  const clientApi = sb();
  await signIn(clientApi, { email: clientEmail, password });
  await respondTrainerClient(clientApi, link.id, true);
  const trainerApi = sb();
  await signIn(trainerApi, { email: trainerEmail, password });
  const [exA] = (await listExercises(clientApi, '', { limit: 20 })).filter((e) => e.name && !e.owner_id);
  const own = await createMySession(clientApi, { title: OWN_TITLE, scheduledOn: day(0), exercises: [{ name: exA.name, exerciseId: exA.id, sets: '2', reps: '10', weight: '20' }] });
  const ownId = own.session_id;
  const template = await createWorkoutTemplate(trainerApi, { title: 'От тренера (share e2e)', exercises: [{ exercise_id: exA.id, target_sets: 1, target_reps: 5, target_weight_kg: 10 }] });
  const assignedId = await assignTemplate(trainerApi, { templateId: template.id, clientId, scheduledOn: day(1) });
  check('the client has an own workout and an assigned one', !!ownId && !!assignedId);

  // ---- the client shares it from a phone-sized browser
  const cctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  page = await cctx.newPage();
  watch(page);
  const cerrors = [];
  page.on('pageerror', (e) => cerrors.push(String(e)));
  await browserSignIn(page, clientEmail);
  await page.goto(`${base}#/client/sessions/${ownId}`);
  await page.waitForSelector('[data-own-share]:not([disabled])', { timeout: 30000 });
  check('client: own workout has an active «Показать тренеру»', (await page.textContent('[data-own-share]')).trim() === 'Показать тренеру');
  if (shotDir) await page.screenshot({ path: path.join(shotDir, 'live-share-button-390.png'), fullPage: true });
  await page.locator('[data-own-share]').tap();
  await hashIs(page, /^#\/chat\/[0-9a-f-]{36}$/);
  const convId = (await page.evaluate(() => location.hash)).split('/').pop();
  await page.waitForSelector(`.chat-workout-card[data-shared-workout="${ownId}"]`, { timeout: 30000 });
  const card = await page.textContent('.chat-workout-card');
  check('client: the trainer thread shows the card «Вы показали тренеру»', card.includes('Вы показали тренеру') && card.includes(OWN_TITLE)
    && await page.getAttribute('.chat-workout-card', 'href') === `#/client/sessions/${ownId}`, card.replace(/\s+/g, ' '));
  if (shotDir) await page.screenshot({ path: path.join(shotDir, 'live-share-chat-client-390.png'), fullPage: true });
  const rows = await listMessages(clientApi, convId, { limit: 10 });
  check('database: one text message with workout_session_id', rows.filter((m) => m.workout_session_id === ownId && m.kind === 'text').length === 1, JSON.stringify(rows.map((m) => [m.kind, m.workout_session_id])));

  // ---- refusals by the database
  let refused = '';
  try { await shareWorkoutWithTrainer(clientApi, { trainerId, detail: { id: assignedId, title: 'x', source: 'client' } }); } catch (e) { refused = e.message; }
  check('API: the trainer\'s assigned workout cannot be shared as «own»', /только свою тренировку/.test(refused), refused);
  const forged = await trainerApi.from('messages').insert({ conversation_id: convId, kind: 'text', body: 'x', workout_session_id: ownId }).select('id');
  check('API: the trainer cannot attach the client\'s workout to a message', !!forged.error, JSON.stringify(forged.error || forged.data));

  // ---- the trainer opens the card and answers
  const tctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const tpage = await tctx.newPage();
  watch(tpage);
  const terrors = [];
  tpage.on('pageerror', (e) => terrors.push(String(e)));
  await browserSignIn(tpage, trainerEmail);
  await tpage.goto(`${base}#/chat/${convId}`);
  await tpage.waitForSelector('.chat-workout-card', { timeout: 30000 });
  const tcard = await tpage.textContent('.chat-workout-card');
  check('trainer: the card «Клиент показал тренировку» in the thread', tcard.includes('Клиент показал тренировку') && tcard.includes(OWN_TITLE)
    && await tpage.getAttribute('.chat-workout-card', 'href') === `#/trainees/${clientId}/sessions/${ownId}`);
  if (shotDir) await tpage.screenshot({ path: path.join(shotDir, 'live-share-chat-trainer-1280.png'), fullPage: true });
  await tpage.locator('.chat-workout-card').click();
  await tpage.waitForSelector('.session-detail', { timeout: 30000 });
  check('trainer: the workout opens read-only, «создал сам»', (await tpage.textContent('.session-detail h1')).includes('создал сам')
    && (await tpage.textContent('.session-detail')).includes(exA.name) && await tpage.locator('[data-session-edit]').count() === 0);
  if (shotDir) await tpage.screenshot({ path: path.join(shotDir, 'live-share-trainer-view-1280.png'), fullPage: true });
  await tpage.goto(`${base}#/chat/${convId}`);
  await tpage.waitForSelector('#chat-text', { timeout: 30000 });
  await tpage.fill('#chat-text', REPLY);
  await tpage.getByRole('button', { name: 'Отправить', exact: true }).click();
  await tpage.waitForFunction((t) => document.getElementById('chat-messages')?.textContent.includes(t), REPLY, { timeout: 30000 });
  check('trainer: no page errors', terrors.length === 0, terrors.join(' | '));
  await tctx.close();

  // ---- the client sees the answer in the same thread
  await page.waitForFunction((t) => document.getElementById('chat-messages')?.textContent.includes(t), REPLY, { timeout: 30000 })
    .catch(async () => { await page.reload(); await page.waitForFunction((t) => document.getElementById('chat-messages')?.textContent.includes(t), REPLY, { timeout: 30000 }); });
  check('client: the trainer\'s answer arrived in the same thread', (await page.textContent('#chat-messages')).includes(REPLY));
  if (shotDir) await page.screenshot({ path: path.join(shotDir, 'live-share-answer-390.png'), fullPage: true });
  check('client: no page errors', cerrors.length === 0, cerrors.join(' | '));
  await cctx.close();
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
