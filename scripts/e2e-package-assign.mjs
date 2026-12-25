// Раунд 5 (DBA-M16, v1.26.0 флаг packageAssign; v1.27.0 packageAssignMany) on the DEPLOYED site and the hosted
// project — назначение пакета: assign_package creates the copy and the planned workouts (snapshots), one in-app
// notification per client; a client with an active package, a client without an active link, another trainer and
// the client are refused; all or nothing. unassign_package cancels the future planned workouts and keeps the
// completed one. In the browser the trainer opens the client card, «＋ Новый пакет» → the template → the prefilled
// form with the plan → «Назначить пакет»; the package card with remaining sessions shows for the trainer and the
// client; on a phone the form fits the screen.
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
import { listExercises } from '../js/supabase/workouts.js';
import { saveWorkout, savePackage } from '../js/supabase/package-templates.js';
import { assignPackage, unassignPackage, listTemplateClients, proposeSchedule, addDays } from '../js/supabase/package-assign.js';
import { verifyTestTrainer } from './lib/e2e-invite-helpers.mjs';

process.env.TZ = 'UTC';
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
const email = (who) => `dba-e2e-test+ci-${who}-${run}@example.com`;
const created = [];
const outcome = (p) => p.then(() => 'allowed', (e) => e?.cause?.code || e?.code || String(e?.message || e).slice(0, 80));

async function createUser(address, role, name) {
  const res = await fetch(`${url}/auth/v1/admin/users`, {
    method: 'POST', headers: adminHeaders,
    body: JSON.stringify({ email: address, password, email_confirm: true, user_metadata: { account_role: role, full_name: name } }),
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
async function browserSignIn(page, address) {
  await page.goto(`${base}account.html`);
  await page.waitForSelector('#status[data-state="signed-out"]', { timeout: 30000 });
  await page.fill('#signin-email', address);
  await page.fill('#signin-password', password);
  await page.click('#signin-btn');
  await page.waitForSelector('#status[data-state="signed-in"]', { timeout: 30000 });
}

const today = new Date().toISOString().slice(0, 10);
const browser = await chromium.launch();
let page = null;
const diag = [];
const watch = (p) => {
  p.on('console', (m) => { if (m.type() === 'error') diag.push(`console.error: ${m.text().slice(0, 200)}`); });
  p.on('pageerror', (e) => diag.push(`pageerror: ${String(e?.stack || e).slice(0, 400)}`));
};
try {
  const trainerId = await createUser(email('trainer'), 'trainer', 'Тренер Назначений');
  await verifyTestTrainer(url, adminHeaders, trainerId);
  const annaId = await createUser(email('anna'), 'client', 'Анна Назначение');
  const borisId = await createUser(email('boris'), 'client', 'Борис Назначение');
  const dinaId = await createUser(email('dina'), 'client', 'Дина Назначение');
  const strangerId = await createUser(email('stranger'), 'client', 'Чужой Клиент');
  const otherId = await createUser(email('other'), 'trainer', 'Другой Тренер');
  await verifyTestTrainer(url, adminHeaders, otherId);
  const api = {};
  for (const [k, who] of [['trainer', 'trainer'], ['anna', 'anna'], ['boris', 'boris'], ['dina', 'dina'], ['other', 'other']]) { api[k] = sb(); await signIn(api[k], { email: email(who), password }); }
  for (const [cid, capi] of [[annaId, api.anna], [borisId, api.boris], [dinaId, api.dina]]) {
    await respondTrainerClient(capi, (await requestTrainerClient(api.trainer, { trainerId, clientId: cid })).id, true);
  }
  await respondTrainerClient(api.anna, (await requestTrainerClient(api.other, { trainerId: otherId, clientId: annaId })).id, true);

  const [exA] = (await listExercises(api.trainer, '', { limit: 40 })).filter((e) => !e.owner_id && e.name && e.name.length <= 60);
  const w1 = await saveWorkout(api.trainer, { title: 'Назначение e2e: ноги', exercises: [{ name: exA.name, exerciseId: exA.id, sets: '3', reps: '10', weight: '', note: '' }] });
  const w2 = await saveWorkout(api.trainer, { title: 'Назначение e2e: спина', exercises: [{ name: exA.name, exerciseId: exA.id, sets: '2', reps: '12', weight: '', note: '' }] });
  const tpl = await savePackage(api.trainer, { name: 'Назначение e2e: старт', workoutIds: [w1, w2], sessionsTotal: 3, validDays: 14, note: 'e2e' });
  const plan = proposeSchedule({ workoutIds: [w1, w2], sessionsTotal: 3, startsOn: today, everyDays: 2 });

  // ---- the server
  const res = await assignPackage(api.trainer, { templateId: tpl, clientIds: [borisId], title: 'Назначение e2e: старт', sessionsTotal: 3, startsOn: today,
    endsOn: addDays(today, 13), paid: true, note: 'e2e', schedule: plan });
  const borisPkg = res.packages[0]?.package_id;
  const sessions = (await api.boris.from('workout_sessions').select('id, title, scheduled_on, status, assigned_package_id').eq('assigned_package_id', borisPkg).order('scheduled_on')).data || [];
  check('assign: the copy and three planned workouts by the plan, the client sees them', res.sessions === 3 && sessions.length === 3
    && sessions.map((s) => s.title).join() === ['Назначение e2e: ноги', 'Назначение e2e: спина', 'Назначение e2e: ноги'].join()
    && sessions.every((s) => s.status === 'planned') && sessions[2].scheduled_on === addDays(today, 4), JSON.stringify(sessions.map((s) => [s.title.slice(-5), s.scheduled_on])));
  const notes = (await api.boris.from('notifications').select('kind, client_package_id').eq('kind', 'package_assigned')).data || [];
  check('assign: one package_assigned notification for the client', notes.length === 1 && notes[0].client_package_id === borisPkg);
  const again = await outcome(assignPackage(api.trainer, { templateId: tpl, clientIds: [dinaId, borisId], title: 'x', sessionsTotal: 3, startsOn: today, schedule: plan }));
  const dinaNone = ((await api.dina.from('client_packages').select('id')).data || []).length === 0;
  check('a client with an active package is refused, all or nothing (the other client got nothing)', again === 'P0001' && dinaNone, again);
  check('a client without an active link is refused', await outcome(assignPackage(api.trainer, { templateId: tpl, clientIds: [strangerId], title: 'x', sessionsTotal: 1, startsOn: today })) === '42501');
  check('another trainer cannot assign the template', await outcome(assignPackage(api.other, { templateId: tpl, clientIds: [annaId], title: 'x', sessionsTotal: 1, startsOn: today })) === '42501');
  check('the client cannot assign or unassign', await outcome(assignPackage(api.boris, { templateId: tpl, clientIds: [borisId], title: 'x', sessionsTotal: 1, startsOn: today })) === '42501'
    && await outcome(unassignPackage(api.boris, borisPkg)) === '42501');
  const listed = await listTemplateClients(api.trainer, tpl);
  check('the clients of the template — left of total, paid', listed.length === 1 && listed[0].client_id === borisId && listed[0].sessions_left === 3 && listed[0].paid === true);
  // the first workout is done, then unassign
  const first = sessions[0];
  await fetch(`${url}/rest/v1/workout_sessions?id=eq.${first.id}`, { method: 'PATCH', headers: { ...adminHeaders, Prefer: 'return=minimal' }, body: JSON.stringify({ status: 'completed', completed_at: new Date().toISOString() }) });
  const un = await unassignPackage(api.trainer, borisPkg);
  const after = (await api.boris.from('workout_sessions').select('status').eq('assigned_package_id', borisPkg).order('scheduled_on')).data || [];
  check('unassign: future workouts cancelled, the completed one kept', un.cancelled === 2 && un.kept === 1 && after.map((s) => s.status).join() === 'completed,cancelled,cancelled', JSON.stringify(un));

  // ---- the trainer in the browser: Anna's card
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'UTC' });
  page = await ctx.newPage();
  watch(page);
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await browserSignIn(page, email('trainer'));
  await page.goto(`${base}#/trainees`);
  await page.waitForSelector('#nav a[href="#/packages"]', { state: 'attached', timeout: 30000 });
  await page.goto(`${base}#/trainees/${annaId}`);
  await page.waitForSelector('[data-pkg-none]', { timeout: 30000 });
  await page.click('[data-pkg-action="new"]');
  await page.waitForSelector(`[data-pkg-template="${tpl}"]`, { timeout: 30000 });
  await page.click(`[data-pkg-template="${tpl}"]`);
  await page.waitForSelector('form[data-pkg-assign-form]', { timeout: 30000 });
  check('browser: the prefilled form — title, 3 sessions, end = +13 days, three plan rows', await page.inputValue('#pa-title') === 'Назначение e2e: старт'
    && await page.inputValue('#pa-total') === '3' && await page.inputValue('#pa-end') === addDays(today, 13) && await page.locator('[data-plan-row]').count() === 3);
  if (shotDir) await page.screenshot({ path: path.join(shotDir, 'package-assign-1280.png'), fullPage: true });
  await page.click('form[data-pkg-assign-form] button[type="submit"]');
  const packageVisible = async page => {
    const block = page.locator('[data-pkg-block][data-pkg-id]');
    await block.locator('[data-pkg-remaining="3"]').waitFor({ timeout:30000 });
    return (await block.locator('.pkg-title b').innerText()) === 'Назначение e2e: старт'
      && (await block.locator('.pkg-remaining').innerText()).includes('Осталось 3 из 3')
      && await page.locator('[data-pkg-plaque]').count() === 0;
  };
  check('trainer: one package with the assigned title and 3 sessions left', await packageVisible(page));
  const annaSessions = (await api.anna.from('workout_sessions').select('id, trainer_id').not('assigned_package_id', 'is', null)).data || [];
  check('browser: the three workouts are in Anna\'s plan (this trainer\'s only)', annaSessions.length === 3 && annaSessions.every((s) => s.trainer_id === trainerId));
  // ---- v1.27.0 (packageAssignMany): the package card — Boris's closed copy is gone, Anna is listed;
  // «＋ Назначить клиенту» → Anna disabled («Завершите текущий пакет»), Boris + Dina picked → one call.
  if (await page.evaluate(() => !!window.DBA_FEATURES?.packageAssignMany)) {
    await page.goto(`${base}#/packages/${tpl}`);
    await page.waitForSelector('[data-pkg-tc]', { timeout: 30000 });
    check('package card: «Клиенты пакета» — Anna only (Boris unassigned), осталось 3 из 3', await page.locator('[data-pkg-tc]').count() === 1
      && (await page.textContent('[data-pkg-clients]')).includes('Анна Назначение') && (await page.textContent('[data-pkg-clients]')).includes('осталось 3 из 3'));
    await page.click('[data-pkg-assign-many]');
    await page.waitForSelector('[data-pkg-clients-pick]', { timeout: 30000 });
    check('assign screen: Anna (active package) is disabled, Boris and Dina free', await page.isDisabled(`[data-pkg-client="${annaId}"]`)
      && !(await page.isDisabled(`[data-pkg-client="${borisId}"]`)) && !(await page.isDisabled(`[data-pkg-client="${dinaId}"]`)));
    await page.check(`[data-pkg-client="${borisId}"]`);
    await page.check(`[data-pkg-client="${dinaId}"]`);
    await page.click('form[data-pkg-assign-form] button[type="submit"]');
    await page.waitForFunction(() => /^#\/packages\/[^/]+$/.test(location.hash) && document.querySelectorAll('[data-pkg-tc]').length === 3, null, { timeout: 30000 });
    const mine = async (capi) => ((await capi.from('client_packages').select('id, status, template_id').eq('status', 'active')).data || []);
    const [bp, dp] = [await mine(api.boris), await mine(api.dina)];
    check('assign many: Boris and Dina got an active copy of the template', bp.length === 1 && dp.length === 1 && bp[0].template_id === tpl && dp[0].template_id === tpl);
    // «Снять назначение» Dina, with the count
    await page.click(`[data-pkg-unassign="${dp[0].id}"]`);
    await page.waitForFunction(() => /Будет отменено 3 будущих тренировки/.test(document.querySelector('.pkg-tc-confirm')?.textContent || ''), null, { timeout: 30000 });
    check('unassign: the confirmation counts 3 future workouts', true);
    await page.click(`[data-pkg-unassign-confirm="${dp[0].id}"]`);
    await page.waitForFunction(() => document.querySelectorAll('[data-pkg-tc]').length === 2, null, { timeout: 30000 });
    const dinaLeft = (await api.dina.from('workout_sessions').select('status').eq('assigned_package_id', dp[0].id)).data || [];
    check('unassign from the card: Dina\'s three workouts cancelled, her copy closed', dinaLeft.length === 3 && dinaLeft.every((x) => x.status === 'cancelled')
      && (await mine(api.dina)).length === 0);
    if (shotDir) await page.screenshot({ path: path.join(shotDir, 'package-card-clients-1280.png'), fullPage: true });
  } else console.log('packageAssignMany is off on the site — the package card part skipped');
  check('browser: no page errors', errors.length === 0, errors.join('; ').slice(0, 300));
  await ctx.close();

  // ---- Anna on a phone: the package on «Мои тренировки»
  const pctx = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'UTC' });
  page = await pctx.newPage();
  watch(page);
  const perrors = [];
  page.on('pageerror', (e) => perrors.push(String(e)));
  await browserSignIn(page, email('anna'));
  await page.goto(`${base}#/client`);
  check('phone, client: same package and 3 sessions left without overflow', await packageVisible(page)
    && await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  if (shotDir) await page.screenshot({ path: path.join(shotDir, 'package-assign-client-390.png'), fullPage: true });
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
