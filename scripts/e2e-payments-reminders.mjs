// Раунд 3, этап 2 (v1.9.0) on the DEPLOYED site and the hosted project:
//   DBA-M16 «Оплаты и пакеты» — the trainer creates a package in the client card, the client's
//     finished workout uses one session, the list and the card show «Пакет заканчивается» and
//     «не оплачен», the trainer marks the payment; the client sees «Мой пакет» read-only; a
//     stranger sees nothing.
//   DBA-M17 «Напоминания» — the trainer switches reminders on in «Мой профиль», sets the start
//     time of an assigned workout in the browser; the pg_cron job queues ONE in-app reminder per
//     threshold («за час» for the workout in 50 minutes, «за день» for the one in 10 hours), the
//     notify-unread tick e-mails each of them once through Resend (notification marked emailed);
//     the next ticks queue and send nothing more.
// Recipients are Resend's test inbox delivered+dba-e2e-…@resend.dev (no real mailbox). Temporary
// users are created and deleted with the admin key; everything the app does uses the public key.
//
// Env: DEPLOYED_URL, SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_ADMIN_KEY (masked, CI only),
//      SUPABASE_ACCESS_TOKEN + PROJECT_REF (read-only database checks); SHOT_DIR (optional).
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
import { listClientPackages } from '../js/supabase/packages.js';
import { setSessionTime } from '../js/supabase/reminders.js';
import { verifyTestTrainer } from './lib/e2e-invite-helpers.mjs';

const base = (process.env.DEPLOYED_URL || '').replace(/\/?$/, '/');
const url = process.env.SUPABASE_URL;
const anonKey = process.env.SUPABASE_ANON_KEY;
const adminKey = process.env.SUPABASE_ADMIN_KEY;
const token = process.env.SUPABASE_ACCESS_TOKEN;
const ref = process.env.PROJECT_REF;
const shotDir = process.env.SHOT_DIR || '';
if (!process.env.DEPLOYED_URL || !url || !anonKey || !adminKey || !token || !ref) {
  console.error('DEPLOYED_URL, SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_ADMIN_KEY, SUPABASE_ACCESS_TOKEN and PROJECT_REF are required');
  process.exit(2);
}
const adminHeaders = { apikey: adminKey, Authorization: `Bearer ${adminKey}`, 'Content-Type': 'application/json' };
const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`); };
const info = (line) => console.log(`info  ${line}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const run = `${process.env.GITHUB_RUN_ID || Date.now()}-${randomBytes(3).toString('hex')}`;
const password = `E2e${randomBytes(18).toString('hex')}`; // random, never printed
const inbox = (tag) => `delivered+dba-e2e-${tag}-${run}@resend.dev`;
const trainerEmail = inbox('pay-trainer');
const clientEmail = inbox('pay-client');
const otherEmail = `dba-e2e-test+pay-other-${run}@example.com`;
const created = [];
const utcDay = (d) => d.toISOString().slice(0, 10);
const hhmm = (d) => d.toISOString().slice(11, 16);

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
/** Read-only database check through the Management API (never prints rows of other users). */
async function sql(query) {
  const res = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ query }),
  });
  if (!res.ok) throw new Error(`database query failed: HTTP ${res.status}`);
  return res.json();
}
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
  p.on('response', (r) => { if (r.status() >= 400) diag.push(`http ${r.status()}: ${r.url().replace(/\?.*/, '')}`); });
};
let clientId = '';
try {
  const trainerId = await createUser(trainerEmail, 'trainer', 'Тренер Пакетов');
  await verifyTestTrainer(url, adminHeaders, trainerId);
  clientId = await createUser(clientEmail, 'client', 'Клиент Пакетов');
  await createUser(otherEmail, 'client', 'Посторонний Пакет');
  check('temporary trainer, client and a stranger created', true);
  const trainerApi = sb();
  await signIn(trainerApi, { email: trainerEmail, password });
  const link = await requestTrainerClient(trainerApi, { trainerId, clientId });
  const clientApi = sb();
  await signIn(clientApi, { email: clientEmail, password });
  await respondTrainerClient(clientApi, link.id, true);
  const otherApi = sb();
  await signIn(otherApi, { email: otherEmail, password });

  // Three assigned workouts: one done today (uses a session), one in 50 minutes, one in 10 hours.
  const [exA] = (await listExercises(trainerApi, '', { limit: 20 })).filter((e) => e.name);
  const template = await createWorkoutTemplate(trainerApi, { title: 'Пакет e2e', exercises: [{ exercise_id: exA.id, target_sets: 1, target_reps: 10, target_weight_kg: 20 }] });
  const soon = new Date(Math.ceil((Date.now() + 50 * 60e3) / 60e3) * 60e3);
  const later = new Date(Math.ceil((Date.now() + 10 * 3600e3) / 60e3) * 60e3);
  const doneId = await assignTemplate(trainerApi, { templateId: template.id, clientId, scheduledOn: utcDay(new Date()) });
  const soonId = await assignTemplate(trainerApi, { templateId: template.id, clientId, scheduledOn: utcDay(soon) });
  const laterId = await assignTemplate(trainerApi, { templateId: template.id, clientId, scheduledOn: utcDay(later) });
  check('three workouts assigned', !!doneId && !!soonId && !!laterId);

  // ---- M16: the trainer creates the package in the client card (desktop).
  const tctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'UTC' });
  const tpage = await tctx.newPage();
  watch(tpage);
  const terrors = [];
  tpage.on('pageerror', (e) => terrors.push(String(e)));
  await browserSignIn(tpage, trainerEmail);
  await tpage.goto(`${base}#/trainees/${clientId}`);
  await tpage.waitForSelector('[data-pkg-none]', { timeout: 30000 });
  check('trainer card: «Пакет» — no active package yet, «＋ Новый пакет»', await tpage.locator('[data-pkg-action="new"]').count() === 1);
  await tpage.click('[data-pkg-action="new"]');
  await tpage.waitForSelector('form[data-pkg-form="new"]', { timeout: 15000 });
  await tpage.fill('#pkg-title', 'Пакет 2 тренировки (e2e)');
  await tpage.fill('#pkg-total', '2');
  await tpage.fill('#pkg-note', 'Оплата при встрече');
  await tpage.click('form[data-pkg-form] button[type="submit"]');
  await tpage.waitForSelector('[data-pkg-remaining]', { timeout: 30000 });
  let pkgs = await listClientPackages(trainerApi, clientId);
  check('database: the package — 2 sessions, 0 used, not paid, starts today', pkgs.length === 1 && pkgs[0].sessions_total === 2 && pkgs[0].sessions_used === 0
    && !pkgs[0].paid_at && pkgs[0].status === 'active' && pkgs[0].trainer_id === trainerId, JSON.stringify(pkgs.map((p) => ({ t: p.sessions_total, u: p.sessions_used, paid: !!p.paid_at }))));

  // The client finishes the first workout: one session used.
  const done = await getSessionDetail(clientApi, doneId);
  await startMySession(clientApi, done);
  await saveSetFact(clientApi, { setId: done.exercises[0].sets[0].id, reps: '10', weight: '20' });
  await completeMySession(clientApi, { sessionId: doneId, energy: 4, fatigue: 3, nextLoad: 'same' });
  pkgs = await listClientPackages(trainerApi, clientId);
  const row = (await trainerApi.from('workout_sessions').select('package_id').eq('id', doneId).single()).data;
  check('finished workout uses one session of the package', pkgs[0].sessions_used === 1 && row?.package_id === pkgs[0].id, `used=${pkgs[0].sessions_used}`);

  await tpage.goto(`${base}#/trainees`);
  await tpage.waitForSelector(`a[href="#/trainees/${clientId}"] [data-pkg-level="ending"]`, { timeout: 30000 });
  const badge = await tpage.textContent(`a[href="#/trainees/${clientId}"]`);
  check('trainee list: «Пакет заканчивается» and «не оплачен» next to the client', badge.includes('Пакет заканчивается')
    && await tpage.locator(`a[href="#/trainees/${clientId}"] [data-pkg-unpaid]`).count() === 1);
  await tpage.goto(`${base}#/trainees/${clientId}`);
  await tpage.waitForSelector('[data-pkg-warning="ending"]', { timeout: 30000 });
  check('trainer card: «Осталось 1 из 2», the warning', (await tpage.textContent('[data-pkg-block]')).includes('Осталось 1 из 2'));
  if (shotDir) await tpage.screenshot({ path: path.join(shotDir, 'live-package-card-1280.png'), fullPage: true });
  await tpage.click('[data-pkg-action="paid"]');
  await tpage.waitForSelector('[data-pkg-action="unpaid"]', { timeout: 30000 });
  pkgs = await listClientPackages(trainerApi, clientId);
  const mark = (await trainerApi.from('client_packages').select('paid_at, paid_marked_by').eq('id', pkgs[0].id).single()).data;
  check('«Отметить оплату»: paid, marked by the trainer', !!mark?.paid_at && mark.paid_marked_by === trainerId);
  const otherSees = (await otherApi.from('client_packages').select('id')).data || [];
  const otherWrite = await otherApi.rpc('set_package_paid', { p_id: pkgs[0].id, p_paid: false });
  const clientWrite = await clientApi.rpc('adjust_package_sessions', { p_id: pkgs[0].id, p_delta: -1 });
  check('a stranger sees no package; neither the stranger nor the client can change it', otherSees.length === 0 && !!otherWrite.error && !!clientWrite.error);

  // ---- M17: the trainer switches reminders on and sets the start time in the browser.
  await tpage.goto(`${base}#/trainer`);
  await tpage.waitForSelector('form[data-reminder-form]', { timeout: 30000 });
  check('«Мой профиль»: «Напоминания клиентам» off until the trainer switches them on', await tpage.locator('[data-reminder-status="off"]').count() === 1);
  for (const id of ['#rem-day', '#rem-hour', '#rem-email']) await tpage.check(id);
  await tpage.click('form[data-reminder-form] button[type="submit"]');
  await tpage.waitForSelector('[data-reminder-status="on"]', { timeout: 30000 });
  const settings = (await trainerApi.from('trainer_reminder_settings').select('day_before, hour_before, email').maybeSingle()).data;
  check('database: reminders on — day, hour, e-mail', settings?.day_before === true && settings.hour_before === true && settings.email === true);
  await tpage.goto(`${base}#/trainees/${clientId}/sessions/${soonId}`);
  await tpage.waitForSelector('form[data-session-time-form]', { timeout: 30000 });
  await tpage.fill('#session-time', hhmm(soon));
  await tpage.click('form[data-session-time-form] button[type="submit"]');
  await tpage.waitForSelector('[data-session-time-clear]', { timeout: 30000 });
  const soonRow = (await trainerApi.from('workout_sessions').select('scheduled_at').eq('id', soonId).single()).data;
  check('«Время начала» saved from the browser', soonRow?.scheduled_at && new Date(soonRow.scheduled_at).getTime() === soon.getTime(), String(soonRow?.scheduled_at));
  await setSessionTime(trainerApi, laterId, later.toISOString());
  const forged = await clientApi.rpc('set_session_time', { p_session_id: soonId, p_starts_at: later.toISOString() });
  check('the client cannot set the time of the trainer\'s workout', !!forged.error);
  check('trainer: no page errors', terrors.length === 0, terrors.join(' | '));
  await tctx.close();

  // ---- the client (phone-sized): «Мой пакет», the time on the workout.
  const cctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, timezoneId: 'UTC' });
  page = await cctx.newPage();
  watch(page);
  const cerrors = [];
  page.on('pageerror', (e) => cerrors.push(String(e)));
  await browserSignIn(page, clientEmail);
  await page.goto(`${base}#/client`);
  await page.waitForSelector('[data-pkg-block]', { timeout: 30000 });
  const mine = await page.textContent('[data-pkg-block]');
  check('client: «Мой пакет» — 1 of 2 left, paid, no trainer buttons', mine.includes('Мой пакет') && mine.includes('Осталось 1 из 2')
    && await page.locator('[data-pkg-paid]').count() === 1 && await page.locator('[data-pkg-action]').count() === 0, mine.replace(/\s+/g, ' ').slice(0, 160));
  await page.goto(`${base}#/client/sessions/${soonId}`);
  await page.waitForSelector('[data-session-time]', { timeout: 30000 });
  check('client: the workout shows its start time, read-only', (await page.textContent('[data-session-time]')).includes(hhmm(soon))
    && await page.locator('form[data-session-time-form]').count() === 0);
  if (shotDir) await page.screenshot({ path: path.join(shotDir, 'live-package-client-390.png'), fullPage: true });
  check('client: no horizontal overflow on the phone', !(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)));

  // ---- the pg_cron job queues the reminders (every 5 minutes) -> wait up to 7 minutes.
  const reminderRows = () => sql(`select workout_session_id::text as s, reminder_threshold as t, emailed_at is not null as emailed
      from public.notifications where kind = 'workout_reminder' and user_id = '${clientId}' order by created_at`);
  let rows = [];
  for (let i = 0; i < 42 && rows.length < 2; i++) { await sleep(10000); rows = await reminderRows(); }
  const got = rows.map((r) => `${r.s === soonId ? 'soon' : r.s === laterId ? 'later' : 'other'}:${r.t}`).sort().join(',');
  check('pg_cron queued one «за час» (in 50 min) and one «за день» (in 10 h), nothing else', got === 'later:day,soon:hour', got || 'none');
  const own = (await clientApi.from('notifications').select('kind, reminder_threshold').eq('kind', 'workout_reminder')).data || [];
  const trainerOwn = (await trainerApi.from('notifications').select('id').eq('kind', 'workout_reminder')).data || [];
  check('in the app: the client sees both reminders, the trainer none', own.length === 2 && trainerOwn.length === 0);

  // ---- the notify-unread tick e-mails each reminder once -> wait up to 11 minutes.
  for (let i = 0; i < 66 && !(rows.length === 2 && rows.every((r) => r.emailed)); i++) { await sleep(10000); rows = await reminderRows(); }
  check('notify-unread e-mailed both reminders via Resend (marked emailed)', rows.length === 2 && rows.every((r) => r.emailed),
    JSON.stringify(rows.map((r) => r.emailed)));
  const tick = await sql(`select r.status_code, left(r.content, 200) as content from net._http_response r
      where r.content like '%"reminders"%' order by r.created desc limit 1`).catch(() => []);
  info(`last notify-unread answer: ${JSON.stringify(tick[0] ?? null)}`);
  // One letter per threshold: the next cron run neither queues nor e-mails anything new.
  await sleep(330000);
  rows = await reminderRows();
  check('the next ticks queue no second reminder for the same threshold', rows.length === 2, String(rows.length));

  // The client sees the reminder in the app (Уведомления) — the toast text is unit-tested.
  check('client: no page errors', cerrors.length === 0, cerrors.join(' | '));
  await cctx.close();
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
