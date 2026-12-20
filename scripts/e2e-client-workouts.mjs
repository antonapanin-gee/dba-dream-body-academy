// DBA-M06 правка 2 (owner-approved 2026-12-18) on the DEPLOYED site:
//   «Мои тренировки» of a client has two tabs («Тренировки тренера» / «Мои тренировки»);
//   the client builds their OWN workout from the catalogue (same constructor, no favourites),
//   runs it (fact per set + questionnaire) and «Повторить» it on a new date; every workout is
//   tagged «сам» / «от тренера»; the trainer sees the client's own workout tagged «создал сам»,
//   read-only — and the database refuses the trainer's edits of it.
//   Раунд 2, правка 5: the rows show the date left of the title, «завтра», and an overdue
//   planned workout (two days ago) first, «просрочена».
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
import { getSessionDetail, updateAssignedSession } from '../js/supabase/session-editor.js';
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
const trainerEmail = `dba-e2e-test+own-trainer-${run}@example.com`;
const clientEmail = `dba-e2e-test+own-client-${run}@example.com`;
const TRAINER_TITLE = 'Ноги от тренера (own e2e)';
const OWN_TITLE = 'Моя тренировка (own e2e)';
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
  const trainerId = await createUser(trainerEmail, 'trainer', 'E2E Тренер Своих');
  await verifyTestTrainer(url, adminHeaders, trainerId); // round 3 stage 1: new trainers start unverified
  const clientId = await createUser(clientEmail, 'client', 'E2E Клиент Своих');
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
  const exercises = (await listExercises(trainerApi, '', { limit: 40 })).filter((e) => e.name && e.name.length <= 40);
  const [exA, exB] = exercises;
  check('catalogue exercises available', !!exB, `${exA?.name}; ${exB?.name}`);
  const template = await createWorkoutTemplate(trainerApi, { title: TRAINER_TITLE, exercises: [{ exercise_id: exB.id, target_sets: 2, target_reps: 12, target_weight_kg: 20 }] });
  const trainerSessionId = await assignTemplate(trainerApi, { templateId: template.id, clientId, scheduledOn: day(1) });
  // раунд 2, правка 5: one more, two days ago and still planned -> «просрочена».
  const overdueSessionId = await assignTemplate(trainerApi, { templateId: template.id, clientId, scheduledOn: day(-2) });
  check('the trainer assigned a workout', !!trainerSessionId);

  // ---- the client, phone-sized: two tabs, create their own workout, run it, «Повторить».
  const cctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  page = await cctx.newPage();
  watch(page);
  const cerrors = [];
  page.on('pageerror', (e) => cerrors.push(String(e)));
  await browserSignIn(page, clientEmail);
  await page.goto(`${base}#/client`);
  await page.waitForSelector('[role="tablist"] [role="tab"]', { timeout: 30000 });
  const tabs = await page.locator('[role="tab"]').allTextContents();
  check('client: two tabs «Тренировки тренера» / «Мои тренировки»', tabs.length === 2 && tabs.some((t) => t.includes('Тренировки тренера')) && tabs.some((t) => t.includes('Мои тренировки')), tabs.join(' | '));
  await page.waitForSelector(`#client-tabpanel [data-session-row="${trainerSessionId}"]`, { timeout: 30000 });
  check('client: the trainer\'s workout is in «Тренировки тренера», tagged «от тренера»',
    await page.locator(`[data-session-row="${trainerSessionId}"] .src-tag[data-source="trainer"]`).count() === 1);
  // правка 5: the date on the left of the title (large, bold), «завтра», status under it;
  // the overdue one first, «просрочена».
  const when = await page.$$eval('#client-tabpanel [data-session-row]', (rows) => rows.map((r) => ({ id: r.dataset.sessionRow,
    rel: r.querySelector('.session-rel')?.textContent || '', status: r.querySelector('.session-status')?.textContent || '',
    overdue: r.classList.contains('is-overdue'),
    left: (r.querySelector('.session-date')?.getBoundingClientRect().right ?? 1e9) <= (r.querySelector('.session-row-title')?.getBoundingClientRect().left ?? 0) + 1,
    weight: Number(getComputedStyle(r.querySelector('.session-date') || r).fontWeight) })));
  check('client (правка 5): the overdue workout first, «просрочена»; then the one «завтра», «запланирована»', when.length === 2
    && when[0].id === overdueSessionId && when[0].overdue && when[0].status === 'просрочена'
    && when[1].id === trainerSessionId && when[1].rel === 'завтра' && when[1].status === 'запланирована' && !when[1].overdue, JSON.stringify(when));
  check('client (правка 5): the date stands left of the title, bold', when.every((w) => w.left && w.weight >= 700));
  if (shotDir) await page.screenshot({ path: path.join(shotDir, 'live-own-tab-trainer-390.png'), fullPage: true });
  await page.locator('[role="tab"][href="#/client?tab=own"]').tap();
  await page.waitForSelector('[data-tab-panel="own"] [data-own-create]', { timeout: 30000 });
  check('client: «Мои тренировки» is empty, with «＋ Создать тренировку»', !(await page.textContent('#client-tabpanel')).includes(TRAINER_TITLE));
  await page.locator('[data-own-create]').tap();
  await hashIs(page, /^#\/client\/workouts\/new$/);
  await page.waitForSelector('.exBlock', { timeout: 30000 });
  check('constructor: no favourites, no «Рекомендация клиенту», a date', await page.locator('[data-fav-picker]').count() === 0
    && await page.getByLabel('Рекомендация клиенту').count() === 0 && /^\d{4}-\d{2}-\d{2}$/.test(await page.inputValue('#sessionDate')));
  await page.fill('input[placeholder="Например, Тренировка ног"]', OWN_TITLE);
  await page.fill('#sessionDate', day(0));
  const input = page.locator('[data-ex-index="0"]');
  await input.click();
  await input.pressSequentially(exA.name.slice(0, Math.min(exA.name.length, 24)), { delay: 20 });
  await page.locator('.dba-ac-opt', { hasText: exA.name }).first().click({ timeout: 20000 });
  await page.waitForFunction((n) => document.querySelector('[data-ex-index="0"]')?.value === n, exA.name, { timeout: 20000 });
  const block = page.locator('.exBlock').nth(0);
  await block.locator('[data-ex-field="sets"]').fill('2');
  await block.getByLabel('Повторения').fill('10');
  await block.getByLabel('Вес').fill('25 кг');
  if (shotDir) await page.screenshot({ path: path.join(shotDir, 'live-own-new-390.png'), fullPage: true });
  await page.getByRole('button', { name: 'Создать тренировку' }).last().tap();
  await hashIs(page, /^#\/client\/sessions\/[0-9a-f-]{36}$/);
  const ownId = decodeURIComponent((await page.evaluate(() => location.hash)).split('/').pop());
  await page.waitForSelector('.session-run [data-own-repeat]', { timeout: 30000 });
  check('the own workout opens: «сам», «Редактировать», «Повторить»', (await page.textContent('.session-run')).includes(OWN_TITLE)
    && await page.locator('.session-run h1 .src-tag[data-source="client"]').count() === 1 && await page.locator('[data-own-edit]').count() === 1);
  if (shotDir) await page.screenshot({ path: path.join(shotDir, 'live-own-run-390.png'), fullPage: true });
  const own = await getSessionDetail(clientApi, ownId);
  check('database: source = client, no trainer, 2 × 10 · 25 of the catalogue exercise', own.source === 'client' && own.exercises.length === 1
    && own.exercises[0].exercise_id === exA.id && own.exercises[0].sets.length === 2 && own.exercises[0].sets[0].target_reps === 10
    && Number(own.exercises[0].sets[0].target_weight_kg) === 25, JSON.stringify({ source: own.source, ex: own.exercises.map((e) => [e.exercise_id, e.sets.length]) }));
  const ownRow = (await clientApi.from('workout_sessions').select('trainer_id, source').eq('id', ownId).single()).data;
  check('database: the own workout has no trainer', ownRow?.trainer_id === null && ownRow?.source === 'client', JSON.stringify(ownRow));

  // The trainer cannot change it — neither by the RPC nor by direct writes.
  let refused = '';
  try { await updateAssignedSession(trainerApi, { sessionId: ownId, title: 'взлом', exercises: [{ name: exA.name, exerciseId: exA.id, sets: '5', reps: '5', weight: '' }] }); } catch (e) { refused = e.message; }
  check('API: the trainer\'s edit is refused «Клиент создал эту тренировку сам»', /Клиент создал эту тренировку сам/.test(refused), refused);
  const setId = own.exercises[0].sets[0].id;
  const upd = await trainerApi.from('session_sets').update({ target_reps: 99 }).eq('id', setId).select('id');
  const del = await trainerApi.from('workout_sessions').delete().eq('id', ownId).select('id');
  check('API: the trainer\'s direct writes change nothing', !upd.data?.length && !del.data?.length, JSON.stringify({ upd: upd.data, del: del.data }));
  const trainerRead = await getSessionDetail(trainerApi, ownId);
  check('API: the trainer can read it', trainerRead.title === OWN_TITLE && trainerRead.exercises[0].sets[0].target_reps === 10);

  // Run it like a trainer's workout: tick both sets, finish with the questionnaire.
  await page.locator('[data-session-ex-open]').first().tap();
  await page.waitForSelector('[data-session-exercise]', { timeout: 30000 });
  await page.fill(`[data-set-reps="${setId}"]`, '11');
  await page.locator(`[data-set-done="${setId}"]`).tap();
  await page.waitForSelector('[data-set-row="1"][data-done="true"]', { timeout: 30000 });
  await page.locator(`[data-set-done="${own.exercises[0].sets[1].id}"]`).tap();
  await page.waitForSelector('[data-set-row="2"][data-done="true"]', { timeout: 30000 });
  await page.locator('.session-back').tap();
  await page.waitForSelector('[data-session-finish]', { timeout: 30000 });
  check('once started, «Редактировать» is gone, «Повторить» stays', await page.locator('[data-own-edit]').count() === 0 && await page.locator('[data-own-repeat]').count() === 1);
  await page.locator('[data-session-finish]').tap();
  await page.waitForSelector('#session-finish-form', { timeout: 30000 });
  await page.locator('[data-finish-scale="energy"] .finish-option', { hasText: '5' }).tap();
  await page.locator('[data-finish-scale="fatigue"] .finish-option', { hasText: '2' }).tap();
  await page.locator('[data-finish-scale="next"] .finish-option', { hasText: 'Так же' }).tap();
  await page.locator('[data-finish-submit]').tap();
  await page.waitForSelector('.session-run[data-status="completed"]', { timeout: 30000 });
  check('client: the own workout is «выполнена»', (await page.textContent('.session-run')).includes('выполнена'));
  if (shotDir) await page.screenshot({ path: path.join(shotDir, 'live-own-done-390.png'), fullPage: true });

  // «Повторить» -> a NEW workout with the same plan on another date.
  await page.locator('[data-own-repeat]').tap();
  await hashIs(page, /^#\/client\/workouts\/new\?repeat=/);
  await page.waitForFunction((n) => document.querySelector('[data-ex-index="0"]')?.value === n, exA.name, { timeout: 30000 });
  check('«Повторить» prefills title and exercise', await page.inputValue('input[placeholder="Например, Тренировка ног"]') === OWN_TITLE);
  await page.fill('#sessionDate', day(7));
  await page.getByRole('button', { name: 'Создать тренировку' }).last().tap();
  await page.waitForFunction((old) => /^#\/client\/sessions\//.test(location.hash) && !location.hash.endsWith(old), ownId, { timeout: 30000 });
  const repeatId = decodeURIComponent((await page.evaluate(() => location.hash)).split('/').pop());
  const repeated = await getSessionDetail(clientApi, repeatId);
  check('«Повторить» created a second own workout a week later, same plan', repeated.source === 'client' && repeated.scheduled_on === day(7)
    && repeated.exercises[0].exercise_id === exA.id && repeated.exercises[0].sets.length === 2 && repeated.status === 'planned', JSON.stringify({ on: repeated.scheduled_on, status: repeated.status }));
  await page.goto(`${base}#/client?tab=own`);
  await page.waitForSelector(`#client-tabpanel [data-session-row="${repeatId}"]`, { timeout: 30000 });
  const ownPanel = await page.textContent('#client-tabpanel');
  check('client: «Мои тренировки» lists both own workouts, tagged «сам», not the trainer\'s', await page.locator(`[data-session-row="${ownId}"] .src-tag[data-source="client"]`).count() === 1
    && await page.locator(`[data-session-row="${repeatId}"] .src-tag[data-source="client"]`).count() === 1 && !ownPanel.includes(TRAINER_TITLE));
  check('client: one «Прогресс» with «сам 1»', (await page.textContent('[data-week-source]')).includes('сам 1'), await page.textContent('[data-week-source]'));
  if (shotDir) await page.screenshot({ path: path.join(shotDir, 'live-own-tab-own-390.png'), fullPage: true });
  check('client: no page errors', cerrors.length === 0, cerrors.join(' | '));
  await cctx.close();

  // ---- the trainer: the client's own workouts tagged «создал сам», read-only.
  const progress = (await trainerApi.rpc('get_trainee_progress', { p_client_id: clientId })).data;
  const rows = [...(progress?.upcoming || []), ...(progress?.recent || [])];
  check('progress: source on rows, completed_self counted', rows.find((r) => r.id === ownId)?.source === 'client' && rows.find((r) => r.id === trainerSessionId)?.source === 'trainer'
    && (progress?.weeks || []).reduce((n, w) => n + Number(w.completed_self || 0), 0) === 1, JSON.stringify(progress?.weeks?.slice(-2)));
  const tctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const tpage = await tctx.newPage();
  watch(tpage);
  const terrors = [];
  tpage.on('pageerror', (e) => terrors.push(String(e)));
  await browserSignIn(tpage, trainerEmail);
  await tpage.goto(`${base}#/trainees/${clientId}`);
  await tpage.waitForSelector(`[data-session-row="${repeatId}"]`, { timeout: 30000 });
  check('trainer card: own workouts tagged «создал сам», the assigned one «от тренера»', (await tpage.textContent(`[data-session-row="${repeatId}"] .src-tag`)).includes('создал сам')
    && (await tpage.textContent(`[data-session-row="${trainerSessionId}"] .src-tag`)).includes('от тренера'));
  if (shotDir) await tpage.screenshot({ path: path.join(shotDir, 'live-own-trainer-card-1280.png'), fullPage: true });
  await tpage.locator(`[data-session-row="${repeatId}"]`).click();
  await tpage.waitForSelector('.session-detail', { timeout: 30000 });
  check('trainer: the opened own workout has no «Редактировать», with the explanation', await tpage.locator('[data-session-edit]').count() === 0
    && (await tpage.textContent('.session-detail h1')).includes('создал сам')
    && (await tpage.textContent('#app')).includes('Клиент создал эту тренировку сам — редактировать её может только он'));
  if (shotDir) await tpage.screenshot({ path: path.join(shotDir, 'live-own-trainer-view-1280.png'), fullPage: true });
  await tpage.goto(`${base}#/trainees/${clientId}/sessions/${trainerSessionId}`);
  await tpage.waitForSelector('.session-detail', { timeout: 30000 });
  check('trainer: their own assigned workout still has «Редактировать тренировку»', await tpage.getByRole('button', { name: 'Редактировать тренировку' }).count() === 1);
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
