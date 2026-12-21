// Раунд 4, этап 2, пункт 4 (v1.21.0) on the DEPLOYED site and the hosted project — DBA-M21 part 2:
//   a daily check-in that started 3 days ago (moved back with the admin key) has 3 missed days; the trainer
//   sees «Пропущено чек-инов: 3» in «Мои подопечные» (list_checkin_misses) and the 14-day strip in the card;
//   the reminder queue (service role only) puts one «checkin_due» notification for today — a second run adds
//   none — and the open client page shows the toast; answering marks the reminder read; the answer waits in
//   «Ждут разбора» as a check-in and «Разобрано» sets reviewed_at. A stranger cannot list misses, run the
//   queue or mark the answer; a trainer without a link sees nothing of it.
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
import { createCheckinSchedule, listCheckinMisses, submitCheckin } from '../js/supabase/checkins.js';
import { listReviewQueue, markReviewed } from '../js/supabase/review-queue.js';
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
const loneEmail = `dba-e2e-test+ci-lone-${run}@example.com`;
const created = [];
const utcDay = (d) => d.toISOString().slice(0, 10);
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

const admin = async (method, pathPart, payload) => {
  const res = await fetch(`${url}/rest/v1/${pathPart}`, { method, headers: { ...adminHeaders, Prefer: 'return=representation' }, body: payload ? JSON.stringify(payload) : undefined });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`admin ${method} ${pathPart.split('?')[0]}: ${res.status} ${JSON.stringify(json).slice(0, 160)}`);
  return json;
};
const reminders = (scheduleId) => admin('GET', `notifications?select=id,kind,checkin_due_on,read_at&kind=eq.checkin_due&checkin_schedule_id=eq.${scheduleId}`);

const browser = await chromium.launch();
let page = null;
const diag = [];
const watch = (p) => {
  p.on('console', (m) => { if (['error', 'warning'].includes(m.type())) diag.push(`console.${m.type()}: ${m.text().slice(0, 200)}`); });
  p.on('pageerror', (e) => diag.push(`pageerror: ${String(e?.stack || e).slice(0, 400)}`));
  p.on('response', (r) => { if (r.status() >= 400) diag.push(`http ${r.status()}: ${r.url().replace(/[?#].*/, '')}`); });
};
try {
  const trainerId = await createUser(trainerEmail, 'trainer', 'Тренер Пропусков');
  await verifyTestTrainer(url, adminHeaders, trainerId);
  const clientId = await createUser(clientEmail, 'client', 'Клиентка Пропусков');
  await createUser(otherEmail, 'client', 'Посторонний Пропуск');
  const loneId = await createUser(loneEmail, 'trainer', 'Тренер Без Связи');
  await verifyTestTrainer(url, adminHeaders, loneId);
  check('temporary trainer, client, a stranger and a trainer without a link created', true);
  const trainerApi = sb();
  await signIn(trainerApi, { email: trainerEmail, password });
  const link = await requestTrainerClient(trainerApi, { trainerId, clientId });
  const clientApi = sb();
  await signIn(clientApi, { email: clientEmail, password });
  await respondTrainerClient(clientApi, link.id, true);
  const otherApi = sb();
  await signIn(otherApi, { email: otherEmail, password });
  const loneApi = sb();
  await signIn(loneApi, { email: loneEmail, password });
  const today = utcDay(new Date()); // the test client's time zone is UTC (the profile default)
  const day = (n) => utcDay(new Date(Date.now() + n * 864e5));
  const title = 'Пропуски e2e';
  const questions = [{ id: 'q1', type: 'scale5', label: 'Сон', required: true }];
  // remind_at 00:00: the reminder is due as soon as the day starts.
  const scheduleId = await createCheckinSchedule(trainerApi, { clientId, title, questions, frequency: 'daily', startsOn: today, remindAt: '00:00' });
  await admin('PATCH', `checkin_schedules?id=eq.${scheduleId}`, { starts_on: day(-3) });
  check('a daily check-in, moved back to start 3 days ago', !!scheduleId);

  // ---- misses
  const misses = await listCheckinMisses(trainerApi, 14);
  check('list_checkin_misses(14): the client missed 3, answered 0', misses?.[clientId]?.missed === 3 && misses?.[clientId]?.done === 0, JSON.stringify(misses?.[clientId]));
  const lone = await listCheckinMisses(loneApi, 14);
  check('a trainer without a link: no row for the client', !!lone && !lone[clientId]);
  check('a client cannot list misses (42501)', await outcome(otherApi.rpc('list_checkin_misses', { p_days: 14 }).then((r) => { if (r.error) throw r.error; })) === '42501');

  // ---- the reminder queue
  check('the reminder queue is closed to a signed-in user',
    ['42501', 'PGRST202', '42883'].includes(await outcome(otherApi.rpc('queue_checkin_reminders', {}).then((r) => { if (r.error) throw r.error; }))));
  await admin('POST', 'rpc/queue_checkin_reminders', {});
  let rem = await reminders(scheduleId);
  check('the queue (service role) — one «checkin_due» for today', rem.length === 1 && rem[0].checkin_due_on === today && !rem[0].read_at, JSON.stringify(rem.map((r) => r.checkin_due_on)));
  await admin('POST', 'rpc/queue_checkin_reminders', {});
  check('a second run adds none', (await reminders(scheduleId)).length === 1);

  // ---- the client page shows the toast of a fresh reminder
  const cctx = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'UTC' });
  const cp = await cctx.newPage();
  watch(cp);
  const cerrors = [];
  cp.on('pageerror', (e) => cerrors.push(String(e)));
  page = cp;
  await browserSignIn(cp, clientEmail);
  await cp.goto(`${base}#/client`);
  await cp.waitForSelector(`[data-checkin-today="${scheduleId}"]`, { timeout: 30000 });
  await cp.waitForTimeout(3000); // the realtime channel subscribes
  await admin('DELETE', `notifications?kind=eq.checkin_due&checkin_schedule_id=eq.${scheduleId}`);
  await admin('POST', 'rpc/queue_checkin_reminders', {});
  const toast = await cp.waitForFunction((t) => (document.getElementById('toast')?.textContent || '').includes(t), `Пора заполнить чек-ин «${title}»`, { timeout: 30000 })
    .then(() => true, () => false);
  check('client page: the toast «Пора заполнить чек-ин «Пропуски e2e»»', toast, toast ? '' : await cp.textContent('#toast').catch(() => ''));
  check('client: no page errors', cerrors.length === 0, cerrors.join('; ').slice(0, 300));
  await cctx.close();

  // ---- answering marks the reminder read; the answer waits in «Ждут разбора»
  const responseId = await submitCheckin(clientApi, { scheduleId, dueOn: today, answers: { q1: 4 } });
  rem = await reminders(scheduleId);
  check('the answer marks today\'s reminder read', rem.length === 1 && !!rem[0].read_at);
  const queue = await listReviewQueue(trainerApi, { kind: 'checkin' });
  const item = (queue || []).find((i) => i.id === responseId);
  check('«Ждут разбора»: the answer as a check-in item with the answers', item?.kind === 'checkin' && item.title === title
    && item.summary?.answers?.q1 === 4, JSON.stringify(item && { k: item.kind, t: item.title }));
  check('a trainer without a link does not see it', !((await listReviewQueue(loneApi)) || []).some((i) => i.id === responseId));
  check('the stranger cannot mark it (42501)', await outcome(markReviewed(otherApi, responseId, 'checkin')) === '42501');
  check('the lone trainer cannot mark it (42501)', await outcome(markReviewed(loneApi, responseId, 'checkin')) === '42501');

  // ---- the trainer in the browser: the tag, the strip, «Разобрано»
  const tctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'UTC' });
  page = await tctx.newPage();
  watch(page);
  const terrors = [];
  page.on('pageerror', (e) => terrors.push(String(e)));
  await browserSignIn(page, trainerEmail);
  await page.goto(`${base}#/trainees`);
  await page.waitForSelector(`[data-trainee-row="${clientId}"] [data-checkin-misses]`, { timeout: 30000 });
  check('«Мои подопечные»: «Пропущено чек-инов: 3»', (await page.textContent(`[data-trainee-row="${clientId}"] [data-checkin-misses]`)).includes('Пропущено чек-инов: 3'));
  await page.goto(`${base}#/trainees/${clientId}`);
  await page.waitForSelector('[data-checkin-strip]', { timeout: 30000 });
  const st = (d) => page.getAttribute(`[data-strip-day="${d}"]`, 'data-strip-status');
  check('the card: the strip — 3 missed days, today answered, before the start none',
    await st(day(-3)) === 'missed' && await st(day(-2)) === 'missed' && await st(day(-1)) === 'missed' && await st(today) === 'done' && await st(day(-4)) === 'none');
  if (shotDir) await page.screenshot({ path: path.join(shotDir, 'checkin-strip-1280.png'), fullPage: true });
  await page.goto(`${base}#/review`);
  await page.waitForSelector(`[data-review-item="${responseId}"]`, { timeout: 30000 });
  check('«Ждут разбора»: «Чек-ин «Пропуски e2e»», «Сон: 4 из 5»', (await page.textContent(`[data-review-item="${responseId}"]`)).includes(`Чек-ин «${title}»`)
    && (await page.textContent(`[data-review-item="${responseId}"]`)).includes('Сон: 4 из 5'));
  if (shotDir) await page.screenshot({ path: path.join(shotDir, 'review-checkin-1280.png'), fullPage: true });
  await page.click(`[data-review-item="${responseId}"] [data-review-done]`);
  await page.waitForSelector(`[data-review-item="${responseId}"]`, { state: 'detached', timeout: 30000 });
  const resp = await trainerApi.from('checkin_responses').select('reviewed_at, reviewed_by').eq('id', responseId).maybeSingle();
  check('«Разобрано» → reviewed_at and reviewed_by set', !!resp.data?.reviewed_at && resp.data?.reviewed_by === trainerId);
  check('marking again is idempotent', !!(await markReviewed(trainerApi, responseId, 'checkin')));
  check('the item left the queue', !((await listReviewQueue(trainerApi)) || []).some((i) => i.id === responseId));
  check('trainer page: no horizontal overflow', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  check('trainer: no page errors', terrors.length === 0, terrors.join('; ').slice(0, 300));
  await tctx.close();
  page = null;
} catch (err) {
  check('scenario ran to the end', false, String(err?.message || err).split('\n')[0]);
  if (page) {
    const state = await page.evaluate(() => ({ hash: location.hash, h1: document.querySelector('#app h1')?.textContent || '', msg: document.querySelector('[role="alert"]')?.textContent || '' }))
      .catch((e) => ({ evaluateFailed: String(e) }));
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
