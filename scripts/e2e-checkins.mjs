// Раунд 4, этап 2, пункт 4 (v1.20.0) on the DEPLOYED site and the hosted project — DBA-M21 check-ins:
//   the trainer opens the client card → «Чек-ины» → builds the questions (scale 1–5, weight, waist, a
//   comment, a front photo), daily from today, saves them as a template too; the client sees «Чек-ин на
//   сегодня», fills the form (a real photo is uploaded) and sends it; the weight and the waist land in
//   «Вес тела» (body_measurements, source checkin), the photo in «Мои фотографии»; a second answer for the
//   day is refused (23505); the trainer sees the answers in the card and stops the schedule. A stranger
//   and a trainer without a link cannot schedule, list or read; the client cannot answer tomorrow's day.
// Temporary users are created and deleted with the admin key (the photo is removed from Storage);
// everything the app does uses the public key. No e-mail is sent (…@example.com).
//
// Env: DEPLOYED_URL, SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_ADMIN_KEY (masked, CI only); SHOT_DIR (optional).
import { chromium } from 'playwright';
import { createClient } from '@supabase/supabase-js';
import { randomBytes } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createDbaClient } from '../js/supabase/client.js';
import { signIn } from '../js/supabase/auth.js';
import { requestTrainerClient, respondTrainerClient } from '../js/supabase/accounts.js';
import { createCheckinSchedule, listCheckinSchedules, listCheckins, submitCheckin } from '../js/supabase/checkins.js';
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
async function listObjects(userId) {
  const res = await fetch(`${url}/storage/v1/object/list/progress-photos`, { method: 'POST', headers: adminHeaders, body: JSON.stringify({ prefix: `${userId}/`, limit: 100 }) });
  const body = await res.json().catch(() => []);
  return Array.isArray(body) ? body.filter((o) => o.name && !o.name.startsWith('.')) : [];
}

const browser = await chromium.launch();
let page = null;
const diag = [];
const watch = (p) => {
  p.on('console', (m) => { if (['error', 'warning'].includes(m.type())) diag.push(`console.${m.type()}: ${m.text().slice(0, 200)}`); });
  p.on('pageerror', (e) => diag.push(`pageerror: ${String(e?.stack || e).slice(0, 400)}`));
  p.on('response', (r) => { if (r.status() >= 400) diag.push(`http ${r.status()}: ${r.url().replace(/[?#].*/, '')}`); });
};
let clientId = '';
try {
  const trainerId = await createUser(trainerEmail, 'trainer', 'Тренер Чекинов');
  await verifyTestTrainer(url, adminHeaders, trainerId);
  clientId = await createUser(clientEmail, 'client', 'Клиентка Чекинов');
  await createUser(otherEmail, 'client', 'Посторонний Чекин');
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
  const q1 = [{ id: 'q1', type: 'scale5', label: 'Сон', required: true }];
  check('a trainer without a link cannot schedule (42501)',
    await outcome(createCheckinSchedule(loneApi, { clientId, title: 'x', questions: q1, frequency: 'daily', startsOn: today })) === '42501');
  check('a client cannot schedule (42501)',
    await outcome(createCheckinSchedule(otherApi, { clientId, title: 'x', questions: q1, frequency: 'daily', startsOn: today })) === '42501');

  // ---- the trainer builds the check-in in the browser
  const tctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'UTC' });
  page = await tctx.newPage();
  watch(page);
  const terrors = [];
  page.on('pageerror', (e) => terrors.push(String(e)));
  await browserSignIn(page, trainerEmail);
  await page.goto(`${base}#/trainees/${clientId}`);
  await page.waitForSelector('[data-checkin-block] [data-checkin-new]', { timeout: 30000 });
  check('trainer card: «Чек-ины» — none yet, «Назначить чек-ин»', await page.locator('[data-checkin-none]').count() === 1);
  await page.click('[data-checkin-new]');
  await page.waitForSelector('[data-checkin-builder]', { timeout: 30000 });
  await page.fill('[data-checkin-title]', 'Ежедневный e2e');
  await page.fill('[data-checkin-q-label="0"]', 'Сон');
  const add = async (i, type) => { await page.click('[data-checkin-q-add]'); await page.selectOption(`[data-checkin-q-type="${i}"]`, type); };
  await add(1, 'measure');
  await page.uncheck('[data-checkin-q-required="1"]');
  await add(2, 'measure');
  await page.selectOption('[data-checkin-q-measure="2"]', 'waist');
  await page.uncheck('[data-checkin-q-required="2"]');
  await add(3, 'text');
  await page.fill('[data-checkin-q-label="3"]', 'Комментарий');
  await add(4, 'photo');
  await page.check('[data-checkin-save-template]');
  await page.click('[data-checkin-create]');
  await page.waitForSelector('[data-checkin-schedules] [data-checkin-schedule]', { timeout: 30000 });
  check('trainer: the schedule appears — «каждый день · вопросов: 5»', (await page.textContent('[data-checkin-schedules]')).includes('каждый день · вопросов: 5'),
    (await page.textContent('[data-checkin-schedules]')).replace(/\s+/g, ' ').slice(0, 120));
  const tpls = await trainerApi.from('checkin_templates').select('id, title');
  check('trainer: the template is saved', (tpls.data || []).some((t) => t.title === 'Ежедневный e2e'));
  check('trainer page: no horizontal overflow', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  if (shotDir) await page.screenshot({ path: path.join(shotDir, 'checkin-trainer-1280.png'), fullPage: true });
  const [sch] = (await listCheckinSchedules(trainerApi, clientId)) || [];
  check('the stranger and the lone trainer see no schedule, cannot list',
    ((await otherApi.from('checkin_schedules').select('id')).data || []).length === 0 && ((await loneApi.from('checkin_schedules').select('id')).data || []).length === 0
    && await outcome(listCheckins(otherApi, { clientId, from: today, to: today })) === '42501' && await outcome(listCheckins(loneApi, { clientId, from: today, to: today })) === '42501');
  check('the client cannot answer tomorrow (22023)',
    await outcome(submitCheckin(clientApi, { scheduleId: sch.id, dueOn: utcDay(new Date(Date.now() + 864e5)), answers: { q1: 3 } })) === '22023');
  check('the stranger cannot answer (42501)', await outcome(submitCheckin(otherApi, { scheduleId: sch.id, dueOn: today, answers: { q1: 3 } })) === '42501');

  // ---- the client answers on a phone
  const cctx = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'UTC' });
  const cp = await cctx.newPage();
  watch(cp);
  const cerrors = [];
  cp.on('pageerror', (e) => cerrors.push(String(e)));
  page = cp;
  await browserSignIn(cp, clientEmail);
  await cp.goto(`${base}#/client`);
  await cp.waitForSelector('[data-checkin-client]', { timeout: 30000 });
  check('client card: «Чек-ин на сегодня» — «Ежедневный e2e» with «Заполнить»', (await cp.textContent('[data-checkin-client]')).includes('Ежедневный e2e')
    && await cp.locator(`[data-checkin-today="${sch.id}"] a`).count() === 1);
  await cp.click(`[data-checkin-today="${sch.id}"] a`);
  await cp.waitForSelector('[data-checkin-form]', { timeout: 30000 });
  check('client form: 5 fields', await cp.locator('[data-checkin-field]').count() === 5);
  await cp.click('.checkin-scale-opt:has(input[value="4"])');
  await cp.fill('[data-checkin-answer="q2"]', '69,5');
  await cp.fill('[data-checkin-answer="q3"]', '80');
  await cp.fill('[data-checkin-answer="q4"]', 'Всё хорошо');
  const shotPage = await browser.newPage({ viewport: { width: 60, height: 80 } });
  await shotPage.setContent('<body style="margin:0;background:#c8e27a"></body>');
  const jpegPath = path.join(os.tmpdir(), `checkin-${run}.jpg`);
  await writeFile(jpegPath, await shotPage.screenshot({ type: 'jpeg', quality: 70 }));
  await shotPage.close();
  await cp.setInputFiles('[data-checkin-photo="q5"]', jpegPath);
  check('client form: no horizontal overflow', await cp.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  if (shotDir) await cp.screenshot({ path: path.join(shotDir, 'checkin-client-form-390.png'), fullPage: true });
  await cp.click('[data-checkin-submit]');
  await cp.waitForFunction(() => location.hash === '#/client', null, { timeout: 60000 });
  await cp.waitForSelector(`[data-checkin-today="${sch.id}"][data-status="done"]`, { timeout: 30000 });
  check('client: sent → back to the card, «✓ Отправлен»', (await cp.textContent(`[data-checkin-today="${sch.id}"]`)).includes('Отправлен'));
  if (shotDir) await cp.screenshot({ path: path.join(shotDir, 'checkin-client-card-390.png'), fullPage: true });

  const rows = await listCheckins(clientApi, { clientId, from: today, to: today });
  const mine = (rows || []).find((r) => r.schedule_id === sch.id);
  check('list_checkins: today done, answers stored (scale 4, weight 69.5, waist 80, a photo id)', mine?.status === 'done' && mine.answers?.q1 === 4
    && mine.answers?.q2 === 69.5 && mine.answers?.q3 === 80 && /^[0-9a-f-]{36}$/.test(String(mine.answers?.q5 || '')), JSON.stringify(mine && { s: mine.status, k: Object.keys(mine.answers || {}) }));
  const meas = await clientApi.from('body_measurements').select('weight_kg, waist_cm, source').eq('client_id', clientId);
  check('«Вес тела»: 69.5 kg and waist 80 cm from the check-in', (meas.data || []).some((m) => Number(m.weight_kg) === 69.5 && Number(m.waist_cm) === 80 && m.source === 'checkin'),
    JSON.stringify(meas.data));
  const photos = await clientApi.from('progress_photos').select('id, angle').eq('client_id', clientId);
  check('«Мои фотографии»: the check-in photo (front)', (photos.data || []).some((p) => p.id === mine?.answers?.q5 && p.angle === 'front'));
  check('a second answer for today is refused (23505)', await outcome(submitCheckin(clientApi, { scheduleId: sch.id, dueOn: today, answers: { q1: 3 } })) === '23505');
  check('the stranger reads no answers', ((await otherApi.from('checkin_responses').select('id')).data || []).length === 0);
  check('client: no page errors', cerrors.length === 0, cerrors.join('; ').slice(0, 300));
  await cctx.close();

  // ---- the trainer sees the answers and stops the schedule
  page = await tctx.newPage();
  watch(page);
  page.on('pageerror', (e) => terrors.push(String(e)));
  await page.goto(`${base}#/trainees/${clientId}`);
  await page.waitForSelector('[data-checkin-done]', { timeout: 30000 });
  const ans = await page.textContent('[data-checkin-done]');
  check('trainer: the answers in the card — «4 из 5», «69,5 кг», «80 см», «фото приложено»', ans.includes('4 из 5') && ans.includes('69,5 кг') && ans.includes('80 см')
    && ans.includes('фото приложено') && ans.includes('Всё хорошо'), ans.replace(/\s+/g, ' ').slice(0, 200));
  await page.click(`[data-checkin-stop="${sch.id}"]`);
  await page.waitForSelector('[data-checkin-none]', { timeout: 30000 });
  check('trainer: «Остановить» → no active check-ins', true);
  const after = await listCheckins(clientApi, { clientId, from: today, to: utcDay(new Date(Date.now() + 3 * 864e5)) });
  check('after stop: today stays done, no future dates', (after || []).filter((r) => r.schedule_id === sch.id).map((r) => r.status).join(',') === 'done',
    JSON.stringify((after || []).map((r) => r.status)));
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
  if (clientId) {
    const left = await listObjects(clientId).catch(() => []);
    if (left.length) {
      const del = await fetch(`${url}/storage/v1/object/progress-photos`, { method: 'DELETE', headers: adminHeaders, body: JSON.stringify({ prefixes: left.map((o) => `${clientId}/${o.name}`) }) }).catch(() => null);
      check('the test photo removed from Storage', !!del?.ok);
    }
  }
  for (const id of created) {
    const del = await fetch(`${url}/auth/v1/admin/users/${id}`, { method: 'DELETE', headers: adminHeaders }).catch(() => null);
    check('temporary user deleted', !!del?.ok);
  }
}
const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
