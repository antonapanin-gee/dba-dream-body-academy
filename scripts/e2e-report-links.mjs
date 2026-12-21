// Раунд 4, этап 2, пункт 6 (v1.19.0) on the DEPLOYED site and the hosted project — DBA-M18 «Ссылка на отчёт»:
//   the client makes a link to a snapshot of their progress report (7/14/30 days, 14 by default, never photos);
//   the link opens report.html without signing in (anon key only) and shows only the chosen sections; every
//   opening is counted; the client sees the list and revokes a link, after which the page says «Отчёт
//   недоступен». The trainer and a stranger cannot make a link for the client, cannot see the client's links
//   and cannot revoke them; a stranger's token, a malformed token, 60 days and photos are refused; the token
//   hash and the snapshot are not readable through the API. The link is written to «Кто выгружал мои отчёты».
// Temporary users are created and deleted with the admin key; everything the app does uses the public key.
// No e-mail is sent (…@example.com). No photos are uploaded.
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
import { completeMySession, saveSetFact, startMySession } from '../js/supabase/session-run.js';
import { listReportExports } from '../js/supabase/progress-report.js';
import { createReportLink, getSharedReport, listReportLinks, revokeReportLink } from '../js/supabase/report-links.js';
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
const trainerEmail = `dba-e2e-test+rl-trainer-${run}@example.com`;
const clientEmail = `dba-e2e-test+rl-client-${run}@example.com`;
const otherEmail = `dba-e2e-test+rl-other-${run}@example.com`;
const created = [];
const utcDay = (d) => d.toISOString().slice(0, 10);
const daysAgo = (n) => new Date(Date.now() - n * 864e5);
/** The SQLSTATE of a refused call, or 'allowed'. */
const outcome = (p) => p.then(() => 'allowed', (e) => e?.cause?.code || e?.code || String(e?.message || e).slice(0, 80));
/** Never print a token: only its shape. */
const shape = (t) => (typeof t === 'string' ? `${t.length} chars, ${/^[A-Za-z0-9_-]+$/.test(t) ? 'base64url' : 'other'}` : typeof t);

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

const browser = await chromium.launch();
let page = null;
const diag = [];
const watch = (p) => {
  p.on('console', (m) => { if (['error', 'warning'].includes(m.type())) diag.push(`console.${m.type()}: ${m.text().slice(0, 200)}`); });
  p.on('pageerror', (e) => diag.push(`pageerror: ${String(e?.stack || e).slice(0, 400)}`));
  p.on('response', (r) => { if (r.status() >= 400) diag.push(`http ${r.status()}: ${r.url().replace(/[?#].*/, '')}`); });
};
try {
  const trainerId = await createUser(trainerEmail, 'trainer', 'Тренер Ссылок');
  await verifyTestTrainer(url, adminHeaders, trainerId);
  const clientId = await createUser(clientEmail, 'client', 'Клиент Ссылок');
  await createUser(otherEmail, 'client', 'Посторонний Ссылок');
  check('temporary trainer, client and a stranger created', true);
  const trainerApi = sb();
  await signIn(trainerApi, { email: trainerEmail, password });
  const link = await requestTrainerClient(trainerApi, { trainerId, clientId });
  const clientApi = sb();
  await signIn(clientApi, { email: clientEmail, password });
  await respondTrainerClient(clientApi, link.id, true);
  const otherApi = sb();
  await signIn(otherApi, { email: otherEmail, password });
  const anonApi = sb();

  // Period data: one workout done today (10 × 20 kg), the weight 70 → 68,5 kg.
  const [exA] = (await listExercises(trainerApi, '', { limit: 20 })).filter((e) => e.name);
  const template = await createWorkoutTemplate(trainerApi, { title: 'Ссылка e2e', exercises: [{ exercise_id: exA.id, target_sets: 1, target_reps: 10, target_weight_kg: 20 }] });
  const doneId = await assignTemplate(trainerApi, { templateId: template.id, clientId, scheduledOn: utcDay(new Date()) });
  const done = await getSessionDetail(clientApi, doneId);
  await startMySession(clientApi, done);
  await saveSetFact(clientApi, { setId: done.exercises[0].sets[0].id, reps: '10', weight: '20' });
  await completeMySession(clientApi, { sessionId: doneId, energy: 4, fatigue: 3, nextLoad: 'same' });
  for (const [when, kg] of [[daysAgo(10), 70], [new Date(), 68.5]]) {
    const { error } = await clientApi.from('body_measurements').insert({ client_id: clientId, measured_at: when.toISOString(), weight_kg: kg, source: 'manual' });
    if (error) throw new Error(`cannot record the weight: ${error.message}`);
  }
  check('period data: 1 workout done (10 × 20 kg), weight 70 → 68,5', true);

  // ---- API: who may make a link, and what is refused
  const from = utcDay(daysAgo(27)), to = utcDay(new Date());
  const all = { summary: true, weight: true, exercises: true, weeks: true, photos: false, package: false };
  check('trainer cannot make a link for the client (42501)', await outcome(createReportLink(trainerApi, { clientId, from, to, sections: all })) === '42501');
  check('stranger cannot make a link for the client (42501)', await outcome(createReportLink(otherApi, { clientId, from, to, sections: all })) === '42501');
  check('anon cannot make a link', await outcome(createReportLink(anonApi, { clientId, from, to, sections: all })) !== 'allowed');
  check('60 days are refused (22023)', await outcome(createReportLink(clientApi, { clientId, from, to, sections: all, days: 60 })) === '22023');
  const photos = await outcome(clientApi.rpc('create_report_link', { p_client_id: clientId, p_from: from, p_to: to, p_sections: ['summary', 'photos'], p_days: 14 })
    .then((r) => { if (r.error) throw Object.assign(new Error(r.error.message), { cause: r.error }); }));
  check('photos are refused (22023)', photos === '22023', photos);

  const api = await createReportLink(clientApi, { clientId, from, to, sections: { ...all, exercises: false, weeks: false } });
  const days = (Date.parse(api.expires_at) - Date.now()) / 864e5;
  check('client: a link — token 43 chars base64url, 14 days, sections summary + weight', /^[A-Za-z0-9_-]{43}$/.test(api.token) && days > 13.9 && days < 14.1
    && JSON.stringify(api.sections) === '["summary","weight"]', `${shape(api.token)}, ${days.toFixed(2)} d, ${JSON.stringify(api.sections)}`);
  const shared = await getSharedReport(anonApi, api.token);
  check('anon opens it: the client, the weight, no exercises / weeks / photos / package', shared.report?.client?.full_name === 'Клиент Ссылок'
    && Array.isArray(shared.report?.weight) && shared.report.weight.length === 2 && !('exercises' in shared.report) && !('weeks' in shared.report)
    && !('photos' in shared.report) && !('package' in shared.report) && shared.report?.summary?.completed === 1, JSON.stringify(Object.keys(shared.report || {})));
  check('stranger signed in opens it the same way', (await getSharedReport(otherApi, api.token)).report?.client?.full_name === 'Клиент Ссылок');
  const bad = api.token.slice(0, 42) + (api.token[42] === 'A' ? 'B' : 'A');
  check('a wrong token → P0002', await outcome(getSharedReport(anonApi, bad)) === 'P0002');
  check('a malformed token → P0002', await outcome(getSharedReport(anonApi, 'short')) === 'P0002');

  const mine = await listReportLinks(clientApi, clientId);
  const row = (mine || []).find((l) => l.id === api.id);
  check('client: the link in the list, opened 2 times', !!row && row.view_count === 2 && !!row.last_viewed_at && row.created_by === clientId, JSON.stringify(row && { v: row.view_count }));
  check('trainer and stranger see no client links', (await listReportLinks(trainerApi, clientId)).length === 0 && (await listReportLinks(otherApi, clientId)).length === 0);
  const hash = await clientApi.from('report_links').select('token_hash').eq('id', api.id);
  const snap = await clientApi.from('report_links').select('snapshot').eq('id', api.id);
  check('token hash and snapshot are not readable through the API', !!hash.error && !!snap.error, `${hash.error?.code} / ${snap.error?.code}`);
  const anonRows = await anonApi.from('report_links').select('id').eq('id', api.id);
  check('anon reads no link rows', !!anonRows.error || (anonRows.data || []).length === 0);
  check('stranger cannot revoke (42501)', await outcome(revokeReportLink(otherApi, api.id)) === '42501');
  check('trainer cannot revoke the client\'s link (42501)', await outcome(revokeReportLink(trainerApi, api.id)) === '42501');
  const journal = await listReportExports(clientApi, clientId);
  check('«Кто выгружал мои отчёты»: the link is written (kind link)', journal.some((j) => j.kind === 'link'), JSON.stringify(journal.map((j) => j.kind)));

  // ---- the client in the browser: make a link, open it signed out, revoke it
  for (const width of [390, 1280]) {
    const ctx = await browser.newContext({ viewport: { width, height: 900 }, timezoneId: 'UTC' });
    await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(base).origin });
    page = await ctx.newPage();
    watch(page);
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await browserSignIn(page, clientEmail);
    await page.goto(`${base}#/client/report`);
    await page.waitForSelector('[data-report-sheet]', { timeout: 30000 });
    await page.waitForSelector('[data-report-links], [data-report-links-empty]', { timeout: 30000 });
    check(`${width}px: «Ссылка на отчёт» — 14 days by default`, await page.inputValue('[data-report-link-days]') === '14');
    if (width === 390) await page.selectOption('[data-report-link-days]', '7');
    await page.click('[data-report-link-create]');
    await page.waitForSelector('[data-report-link-url]', { timeout: 30000 });
    const address = await page.inputValue('[data-report-link-url]');
    check(`${width}px: the address is ${base}report.html#t=<43>`, address.startsWith(`${base}report.html#t=`) && /#t=[A-Za-z0-9_-]{43}$/.test(address), shape(address.split('#t=')[1]));
    check(`${width}px: no horizontal overflow (report + link)`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    if (shotDir) await page.screenshot({ path: path.join(shotDir, `report-link-${width}.png`), fullPage: true });

    // A fresh context: nobody signed in.
    const visitor = await browser.newContext({ viewport: { width, height: 900 }, timezoneId: 'UTC' });
    const vp = await visitor.newPage();
    watch(vp);
    const verrors = [];
    vp.on('pageerror', (e) => verrors.push(String(e)));
    const authCalls = [];
    vp.on('request', (r) => { if (/\/auth\/v1\/(token|user)/.test(r.url())) authCalls.push(r.url().replace(/[?#].*/, '')); });
    await vp.goto(address);
    await vp.waitForSelector('[data-report-sheet], [data-shared-error]', { timeout: 30000 });
    const vsheet = await vp.textContent('[data-report-sheet]').catch(() => '');
    check(`${width}px signed out: report.html shows the client's report`, vsheet.includes('Клиент Ссылок') && vsheet.includes('тренер Тренер Ссылок'), vsheet.slice(0, 120));
    check(`${width}px signed out: expiry note, «Скачать PDF», no sign-in calls, no stored session`, (await vp.textContent('[data-shared-expiry]')).includes('Ссылка действует до')
      && await vp.locator('[data-shared-download]').count() === 1 && authCalls.length === 0
      && await vp.evaluate(() => Object.keys(localStorage).filter((k) => k.includes('auth')).length) === 0, authCalls.join(' '));
    check(`${width}px signed out: no horizontal overflow`, await vp.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    if (shotDir) await vp.screenshot({ path: path.join(shotDir, `shared-report-${width}.png`), fullPage: true });
    if (width === 1280) {
      const dl = vp.waitForEvent('download', { timeout: 60000 });
      await vp.click('[data-shared-download]');
      const file = await dl;
      check('signed out: «Скачать PDF» gives a .pdf', /\.pdf$/.test(file.suggestedFilename()), file.suggestedFilename().replace(/[^.]+(?=\.pdf$)/, '…'));
    }

    // Revoke it from the client's list; the visitor's page then says «Отчёт недоступен».
    await page.reload();
    await page.waitForSelector('[data-report-links]', { timeout: 30000 });
    const fresh = await page.getAttribute('[data-report-links] li:first-child', 'data-report-link-row');
    check(`${width}px: the new link is first, «действует», 0 → 1 opening`, await page.getAttribute('[data-report-links] li:first-child', 'data-state') === 'active'
      && (await page.textContent('[data-report-links] li:first-child')).includes('1 открытие'), (await page.textContent('[data-report-links] li:first-child')).replace(/\s+/g, ' ').slice(0, 160));
    await page.click(`[data-report-link-revoke="${fresh}"]`);
    await page.waitForFunction((id) => document.querySelector(`[data-report-link-row="${id}"]`)?.getAttribute('data-state') === 'revoked', fresh, { timeout: 30000 });
    check(`${width}px: «Отозвать» → «отозвана»`, (await page.textContent(`[data-report-link-row="${fresh}"]`)).includes('отозвана'));
    await vp.reload();
    await vp.waitForSelector('[data-shared-error]', { timeout: 30000 });
    check(`${width}px signed out: after revoking → «Отчёт недоступен», no report`, (await vp.textContent('[data-shared-error]')).includes('Ссылка недействительна')
      && await vp.locator('[data-report-sheet]').count() === 0);
    check(`${width}px: no page errors`, errors.length === 0 && verrors.length === 0, [...errors, ...verrors].join('; ').slice(0, 300));
    await visitor.close();
    await ctx.close();
    page = null;
  }

  // The API link made above: revoke by the client → closed for everyone.
  await revokeReportLink(clientApi, api.id);
  check('client revokes the API link → anon gets P0002', await outcome(getSharedReport(anonApi, api.token)) === 'P0002');
  check('the list says «отозвана» for it', ((await listReportLinks(clientApi, clientId)) || []).find((l) => l.id === api.id)?.revoked_at != null);
} catch (err) {
  check('scenario ran to the end', false, String(err?.message || err).split('\n')[0]);
  if (page) {
    const state = await page.evaluate(() => ({ hash: location.hash, h1: document.querySelector('#app h1')?.textContent || '', msg: document.querySelector('[data-report-link] [role="alert"]')?.textContent || '' }))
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
