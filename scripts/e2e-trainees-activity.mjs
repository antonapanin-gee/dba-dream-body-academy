// Раунд 4, этап 1 (пункт 5, owner-approved 2026-12-21) on the DEPLOYED site: «Мои подопечные» is
// sorted by the last activity (list_my_clients_activity, migration 20261221150000), every client
// shows «Активность: …», a client without activity for more than 7 days is marked «Неактивен N дн.»,
// a client linked long ago who never trained — «Нет активности»; a new client is not marked.
// Temporary, pre-confirmed trainer and clients (dba-e2e-test+…@example.com) are created with the
// admin key (which also moves dates into the past) and deleted at the end; everything the trainer
// and the clients do goes through the public key, like a browser.
//
// Env: DEPLOYED_URL, SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_ADMIN_KEY (masked, CI only);
//      SHOT_DIR (optional) for screenshots.
import { chromium } from 'playwright';
import { createClient } from '@supabase/supabase-js';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { createDbaClient } from '../js/supabase/client.js';
import { signIn } from '../js/supabase/auth.js';
import { requestTrainerClient, respondTrainerClient } from '../js/supabase/accounts.js';
import { createWorkoutTemplate, listExercises } from '../js/supabase/workouts.js';
import { assignTemplate } from '../js/supabase/trainee-assign.js';
import { getSessionDetail } from '../js/supabase/session-editor.js';
import { completeMySession, saveSetFact, startMySession } from '../js/supabase/session-run.js';
import { listMyClientsActivity } from '../js/supabase/trainee-activity.js';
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
const email = (who) => `dba-e2e-test+act-${who}-${run}@example.com`;
const NAMES = { a: 'E2E Активный Сегодня', b: 'E2E Пропал Давно', c: 'E2E Без Тренировок' };
const created = [];
const DAY = 86400000;
const ago = (days) => new Date(Date.now() - days * DAY).toISOString();

async function createUser(mail, role, name) {
  const res = await fetch(`${url}/auth/v1/admin/users`, {
    method: 'POST', headers: adminHeaders,
    body: JSON.stringify({ email: mail, password, email_confirm: true, user_metadata: { account_role: role, full_name: name } }),
  });
  const body = await res.json();
  if (!body?.id) throw new Error(`cannot create a test user: ${JSON.stringify(body).slice(0, 200)}`);
  created.push(body.id);
  return body.id;
}
/** Move a test row's dates into the past (admin key; only rows of this run's test users). */
async function adminPatch(table, filter, patch) {
  const res = await fetch(`${url}/rest/v1/${table}?${filter}`, { method: 'PATCH', headers: { ...adminHeaders, Prefer: 'return=minimal' }, body: JSON.stringify(patch) });
  if (!res.ok) throw new Error(`admin patch ${table}: ${res.status} ${(await res.text()).slice(0, 200)}`);
}
const sb = () => createDbaClient({
  createClient: (u, k) => createClient(u, k, { auth: { persistSession: false, autoRefreshToken: false } }),
  config: { url, anonKey },
});
async function apiAs(mail) { const api = sb(); await signIn(api, { email: mail, password }); return api; }
async function browserSignIn(page, mail) {
  await page.goto(`${base}account.html`);
  await page.waitForSelector('#status[data-state="signed-out"]', { timeout: 30000 });
  await page.fill('#signin-email', mail);
  await page.fill('#signin-password', password);
  await page.click('#signin-btn');
  await page.waitForSelector('#status[data-state="signed-in"]', { timeout: 30000 });
}
const day = (offset) => new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);

const browser = await chromium.launch();
const diag = [];
let page = null;
try {
  const trainerId = await createUser(email('trainer'), 'trainer', 'E2E Тренер Активности');
  await verifyTestTrainer(url, adminHeaders, trainerId);
  const ids = {};
  for (const k of ['a', 'b', 'c']) ids[k] = await createUser(email(k), 'client', NAMES[k]);
  check('temporary trainer and three clients created', true);

  const trainerApi = await apiAs(email('trainer'));
  const clientApi = {};
  for (const k of ['a', 'b', 'c']) {
    const link = await requestTrainerClient(trainerApi, { trainerId, clientId: ids[k] });
    clientApi[k] = await apiAs(email(k));
    await respondTrainerClient(clientApi[k], link.id, true);
  }
  const [ex] = (await listExercises(trainerApi, '', { limit: 20 })).filter((e) => e.name && e.name.length <= 60);
  const template = await createWorkoutTemplate(trainerApi, { title: 'TEST activity (e2e)', exercises: [{ exercise_id: ex.id, target_sets: 2, target_reps: 10, target_weight_kg: 20 }] });
  const sa = await assignTemplate(trainerApi, { templateId: template.id, clientId: ids.a, scheduledOn: day(0) });
  const sbId = await assignTemplate(trainerApi, { templateId: template.id, clientId: ids.b, scheduledOn: day(-12) });
  await assignTemplate(trainerApi, { templateId: template.id, clientId: ids.c, scheduledOn: day(2) }); // planned only = no activity

  // A trains today; B trained 12 days ago (dates moved back with the admin key); C's link is 10 days old.
  for (const [k, sid] of [['a', sa], ['b', sbId]]) {
    const d = await getSessionDetail(clientApi[k], sid);
    await startMySession(clientApi[k], d);
    await saveSetFact(clientApi[k], { setId: d.exercises[0].sets[0].id, reps: '10', weight: '20' });
    await completeMySession(clientApi[k], { sessionId: sid, energy: 4, fatigue: 3, nextLoad: 'same' });
  }
  const bSets = (await getSessionDetail(clientApi.b, sbId)).exercises[0].sets.map((s) => s.id);
  await adminPatch('workout_sessions', `id=eq.${sbId}`, { started_at: ago(12.05), completed_at: ago(12) });
  await adminPatch('session_sets', `id=in.(${bSets.join(',')})&is_completed=eq.true`, { completed_at: ago(12.02) });
  await adminPatch('trainer_clients', `trainer_id=eq.${trainerId}&client_id=eq.${ids.c}`, { started_at: ago(10) });

  // ---- API: one call, only the trainer's active clients, the right dates; a client gets nothing.
  const map = await listMyClientsActivity(trainerApi);
  const age = (v) => (v ? (Date.now() - Date.parse(v)) / DAY : null);
  check('API: three active clients with their last activity (A today, B 12 days ago, C none)', !!map && Object.keys(map).length === 3
    && age(map[ids.a]) < 0.1 && Math.abs(age(map[ids.b]) - 12) < 0.1 && map[ids.c] === null,
  JSON.stringify(Object.values(map || {}).map((v) => (v ? Math.round(age(v) * 10) / 10 : v))));
  const asClient = await listMyClientsActivity(clientApi.a);
  check('API: a client lists nobody', !!asClient && Object.keys(asClient).length === 0);

  // ---- the trainer's list on the deployed site, desktop and phone
  for (const [width, mobile] of [[1280, false], [390, true]]) {
    const ctx = await browser.newContext({ viewport: { width, height: 900 }, isMobile: mobile, hasTouch: mobile });
    page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('response', (r) => { if (r.status() >= 400) diag.push(`http ${r.status()}: ${r.url().replace(/\?.*/, '')}`); });
    await browserSignIn(page, email('trainer'));
    await page.goto(`${base}#/trainees`);
    await page.waitForSelector('[data-trainee-row] [data-activity]', { timeout: 30000 });
    const order = await page.$$eval('[data-trainee-row]', (els) => els.map((e) => e.getAttribute('data-trainee-row')));
    check(`${width}px: «Мои подопечные» sorted — A (today), B (12 days ago), C (no activity)`,
      order.join(',') === [ids.a, ids.b, ids.c].join(','), order.map((id) => Object.keys(ids).find((k) => ids[k] === id)).join(','));
    const row = async (k) => (await page.textContent(`[data-trainee-row="${ids[k]}"]`)).replace(/\s+/g, ' ');
    check(`${width}px: A — «Активность: сегодня», no mark`, (await row('a')).includes('Активность: сегодня')
      && !(await page.locator(`[data-trainee-row="${ids.a}"] [data-inactive-tag]`).count()));
    check(`${width}px: B — «Неактивен 12 дн.»`, (await row('b')).includes('Неактивен 12 дн.')
      && await page.getAttribute(`[data-trainee-row="${ids.b}"]`, 'data-inactive') === 'true', await row('b'));
    check(`${width}px: C — «Тренировок ещё не было» and «Нет активности» (linked 10 days ago)`,
      (await row('c')).includes('Тренировок ещё не было') && (await row('c')).includes('Нет активности'));
    check(`${width}px: summary «Неактивны больше 7 дней: 2»`, (await page.textContent('[data-inactive-summary]')).replace(/\s+/g, ' ').includes('Неактивны больше 7 дней: 2'));
    if (shotDir) await page.screenshot({ path: path.join(shotDir, `live-trainees-activity-${width}.png`), fullPage: true });
    check(`${width}px: no horizontal overflow, no page errors`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)
      && errors.length === 0, errors.join(' | '));
    await ctx.close();
  }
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
