// Раунд 3, этап 3 (v1.10.0) on the DEPLOYED site and the hosted project — DBA-M18 «Отчёт о прогрессе»:
//   the trainer opens «Отчёт о прогрессе» in the client card: the default report (4 weeks: done of due,
//   tonnage, the weight change, working weights) has NO photos and NO package; ticking «Фото» brings the
//   first / last photo through signed links, ticking «Пакет» the package; «Печать / сохранить PDF» writes
//   the export to the journal (who, period, sections) and prints; the print layout is rendered to a
//   real PDF (Chromium page.pdf) that holds only the sheet. M18-2 «Скачать PDF» downloads a file built
//   in the browser; pdfjs reads it back (text in Cyrillic, page numbers, the 2 ticked photos, nothing
//   from the questionnaire). The client opens their own report (390 px) and «Кто выгружал мои отчёты».
//   A former trainer (the link ended) is refused. When the client hides photos from the trainer, the
//   trainer's report says so and carries none. A stranger gets 42501 and sees no journal rows.
// Temporary users are created and deleted with the admin key (the photos are removed from Storage);
// everything the app does uses the public key. No e-mail is sent (…@example.com).
//
// Env: DEPLOYED_URL, SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_ADMIN_KEY (masked, CI only); SHOT_DIR (optional).
import { chromium } from 'playwright';
import { createClient } from '@supabase/supabase-js';
import { randomBytes } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createDbaClient } from '../js/supabase/client.js';
import { signIn } from '../js/supabase/auth.js';
import { endTrainerClient, requestTrainerClient, respondTrainerClient } from '../js/supabase/accounts.js';
import { createWorkoutTemplate, listExercises } from '../js/supabase/workouts.js';
import { assignTemplate } from '../js/supabase/trainee-assign.js';
import { getSessionDetail } from '../js/supabase/session-editor.js';
import { completeMySession, saveSetFact, startMySession } from '../js/supabase/session-run.js';
import { createPackage } from '../js/supabase/packages.js';
import { uploadProgressPhoto, setPhotosVisible } from '../js/supabase/progress-photos.js';
import { getProgressReport, listReportExports, logReportExport, reportDefaultSections } from '../js/supabase/progress-report.js';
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
const trainerEmail = `dba-e2e-test+rep-trainer-${run}@example.com`;
const clientEmail = `dba-e2e-test+rep-client-${run}@example.com`;
const otherEmail = `dba-e2e-test+rep-other-${run}@example.com`;
const created = [];
const utcDay = (d) => d.toISOString().slice(0, 10);
const daysAgo = (n) => new Date(Date.now() - n * 864e5);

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
const noPrint = () => { window.__printed = 0; window.print = () => { window.__printed += 1; }; };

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
  const trainerId = await createUser(trainerEmail, 'trainer', 'Тренер Отчётов');
  await verifyTestTrainer(url, adminHeaders, trainerId);
  clientId = await createUser(clientEmail, 'client', 'Клиент Отчётов');
  await createUser(otherEmail, 'client', 'Посторонний Отчёт');
  check('temporary trainer, client and a stranger created', true);
  const trainerApi = sb();
  await signIn(trainerApi, { email: trainerEmail, password });
  const link = await requestTrainerClient(trainerApi, { trainerId, clientId });
  const clientApi = sb();
  await signIn(clientApi, { email: clientEmail, password });
  await respondTrainerClient(clientApi, link.id, true);
  const otherApi = sb();
  await signIn(otherApi, { email: otherEmail, password });

  // Data for the period: two workouts due (yesterday — left planned; today — done 10 × 20 kg),
  // the weight 70 → 68,5 kg, two photos, an active package.
  const [exA] = (await listExercises(trainerApi, '', { limit: 20 })).filter((e) => e.name);
  const template = await createWorkoutTemplate(trainerApi, { title: 'Отчёт e2e', exercises: [{ exercise_id: exA.id, target_sets: 1, target_reps: 10, target_weight_kg: 20 }] });
  await assignTemplate(trainerApi, { templateId: template.id, clientId, scheduledOn: utcDay(daysAgo(1)) });
  const doneId = await assignTemplate(trainerApi, { templateId: template.id, clientId, scheduledOn: utcDay(new Date()) });
  const done = await getSessionDetail(clientApi, doneId);
  await startMySession(clientApi, done);
  await saveSetFact(clientApi, { setId: done.exercises[0].sets[0].id, reps: '10', weight: '20' });
  await completeMySession(clientApi, { sessionId: doneId, energy: 4, fatigue: 3, nextLoad: 'same' });
  for (const [when, kg] of [[daysAgo(10), 70], [new Date(), 68.5]]) {
    const { error } = await clientApi.from('body_measurements').insert({ client_id: clientId, measured_at: when.toISOString(), weight_kg: kg, source: 'manual' });
    if (error) throw new Error(`cannot record the weight: ${error.message}`);
  }
  const shotPage = await browser.newPage({ viewport: { width: 60, height: 80 } });
  for (const [n, color] of [[12, '#c8e27a'], [1, '#7aa7e2']]) {
    await shotPage.setContent(`<body style="margin:0;background:${color}"></body>`);
    const jpeg = await shotPage.screenshot({ type: 'jpeg', quality: 70 });
    await uploadProgressPhoto(clientApi, new Blob([jpeg], { type: 'image/jpeg' }), { takenOn: utcDay(daysAgo(n)), angle: 'front', width: 60, height: 80 });
  }
  await shotPage.close();
  await createPackage(trainerApi, { clientId, title: 'Пакет 8 (e2e)', sessionsTotal: 8, paid: true });
  check('period data: 2 workouts due (1 done), weight 70 → 68,5, 2 photos, a package', true);

  // ---- the trainer, desktop
  const tctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'UTC' });
  await tctx.addInitScript(noPrint);
  page = await tctx.newPage();
  watch(page);
  const terrors = [];
  page.on('pageerror', (e) => terrors.push(String(e)));
  await browserSignIn(page, trainerEmail);
  await page.goto(`${base}#/trainees/${clientId}`);
  await page.waitForSelector('[data-report-link]', { timeout: 30000 });
  check('trainer card: «Отчёт о прогрессе»', await page.getAttribute('[data-report-link]', 'href') === `#/trainees/${clientId}/report`);
  await page.click('[data-report-link]');
  await page.waitForSelector('[data-report-sheet]', { timeout: 30000 });
  const sheet = await page.textContent('[data-report-sheet]');
  check('report: header — client, trainer, period of 4 weeks', (await page.textContent('[data-report-client]')) === 'Клиент Отчётов' && sheet.includes('тренер Тренер Отчётов'), sheet.slice(0, 160));
  check('report: done 1 of 2, 50 %, tonnage 200 кг', (await page.textContent('[data-report-done]')) === '1' && sheet.includes('из 2') && sheet.includes('50 %') && sheet.includes('200 кг'));
  check('report: weight −1,5 кг (70 → 68,5)', (await page.textContent('[data-report-delta]')).includes('−1,5 кг') && sheet.includes('70 → 68,5'));
  check('report: the exercise with 20 кг × 10', await page.locator('[data-report-exercise]').count() === 1 && (await page.textContent('[data-report-exercise]')).includes('20 кг × 10'));
  check('report: by default NO photos and NO package', await page.locator('[data-report-sec="photos"]').count() === 0 && await page.locator('[data-report-sec="package"]').count() === 0
    && !(await page.isChecked('input[name="sec-photos"]')) && !(await page.isChecked('input[name="sec-package"]')));
  if (shotDir) await page.screenshot({ path: path.join(shotDir, 'report-trainer-1280.png'), fullPage: true });
  await page.check('input[name="sec-photos"]');
  await page.waitForSelector('[data-report-photo]', { timeout: 30000 });
  await page.waitForFunction(() => [...document.querySelectorAll('[data-report-photo]')].every((i) => i.complete && i.naturalWidth > 0), null, { timeout: 30000 });
  check('«Фото» ticked: first and last photo by signed links', await page.locator('[data-report-photo]').count() === 2
    && (await page.getAttribute('[data-report-photo] >> nth=0', 'src')).includes('/object/sign/progress-photos/'));
  await page.check('input[name="sec-package"]');
  await page.waitForFunction(() => document.querySelector('[data-report-sec="package"]')?.textContent.includes('Пакет 8 (e2e)'), null, { timeout: 30000 });
  const pkgText = await page.textContent('[data-report-sec="package"]');
  check('«Пакет» ticked: the package — of 8, paid', /из 8; оплачен/.test(pkgText), pkgText.trim().slice(0, 120));
  await page.uncheck('input[name="sec-weeks"]');
  await page.waitForSelector('[data-report-sec="weeks"]', { state: 'detached', timeout: 15000 });
  await page.click('[data-report-print]');
  await page.waitForFunction(() => window.__printed === 1, null, { timeout: 30000 });
  check('«Печать / сохранить PDF»: the print dialog and the journal message', (await page.textContent('.report-message')).includes('журнал'));
  const tExports = await listReportExports(trainerApi, clientId);
  check('journal: one export — trainer, period, the shown sections', tExports.length === 1 && tExports[0].generated_by === trainerId && tExports[0].generated_by_name === 'Тренер Отчётов'
    && JSON.stringify(tExports[0].sections) === JSON.stringify(['summary', 'weight', 'exercises', 'photos', 'package']), JSON.stringify(tExports.map((x) => x.sections)));
  // M18-2 «Скачать PDF»: a real file built in the browser — read back with pdfjs
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.click('[data-report-download]')]);
  const file = new Uint8Array(await readFile(await download.path()));
  if (shotDir) await writeFile(path.join(shotDir, 'report-download.pdf'), file);
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({ data: file.slice(), useSystemFonts: false }).promise;
  let pdfText = '', images = 0;
  for (let n = 1; n <= doc.numPages; n++) {
    const pg = await doc.getPage(n);
    pdfText += ` ${(await pg.getTextContent()).items.map((i) => i.str).join(' ')}`;
    images += (await pg.getOperatorList()).fnArray.filter((f) => f === pdfjs.OPS.paintImageXObject).length;
  }
  check(`«Скачать PDF»: «${download.suggestedFilename()}», a real PDF of ${doc.numPages} page(s)`, Buffer.from(file.subarray(0, 5)).toString() === '%PDF-'
    && /^DBA-otchet-Klient-Otchetov-\d{4}-\d{2}-\d{2}-\d{4}-\d{2}-\d{2}\.pdf$/.test(download.suggestedFilename()) && doc.numPages >= 1 && doc.numPages <= 4);
  check('PDF text: «Отчёт о прогрессе», the client, the trainer, «стр. 1 из», Cyrillic as text', pdfText.includes('Отчёт о прогрессе') && pdfText.includes('Клиент Отчётов')
    && pdfText.includes('Тренер Отчётов') && pdfText.includes('стр. 1 из') && pdfText.includes('−1,5 кг'), pdfText.slice(0, 160));
  check('PDF: the two ticked photos are in the file, nothing from the questionnaire', images === 2 && !/анкет|PAR-Q|давлен|травм/i.test(pdfText), `images ${images}`);
  const tExports2 = await listReportExports(trainerApi, clientId);
  check('journal: the download is the second export', tExports2.length === 2 && (await page.textContent('.report-message')).includes('PDF скачан'));
  // the print layout as a real PDF: only the sheet
  await page.emulateMedia({ media: 'print' });
  check('print layout: only the sheet is visible', await page.isVisible('[data-report-sheet]') && !(await page.isVisible('form[data-report-form]')) && !(await page.isVisible('.report-back')));
  const pdf = await page.pdf({ format: 'A4', printBackground: true });
  check('print → PDF: a real PDF of 1–3 A4 pages', pdf.subarray(0, 5).toString() === '%PDF-' && pdf.length > 20000
    && [1, 2, 3].includes((pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length), `${pdf.length} bytes`);
  if (shotDir) await writeFile(path.join(shotDir, 'report-trainer.pdf'), pdf);
  await page.emulateMedia({ media: 'screen' });
  check('trainer: no page errors', terrors.length === 0, terrors.join('; '));

  // ---- the client, phone: their own report and the journal
  const cctx = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'UTC' });
  await cctx.addInitScript(noPrint);
  const cpage = await cctx.newPage();
  watch(cpage);
  const cerrors = [];
  cpage.on('pageerror', (e) => cerrors.push(String(e)));
  page = cpage;
  await browserSignIn(cpage, clientEmail);
  await cpage.goto(`${base}#/client`);
  await cpage.waitForSelector('[data-report-link]', { timeout: 30000 });
  await cpage.click('[data-report-link]');
  await cpage.waitForSelector('[data-report-sheet]', { timeout: 30000 });
  check('client 390px: «Мой отчёт о прогрессе», done 1, −1,5 кг', (await cpage.textContent('#app h1')).includes('Мой отчёт')
    && (await cpage.textContent('[data-report-done]')) === '1' && (await cpage.textContent('[data-report-delta]')).includes('−1,5'));
  check('client 390px: no horizontal overflow', await cpage.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  if (shotDir) await cpage.screenshot({ path: path.join(shotDir, 'report-client-390.png'), fullPage: true });
  const cExports = await listReportExports(clientApi, clientId);
  check('client: sees who exported their report (the trainer)', cExports.length === 2 && cExports.every((x) => x.generated_by_name === 'Тренер Отчётов'));
  await cpage.waitForSelector('[data-report-journal] [data-report-exports]', { timeout: 30000 });
  check('client 390px: «Кто выгружал мои отчёты» lists the trainer twice', (await cpage.locator('[data-report-exports] li').count()) === 2
    && (await cpage.textContent('[data-report-journal]')).includes('Тренер Отчётов'));
  check('client: no page errors', cerrors.length === 0, cerrors.join('; '));

  // ---- the client hides photos: the trainer's report carries none
  await setPhotosVisible(clientApi, false);
  const hidden = await getProgressReport(trainerApi, { clientId, from: utcDay(daysAgo(27)), to: utcDay(new Date()), photos: true });
  check('photos hidden by the client: the trainer gets photos_hidden, no photos', hidden.photos === null && hidden.photos_hidden === true);
  const own = await getProgressReport(clientApi, { clientId, from: utcDay(daysAgo(27)), to: utcDay(new Date()), photos: true });
  check('the client still gets their own photos', own.photos?.count === 2);
  check('the report carries nothing from the questionnaire', !/intake|medical|injur|pressure/i.test(JSON.stringify(own)));

  // ---- a former trainer: the link ends, the report is refused, their own journal stays
  await endTrainerClient(trainerApi, link.id);
  const former = await getProgressReport(trainerApi, { clientId, from: utcDay(daysAgo(27)), to: utcDay(new Date()) }).then(() => 'allowed', (e) => e?.code || String(e?.message || e));
  check('former trainer: get_progress_report refused (42501)', former === '42501' || /only the client or their active trainer/.test(former), former);
  check('former trainer: still sees the exports they made', (await listReportExports(trainerApi, clientId)).length === 2);

  // ---- a stranger
  const strangerReport = await getProgressReport(otherApi, { clientId, from: utcDay(daysAgo(27)), to: utcDay(new Date()) }).then(() => 'allowed', (e) => e?.code || String(e?.message || e));
  check('stranger: get_progress_report refused (42501)', strangerReport === '42501' || /only the client or their active trainer/.test(strangerReport), strangerReport);
  const strangerLog = await logReportExport(otherApi, { clientId, from: utcDay(daysAgo(27)), to: utcDay(new Date()), sections: reportDefaultSections() }).then(() => 'allowed', (e) => e?.code || 'refused');
  check('stranger: log_report_export refused', strangerLog !== 'allowed', strangerLog);
  check('stranger: no journal rows', (await listReportExports(otherApi, clientId)).length === 0);
} catch (err) {
  check('scenario ran to the end', false, String(err?.message || err).split('\n')[0]);
  if (page) {
    const state = await page.evaluate(() => ({ hash: location.hash, h1: document.querySelector('#app h1')?.textContent || '', msg: document.querySelector('.report-message, [data-report-error]')?.textContent || '' }))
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
      check('the test photos removed from Storage', !!del?.ok);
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
