// Раунд 4, этап 2, пункт 7 (DBA-M11 part 1, v1.24.0) on the DEPLOYED site and the hosted project — «Календарь»:
//   list_trainer_week gives the trainer's assigned workouts of active clients (another trainer of the same client
//   does not see them; a client is refused; a period over 42 days is refused); reschedule_assigned_session moves
//   only the day (only the assigning trainer; the client and a co-trainer are refused; the exercises stay). In the
//   browser the trainer opens «Календарь» from the menu, sees the week, filters a client, «＋» assigns on a day and
//   comes back to the calendar, «Перенести» moves the opened workout; on a phone the days are a list, today on top.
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
import { requestTrainerClient, respondTrainerClient } from '../js/supabase/accounts.js';
import { createWorkoutTemplate, listExercises } from '../js/supabase/workouts.js';
import { assignTemplate } from '../js/supabase/trainee-assign.js';
import { getSessionDetail } from '../js/supabase/session-editor.js';
import { listTrainerWeek, rescheduleSession, isoDay, isoWeek, weekDays } from '../js/supabase/trainer-week.js';
import { verifyTestTrainer } from './lib/e2e-invite-helpers.mjs';

process.env.TZ = 'UTC'; // the browser runs in UTC too, so «today» and the week are the same on both sides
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
const client2Email = `dba-e2e-test+ci-client2-${run}@example.com`;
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

const now = new Date();
const today = isoDay(now), week = isoWeek(now), days = weekDays(week);
const otherDay = days.find((d) => d !== today);
const addDay = days.find((d) => d !== today && d !== otherDay);
const moveTo = days.find((d) => ![today, otherDay, addDay].includes(d));
const spareDay = days.find((d) => ![today, otherDay, addDay, moveTo].includes(d));
const browser = await chromium.launch();
let page = null;
const diag = [];
const watch = (p) => {
  p.on('console', (m) => { if (['error'].includes(m.type())) diag.push(`console.${m.type()}: ${m.text().slice(0, 200)}`); });
  p.on('pageerror', (e) => diag.push(`pageerror: ${String(e?.stack || e).slice(0, 400)}`));
};
try {
  const trainerId = await createUser(trainerEmail, 'trainer', 'Тренер Календаря');
  await verifyTestTrainer(url, adminHeaders, trainerId);
  const clientId = await createUser(clientEmail, 'client', 'Анна Календарь');
  const client2Id = await createUser(client2Email, 'client', 'Борис Календарь');
  const otherId = await createUser(otherEmail, 'trainer', 'Другой Тренер');
  await verifyTestTrainer(url, adminHeaders, otherId);
  check('temporary trainer, two clients and another trainer created', true);
  const trainerApi = sb();
  await signIn(trainerApi, { email: trainerEmail, password });
  const clientApi = sb();
  await signIn(clientApi, { email: clientEmail, password });
  const client2Api = sb();
  await signIn(client2Api, { email: client2Email, password });
  const otherApi = sb();
  await signIn(otherApi, { email: otherEmail, password });
  await respondTrainerClient(clientApi, (await requestTrainerClient(trainerApi, { trainerId, clientId })).id, true);
  await respondTrainerClient(client2Api, (await requestTrainerClient(trainerApi, { trainerId, clientId: client2Id })).id, true);
  await respondTrainerClient(clientApi, (await requestTrainerClient(otherApi, { trainerId: otherId, clientId })).id, true);

  const [exA] = (await listExercises(trainerApi, '', { limit: 40 })).filter((e) => !e.owner_id && e.name && e.name.length <= 60);
  const template = await createWorkoutTemplate(trainerApi, { title: 'Календарь e2e', exercises: [{ exercise_id: exA.id, target_sets: 2, target_reps: 10 }] });
  const s1 = await assignTemplate(trainerApi, { templateId: template.id, clientId, scheduledOn: today });
  const s2 = await assignTemplate(trainerApi, { templateId: template.id, clientId: client2Id, scheduledOn: otherDay });
  const otherTpl = await createWorkoutTemplate(otherApi, { title: 'Чужая e2e', exercises: [{ exercise_id: exA.id, target_sets: 1, target_reps: 5 }] });
  const s3 = await assignTemplate(otherApi, { templateId: otherTpl.id, clientId, scheduledOn: today });

  // ---- the server
  const rows = await listTrainerWeek(trainerApi, days[0], days[6]);
  check('list_trainer_week: the trainer\'s two workouts of the week, with the client\'s name and status',
    rows?.length === 2 && rows.some((r) => r.id === s1 && r.client_name === 'Анна Календарь' && r.status === 'planned' && r.scheduled_on === today)
    && rows.some((r) => r.id === s2 && r.scheduled_on === otherDay), JSON.stringify(rows?.map((r) => [r.scheduled_on, r.status])));
  check('another trainer of the same client sees only their own workout', (await listTrainerWeek(otherApi, days[0], days[6]))?.map((r) => r.id).join() === s3);
  check('a client cannot call it (42501)', await outcome(listTrainerWeek(clientApi, days[0], days[6])) === '42501');
  check('a period over 42 days is refused (22023)', await outcome(listTrainerWeek(trainerApi, days[0], isoDay(now, 50))) === '22023');
  const before = await getSessionDetail(trainerApi, s2);
  const byClient = await outcome(rescheduleSession(clientApi, s1, moveTo));
  check('reschedule: the client is refused (42501)', byClient === '42501', byClient);
  const byOther = await outcome(rescheduleSession(otherApi, s1, moveTo));
  check('reschedule: a co-trainer of the same client is refused (42501)', byOther === '42501', byOther);
  check('reschedule: after both refusals the workout is still on its day', (await getSessionDetail(trainerApi, s1)).scheduled_on === today);
  await rescheduleSession(trainerApi, s2, spareDay);
  const after = await getSessionDetail(trainerApi, s2);
  check('reschedule: only the day changes, the exercises are not rewritten', after.scheduled_on === spareDay
    && after.exercises.map((e) => e.id).join() === before.exercises.map((e) => e.id).join() && after.title === before.title);
  await rescheduleSession(trainerApi, s2, otherDay);

  // ---- the trainer in the browser (wide screen)
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'UTC' });
  page = await ctx.newPage();
  watch(page);
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await browserSignIn(page, trainerEmail);
  await page.goto(`${base}#/trainees`);
  await page.waitForSelector('#nav a[href="#/calendar"]', { state: 'attached', timeout: 30000 });
  check('the menu has «Календарь»', true);
  await page.goto(`${base}#/calendar`);
  await page.waitForSelector(`[data-cal-item="${s1}"]`, { timeout: 30000 });
  check(`this week (${week}): 7 days, both workouts, no workout of another trainer`, await page.locator('[data-cal-day]').count() === 7
    && await page.locator(`[data-cal-day="${otherDay}"] [data-cal-item="${s2}"]`).count() === 1 && await page.locator(`[data-cal-item="${s3}"]`).count() === 0);
  check('7 columns in one row', await page.evaluate(() => { const s = [...document.querySelectorAll('[data-cal-day]')].map((e) => e.getBoundingClientRect().top); return Math.abs(s[0] - s[6]) < 2; }));
  if (shotDir) await page.screenshot({ path: path.join(shotDir, 'calendar-1280.png'), fullPage: true });
  await page.selectOption('[data-cal-client]', clientId);
  await page.waitForSelector(`[data-cal-add="${addDay}"]`, { timeout: 30000 });
  check('the client filter: only that client, «＋» on every day', await page.locator(`[data-cal-item="${s2}"]`).count() === 0 && await page.locator('[data-cal-add]').count() === 7);
  await page.click(`[data-cal-add="${addDay}"]`);
  await page.waitForSelector('#assignTpl', { timeout: 30000 });
  check('«＋» opens «Назначить тренировку» with that day', await page.inputValue('#assignDate') === addDay);
  await page.getByRole('button', { name: 'Назначить тренировку' }).click();
  await page.waitForFunction((w) => location.hash.startsWith(`#/calendar?week=${w}`), week, { timeout: 30000 });
  await page.waitForSelector(`[data-cal-day="${addDay}"] [data-cal-item]`, { timeout: 30000 });
  const assigned = (await trainerApi.from('workout_sessions').select('id').eq('client_id', clientId).eq('scheduled_on', addDay)).data || [];
  check('assigned on that day and back in the calendar, where it shows', assigned.length === 1);
  await page.click(`[data-cal-item="${s1}"]`);
  await page.waitForSelector(`[data-reschedule="${s1}"] input[name="day"]`, { timeout: 30000 });
  await page.fill(`[data-reschedule="${s1}"] input[name="day"]`, moveTo);
  await page.click(`[data-reschedule="${s1}"] button[type="submit"]`);
  await page.waitForFunction(([id, d]) => document.querySelector(`[data-reschedule="${id}"] input[name="day"]`)?.value === d, [s1, moveTo], { timeout: 30000 });
  check('«Перенести» in the opened workout moves it', (await getSessionDetail(trainerApi, s1)).scheduled_on === moveTo);
  await page.goto(`${base}#/calendar?week=${week}`);
  await page.waitForSelector(`[data-cal-day="${moveTo}"] [data-cal-item="${s1}"]`, { timeout: 30000 });
  check('the calendar shows it on the new day', true);
  check('trainer: no page errors', errors.length === 0, errors.join('; ').slice(0, 300));
  await ctx.close();

  // ---- the trainer on a phone
  const pctx = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'UTC' });
  page = await pctx.newPage();
  watch(page);
  const perrors = [];
  page.on('pageerror', (e) => perrors.push(String(e)));
  await browserSignIn(page, trainerEmail);
  await page.goto(`${base}#/calendar`);
  await page.waitForSelector(`[data-cal-item="${s2}"]`, { timeout: 30000 });
  const layout = await page.evaluate((t) => {
    const secs = [...document.querySelectorAll('[data-cal-day]')].map((e) => ({ day: e.getAttribute('data-cal-day'), top: e.getBoundingClientRect().top }));
    const top = secs.find((x) => x.day === t).top;
    return { todayFirst: secs.every((x) => x.top >= top - 1), overflow: document.documentElement.scrollWidth > innerWidth + 1 };
  }, today);
  check('phone: a list of days with today on top, no horizontal scroll', layout.todayFirst && !layout.overflow, JSON.stringify(layout));
  if (shotDir) await page.screenshot({ path: path.join(shotDir, 'calendar-390.png'), fullPage: true });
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
