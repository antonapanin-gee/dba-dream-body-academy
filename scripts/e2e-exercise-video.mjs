// Раунд 4, этап 2, пункт 3 (v1.22.0) on the DEPLOYED site and the hosted project — «Видео-пример»:
//   the trainer sets a link on an own catalogue exercise (another trainer cannot; http is refused), builds a
//   workout with a YouTube link on a catalogue exercise and assigns it; the snapshot keeps the link, the own
//   exercise falls back to its catalogue link (Vimeo); the client opens the exercise screen on a phone,
//   «▶ Как выполнять» plays youtube-nocookie in place and the next exercise plays Vimeo; the client cannot
//   change the link of the assigned workout (42501); the trainer changes it with update_assigned_session.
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
import { createOwnExercise, createWorkoutTemplate, listExercises, setOwnExerciseVideo } from '../js/supabase/workouts.js';
import { assignTemplate } from '../js/supabase/trainee-assign.js';
import { getSessionDetail, sessionToDraft, updateAssignedSession } from '../js/supabase/session-editor.js';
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

const YT = 'https://youtu.be/dQw4w9WgXcQ';
const VIMEO = 'https://vimeo.com/76979871';
const browser = await chromium.launch();
let page = null;
const diag = [];
const watch = (p) => {
  p.on('console', (m) => { if (['error'].includes(m.type())) diag.push(`console.${m.type()}: ${m.text().slice(0, 200)}`); });
  p.on('pageerror', (e) => diag.push(`pageerror: ${String(e?.stack || e).slice(0, 400)}`));
};
try {
  const trainerId = await createUser(trainerEmail, 'trainer', 'Тренер Видео');
  await verifyTestTrainer(url, adminHeaders, trainerId);
  const clientId = await createUser(clientEmail, 'client', 'Клиентка Видео');
  const loneId = await createUser(loneEmail, 'trainer', 'Тренер Без Связи');
  await verifyTestTrainer(url, adminHeaders, loneId);
  check('temporary trainer, client and another trainer created', true);
  const trainerApi = sb();
  await signIn(trainerApi, { email: trainerEmail, password });
  const link = await requestTrainerClient(trainerApi, { trainerId, clientId });
  const clientApi = sb();
  await signIn(clientApi, { email: clientEmail, password });
  await respondTrainerClient(clientApi, link.id, true);
  const loneApi = sb();
  await signIn(loneApi, { email: loneEmail, password });

  // ---- own exercise with a catalogue link
  const own = await createOwnExercise(trainerApi, { name: `Видео e2e ${run.slice(-6)}`, sets: '3', reps: '10' });
  const ownId = own?.id || own?.exercise_id;
  const saved = await setOwnExerciseVideo(trainerApi, ownId, VIMEO);
  check('own exercise: the trainer sets the Vimeo link', saved?.video_url === VIMEO);
  check('own exercise: http is refused (23514)', await outcome(setOwnExerciseVideo(trainerApi, ownId, 'http://vimeo.com/1')) === '23514');
  await outcome(setOwnExerciseVideo(loneApi, ownId, YT));
  const after = (await trainerApi.from('exercises').select('video_url').eq('id', ownId).single()).data;
  check('another trainer cannot change it', after?.video_url === VIMEO);

  // ---- a workout with a YouTube link on a catalogue exercise, assigned for today
  const [exA] = (await listExercises(trainerApi, '', { limit: 40 })).filter((e) => !e.owner_id && e.name && e.name.length <= 60);
  const template = await createWorkoutTemplate(trainerApi, { title: 'Видео e2e', exercises: [
    { exercise_id: exA.id, target_sets: 2, target_reps: 10, video_url: YT },
    { exercise_id: ownId, target_sets: 2, target_reps: 10 }] });
  const sessionId = await assignTemplate(trainerApi, { templateId: template.id, clientId, scheduledOn: utcDay(new Date()) });
  const detail = await getSessionDetail(clientApi, sessionId);
  check('the snapshot keeps the workout link; the own exercise falls back to its catalogue link',
    detail.exercises[0].video_url === YT && !detail.exercises[1].video_url && detail.exercises[1].catalogue_video_url === VIMEO,
    JSON.stringify(detail.exercises.map((e) => [!!e.video_url, !!e.catalogue_video_url])));
  const forge = await clientApi.from('session_exercises').update({ video_url: 'https://example.com/x' }).eq('id', detail.exercises[0].id);
  check('the client cannot change the link of the assigned workout (42501)', forge.error?.code === '42501', String(forge.error?.code));

  // ---- the client on a phone
  const cctx = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId: 'UTC' });
  page = await cctx.newPage();
  watch(page);
  const cerrors = [];
  page.on('pageerror', (e) => cerrors.push(String(e)));
  await browserSignIn(page, clientEmail);
  const [se1, se2] = detail.exercises;
  await page.goto(`${base}#/client/sessions/${sessionId}/exercises/${se1.id}`);
  await page.waitForSelector(`[data-ex-video-toggle="${se1.id}"]`, { timeout: 30000 });
  check('client exercise screen: «▶ Как выполнять», closed', (await page.textContent(`[data-ex-video-toggle="${se1.id}"]`)).includes('Как выполнять')
    && await page.locator('.ex-video-frame').count() === 0);
  await page.click(`[data-ex-video-toggle="${se1.id}"]`);
  await page.waitForSelector('.ex-video-frame iframe', { timeout: 30000 });
  check('the player opens in place — youtube-nocookie', await page.getAttribute('.ex-video-frame iframe', 'src') === 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0');
  check('the player fits the phone screen', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await page.waitForTimeout(2000);
  if (shotDir) await page.screenshot({ path: path.join(shotDir, 'exercise-video-390.png'), fullPage: true });
  await page.goto(`${base}#/client/sessions/${sessionId}/exercises/${se2.id}`);
  await page.waitForSelector(`[data-ex-video-toggle="${se2.id}"]`, { timeout: 30000 });
  await page.click(`[data-ex-video-toggle="${se2.id}"]`);
  await page.waitForSelector('.ex-video-frame iframe', { timeout: 30000 });
  check('the own exercise plays its catalogue link (Vimeo)', (await page.getAttribute('.ex-video-frame iframe', 'src')).startsWith('https://player.vimeo.com/video/76979871'));
  check('client: no page errors', cerrors.length === 0, cerrors.join('; ').slice(0, 300));
  await cctx.close();
  page = null;

  // ---- the trainer changes the link in the assigned workout
  const fresh = await getSessionDetail(trainerApi, sessionId);
  const draft = sessionToDraft(fresh);
  draft.exercises[0].videoUrl = VIMEO;
  draft.exercises[1].videoUrl = YT;
  await updateAssignedSession(trainerApi, { sessionId, title: draft.title, scheduledOn: draft.scheduledOn, exercises: draft.exercises });
  const changed = await getSessionDetail(clientApi, sessionId);
  check('update_assigned_session: the trainer changes both links, the client reads them', changed.exercises[0].video_url === VIMEO && changed.exercises[1].video_url === YT);
  check('update_assigned_session refuses http (22023)', await outcome(trainerApi.rpc('update_assigned_session', { p_session_id: sessionId, p_title: 'x', p_scheduled_on: null,
    p_exercises: [{ exercise_id: exA.id, sets: 1, video_url: 'http://x.ru' }] }).then((r) => { if (r.error) throw r.error; })) === '22023');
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
