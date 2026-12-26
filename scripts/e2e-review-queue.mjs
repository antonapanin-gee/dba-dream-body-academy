// Раунд 4, этап 2 (пункт 2, owner-approved 2026-12-21), DBA-M20, on the DEPLOYED site: the trainer's
// queue «Ждут разбора» (list_review_queue / mark_reviewed, migration 20261221160000). Two clients
// finish assigned workouts; the trainer sees «Ждут разбора 2» in the menu, the queue oldest first
// with the summary, marks one «Разобрано» on the card and the other in the opened workout; the
// queue empties. A client cannot mark or write the review columns.
// Temporary, pre-confirmed trainer and clients (dba-e2e-test+…@example.com) are created with the
// admin key and deleted at the end; everything else goes through the public key, like a browser.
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
const email = (who) => `dba-e2e-test+rq-${who}-${run}@example.com`;
const NAMES = { a: 'E2E Анна Очередь', b: 'E2E Борис Очередь' };
const created = [];
const DAY = 86400000;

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
const navItems = (page) => page.$$eval('#nav a', (els) => els.map((e) => e.textContent.replace(/\s+/g, ' ').trim()));

const browser = await chromium.launch();
const diag = [];
let page = null;
try {
  const trainerId = await createUser(email('trainer'), 'trainer', 'E2E Тренер Очереди');
  await verifyTestTrainer(url, adminHeaders, trainerId);
  const ids = {};
  for (const k of ['a', 'b']) ids[k] = await createUser(email(k), 'client', NAMES[k]);
  check('temporary trainer and two clients created', true);

  const trainerApi = await apiAs(email('trainer'));
  const clientApi = {};
  for (const k of ['a', 'b']) {
    const link = await requestTrainerClient(trainerApi, { trainerId, clientId: ids[k] });
    clientApi[k] = await apiAs(email(k));
    await respondTrainerClient(clientApi[k], link.id, true);
  }
  const [ex] = (await listExercises(trainerApi, '', { limit: 20 })).filter((e) => e.name && e.name.length <= 60);
  const template = await createWorkoutTemplate(trainerApi, { title: 'TEST review (e2e)', exercises: [{ exercise_id: ex.id, target_sets: 2, target_reps: 10, target_weight_kg: 20 }] });
  const sid = {};
  sid.b = await assignTemplate(trainerApi, { templateId: template.id, clientId: ids.b, scheduledOn: day(0) });
  sid.a = await assignTemplate(trainerApi, { templateId: template.id, clientId: ids.a, scheduledOn: day(0) });
  await assignTemplate(trainerApi, { templateId: template.id, clientId: ids.a, scheduledOn: day(3) }); // planned = not in the queue

  // B finishes first (waits longer), then A; one set of two each.
  for (const k of ['b', 'a']) {
    const d = await getSessionDetail(clientApi[k], sid[k]);
    await startMySession(clientApi[k], d);
    await saveSetFact(clientApi[k], { setId: d.exercises[0].sets[0].id, reps: '10', weight: '22,5', rpe: 8 });
    await completeMySession(clientApi[k], { sessionId: sid[k], energy: 4, fatigue: 3, nextLoad: 'harder', notes: k === 'a' ? 'E2E комментарий' : '', effort: 7 });
    await new Promise((r) => setTimeout(r, 1200));
  }

  // ---- API
  const paged = await listReviewQueue(trainerApi, {paging:true, limit:1});
  check('API: two pages, oldest first', paged?.length === 2 && paged[0].id === sid.b && paged[1].id === sid.a);
  const filtered = await trainerApi.rpc('list_review_queue_page', {p_client_id:ids.a, p_kind:'workout'});
  check('API: server filter for client A', !filtered.error && filtered.data?.length === 1 && filtered.data[0].id === sid.a);
  const q = await listReviewQueue(trainerApi);
  check('API: the queue — B (finished first), then A; total 2', !!q && q.map((i) => i.id).join(',') === [sid.b, sid.a].join(',') && q[0].total_count === 2,
    JSON.stringify((q || []).map((i) => Object.keys(ids).find((k) => sid[k] === i.id))));
  const qa = q?.find((i) => i.id === sid.a);
  check('API: the summary — 1 of 2 sets, RPE 7, energy 4, fatigue 3, «тяжелее», the comment', !!qa && qa.summary.sets_done === 1 && qa.summary.sets_planned === 2
    && qa.summary.effort === 7 && qa.summary.energy === 4 && qa.summary.fatigue === 3 && qa.summary.next_load === 'harder' && qa.summary.comment === 'E2E комментарий',
  JSON.stringify(qa?.summary));
  check('API: a client sees an empty queue', ((await listReviewQueue(clientApi.a)) || []).length === 0);
  const markByClient = await markReviewed(clientApi.a, sid.a).then(() => 'ok', (e) => String(e?.code || e?.message || e));
  check('API: a client cannot mark «Разобрано»', markByClient !== 'ok', markByClient);
  const direct = await clientApi.a.from('workout_sessions').update({ reviewed_at: new Date().toISOString() }).eq('id', sid.a).select('id');
  check('API: a client cannot write reviewed_at directly (42501)', direct.error?.code === '42501', direct.error?.code || 'no error');

  // ---- the phone: the menu and the queue (read only)
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 900 }, isMobile: true, hasTouch: true });
    page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('response', (r) => { if (r.status() >= 400) diag.push(`http ${r.status()}: ${r.url().replace(/\?.*/, '')}`); });
    await browserSignIn(page, email('trainer'));
    await page.goto(`${base}#/trainer`);
    // The calendar also links to sessions and can finish before the review queue.
    const firstReview = page.locator('[data-today-list] > div').filter({hasText:'Ждут разбора'})
      .locator('a[href*="/sessions/"]').first();
    await firstReview.waitFor({ state: 'visible' });
    await firstReview.click();
    await page.waitForSelector('[data-session-review-done]');
    check('Today opens oldest workout', new URL(page.url()).hash === `#/trainees/${ids.b}/sessions/${sid.b}`);
    await page.goto(`${base}#/trainees`);
    await page.fill('#trainee-query', NAMES.a);
    check('Search selects A only', await page.locator('[data-trainee-row]:visible').count() === 1 &&
      await page.locator(`[data-trainee-row="${ids.a}"]`).isVisible());
    await page.goto(`${base}#/trainees/${ids.a}/assign/workout`);
    await page.waitForSelector('#assignTpl');
    check('Recipient visible before assignment', (await page.innerText('[data-assign-recipient]')).includes(NAMES.a));
    await page.goto(`${base}#/review`);
    await page.waitForSelector('[data-review-item]', { timeout: 30000 });
    const order = await page.$$eval('[data-review-item]', (els) => els.map((e) => e.getAttribute('data-review-item')));
    check('390px: the queue, B first', order.join(',') === [sid.b, sid.a].join(','));
    const card = (await page.textContent(`[data-review-item="${sid.a}"]`)).replace(/\s+/g, ' ');
    check('390px: A\'s card — name, «Подходов 1 из 2 · RPE 7», comment, «Разобрано»', card.includes(NAMES.a) && card.includes('Подходов 1 из 2 · RPE 7')
      && card.includes('«E2E комментарий»') && card.includes('Разобрано'), card.slice(0, 200));
    const items = await navItems(page);
    const ri = items.indexOf('Ждут разбора 2');
    check('390px: menu «Ждут разбора 2» after «Мои подопечные»', ri > 0 && items[ri - 1] === 'Мои подопечные', items.join(' | '));
    if (shotDir) await page.screenshot({ path: path.join(shotDir, 'live-review-queue-390.png'), fullPage: true });
    check('390px: no horizontal overflow, no page errors', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1) && errors.length === 0, errors.join(' | '));
    await ctx.close();
  }

  // ---- the desktop: «Разобрано» on a card and in the opened workout
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('response', (r) => { if (r.status() >= 400) diag.push(`http ${r.status()}: ${r.url().replace(/\?.*/, '')}`); });
    await browserSignIn(page, email('trainer'));
    await page.goto(`${base}#/review`);
    await page.waitForSelector(`[data-review-item="${sid.a}"]`, { timeout: 30000 });
    await page.click(`[data-review-item="${sid.a}"] [data-review-done]`);
    await page.waitForFunction((id) => !document.querySelector(`[data-review-item="${id}"]`), sid.a, { timeout: 30000 });
    await page.waitForFunction(() => document.getElementById('review-nav-badge')?.textContent?.trim() === '1', null, { timeout: 30000 });
    check('1280px: «Разобрано» on A\'s card — the card leaves, the badge shows 1', true);
    await page.click(`[data-review-item="${sid.b}"] a.btnlink`);
    await page.waitForSelector('[data-session-review-done]', { timeout: 30000 });
    const facts = page.locator('.session-facts summary');
    if (await facts.count()) {
      await facts.click();
      check('Trainer can expand completed sets', await page.locator('.session-facts .session-ex').first().isVisible());
      await facts.click();
    }
    await page.fill('#workout-reply', 'E2E ответ по тренировке');
    await page.click('[data-workout-reply] button.pri');
    await page.waitForFunction(() => document.querySelector('[data-workout-reply] [role=status]')?.textContent.includes('Ответ отправлен'));
    const replies = await clientApi.b.from('messages').select('id').eq('review_workout_id',sid.b);
    check('Client B sees one linked reply, workout still waiting', !replies.error && replies.data?.length === 1 &&
      (await listReviewQueue(trainerApi))?.length === 1);
    await page.click('[data-session-review-done]');
    await page.waitForSelector('[data-session-reviewed]', { timeout: 30000 });
    check('1280px: «Разобрано» in B\'s opened workout → «✓ Разобрано …»', (await page.textContent('[data-session-reviewed]')).includes('✓ Разобрано'));
    await page.goto(`${base}#/review`);
    await page.waitForSelector('[data-review-empty]', { timeout: 30000 });
    check('1280px: the queue is empty — «Всё разобрано», no badge', (await page.textContent('[data-review-empty]')).includes('Всё разобрано')
      && await page.locator('#review-nav-badge[hidden]').count() === 1);
    if (shotDir) await page.screenshot({ path: path.join(shotDir, 'live-review-queue-1280.png'), fullPage: true });
    check('1280px: no page errors', errors.length === 0, errors.join(' | '));
    await ctx.close();
  }

  // ---- the database: who and when; the queue is empty through the API too
  const rows = await (await fetch(`${url}/rest/v1/workout_sessions?id=in.(${sid.a},${sid.b})&select=id,reviewed_at,reviewed_by`, { headers: adminHeaders })).json();
  check('DB: both workouts reviewed by the trainer', Array.isArray(rows) && rows.length === 2 && rows.every((r) => r.reviewed_at && r.reviewed_by === trainerId));
  check('API: the queue is empty after both marks', ((await listReviewQueue(trainerApi)) || []).length === 0);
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
