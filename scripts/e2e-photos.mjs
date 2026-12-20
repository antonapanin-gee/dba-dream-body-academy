// Раунд 2, правка 7 (владелец 2026-12-19) on the DEPLOYED site — «Мои фотографии»:
//   the client (phone-sized) sees the reminder, uploads two photos with a date and an angle
//   (shrunk to ≤ 1600 px), sees the feed by dates and «до / после»; the photos live in the
//   PRIVATE bucket (no public link, signed links only), the active trainer is notified, sees
//   the «Фотографии» tile with «новое», the feed, marks it seen and starts «Обсудить в чате»;
//   a stranger sees nothing; the switch «Показывать тренеру» off hides them from the trainer;
//   the client deletes a photo (row + object).
// Temporary, pre-confirmed users (dba-e2e-test+…@example.com) are created with the admin key
// and deleted at the end (their Storage objects too); everything else uses the public key.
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
import { listProgressPhotos, signPhotoUrls, photoDateText } from '../js/supabase/progress-photos.js';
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
const trainerEmail = `dba-e2e-test+photo-trainer-${run}@example.com`;
const clientEmail = `dba-e2e-test+photo-client-${run}@example.com`;
const otherEmail = `dba-e2e-test+photo-other-${run}@example.com`;
const created = [];
const iso = (o) => { const d = new Date(Date.now() + o * 864e5); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
const BEFORE = iso(-20);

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
const rest = async (q) => (await (await fetch(`${url}/rest/v1/${q}`, { headers: adminHeaders })).json());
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
  p.on('response', (r) => { if (r.status() >= 400) diag.push(`http ${r.status()}: ${r.url().replace(/\?.*/, '')}`); });
};
let clientId = '';
try {
  const trainerId = await createUser(trainerEmail, 'trainer', 'Тренер Фотодневника');
  await verifyTestTrainer(url, adminHeaders, trainerId); // round 3 stage 1: new trainers start unverified
  clientId = await createUser(clientEmail, 'client', 'Ника Фотодневник');
  await createUser(otherEmail, 'client', 'Посторонний Фото');
  check('temporary trainer, client and a stranger created', true);
  const trainerApi = sb();
  await signIn(trainerApi, { email: trainerEmail, password });
  const link = await requestTrainerClient(trainerApi, { trainerId, clientId });
  const clientApi = sb();
  await signIn(clientApi, { email: clientEmail, password });
  await respondTrainerClient(clientApi, link.id, true);
  const otherApi = sb();
  await signIn(otherApi, { email: otherEmail, password });

  // ---- the client, phone-sized.
  const cctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  page = await cctx.newPage();
  watch(page);
  const cerrors = [];
  page.on('pageerror', (e) => cerrors.push(String(e)));
  page.on('dialog', (d) => d.accept());
  const png = Buffer.from(await page.evaluate(() => {
    const c = document.createElement('canvas'); c.width = 2400; c.height = 1800;
    const g = c.getContext('2d'); g.fillStyle = '#d9e8b4'; g.fillRect(0, 0, 2400, 1800); g.fillStyle = '#334422'; g.fillRect(1000, 300, 400, 1300);
    return c.toDataURL('image/png').split(',')[1];
  }), 'base64');
  await browserSignIn(page, clientEmail);
  await page.goto(`${base}#/client`);
  await page.waitForSelector('[data-photo-reminder]', { timeout: 30000 });
  check('client: the soft reminder «Начните фотодневник» on the home screen', (await page.textContent('[data-photo-reminder]')).includes('Начните фотодневник'));
  check('client: «Мои фотографии» in the menu', await page.locator('#nav a[href="#/photos"]').count() === 1);
  await page.goto(`${base}#/photos`);
  async function upload(day, angle) {
    await page.waitForSelector('[data-photo-form] #photo-file', { state: 'attached', timeout: 30000 });
    await page.setInputFiles('#photo-file', { name: 'me.png', mimeType: 'image/png', buffer: png });
    await page.waitForSelector('.photo-upload-preview[src^="blob:"]', { timeout: 15000 });
    await page.click(`.photo-angle:has(input[value="${angle}"])`);
    await page.fill('[data-photo-date]', day);
    await page.dispatchEvent('[data-photo-date]', 'change');
    await page.click('[data-photo-save]');
    await page.waitForFunction(() => document.querySelector('[data-photo-msg]')?.textContent === 'Фото сохранено', null, { timeout: 30000 });
  }
  await upload(BEFORE, 'front');
  await upload(iso(0), 'front');
  await page.waitForSelector('[data-photo-day] .photo-thumb img', { timeout: 30000 });
  const rows = await rest(`progress_photos?client_id=eq.${clientId}&select=id,taken_on,angle,storage_path,width,height&order=taken_on.asc`);
  const objects = await listObjects(clientId);
  check('database: two photos with their dates and angles, shrunk to 1600 × 1200; two objects in the private bucket',
    rows.length === 2 && rows[0].taken_on === BEFORE && rows[1].taken_on === iso(0) && rows.every((r) => r.angle === 'front' && r.width === 1600 && r.height === 1200
      && r.storage_path.startsWith(`${clientId}/`)) && objects.length === 2 && objects.every((o) => (o.metadata?.size ?? 0) < 3145728),
    JSON.stringify({ rows: rows.length, objects: objects.map((o) => Math.round((o.metadata?.size || 0) / 1024) + ' KB') }));
  const pub = await fetch(`${url}/storage/v1/object/public/progress-photos/${rows[0].storage_path}`);
  check('Storage: no public link (the bucket is private)', !pub.ok, `HTTP ${pub.status}`);
  const days = await page.$$eval('[data-photo-day]', (d) => d.map((x) => x.dataset.photoDay));
  check('client: the feed by dates, newest first; «до / после» offered', days.join() === [iso(0), BEFORE].join() && await page.locator('.photo-compare [data-compare-mode="slider"]').count() === 1, days.join());
  const src = await page.getAttribute(`[data-photo-day="${BEFORE}"] img`, 'src');
  const img = src ? await fetch(src) : null;
  check('client: photos shown by signed links that work', !!img?.ok && /image\/(webp|jpeg)/.test(img.headers.get('content-type') || '') && /\/object\/sign\/progress-photos\//.test(src || ''),
    `HTTP ${img?.status}`);
  if (shotDir) await page.screenshot({ path: path.join(shotDir, 'live-photos-client-390.png'), fullPage: true });

  // ---- notifications, who sees what (public key).
  const notes = await rest(`notifications?user_id=eq.${trainerId}&kind=eq.progress_photo&select=progress_photo_id`);
  check('M12: the trainer got a notification for each new photo', notes.length === 2, String(notes.length));
  const asTrainer = await listProgressPhotos(trainerApi, clientId);
  const trainerUrls = await signPhotoUrls(trainerApi, asTrainer.photos.map((p) => p.storage_path)).catch(() => ({}));
  check('the active trainer sees both photos and can sign their links', asTrainer.photos.length === 2 && Object.keys(trainerUrls).length === 2);
  const asOther = await listProgressPhotos(otherApi, clientId);
  const otherSign = await otherApi.storage.from('progress-photos').createSignedUrls([rows[0].storage_path], 60);
  check('a stranger sees no photos and gets no signed link', asOther.photos.length === 0 && !(otherSign.data || []).some((r) => r.signedUrl && !r.error), JSON.stringify({ n: asOther.photos.length }));
  const spoof = await trainerApi.storage.from('progress-photos').upload(`${clientId}/${randomBytes(6).toString('hex')}.webp`, Buffer.from('x'), { contentType: 'image/webp' });
  check('the trainer cannot upload into the client\'s photos', !!spoof.error);

  // ---- the trainer, desktop.
  const tctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const tpage = await tctx.newPage();
  watch(tpage);
  const terrors = [];
  tpage.on('pageerror', (e) => terrors.push(String(e)));
  await browserSignIn(tpage, trainerEmail);
  await tpage.goto(`${base}#/trainees/${clientId}`);
  await tpage.waitForSelector('[data-photo-tile="ready"]', { timeout: 30000 });
  check('trainer: the «Фотографии» tile on the client card — last photo date, 2 photos, «новое»',
    (await tpage.textContent('[data-photo-tile]')).includes(`Последнее фото: ${photoDateText(iso(0))} · 2 фото`) && await tpage.locator('[data-photo-tile] [data-photo-new]').count() === 1);
  if (shotDir) await tpage.screenshot({ path: path.join(shotDir, 'live-photos-trainer-card-1280.png') });
  await tpage.click('[data-photo-tile]');
  await tpage.waitForSelector('.photo-feed [data-photo-day]', { timeout: 30000 });
  check('trainer: the client\'s feed and «до / после» comparison, read-only', await tpage.locator('[data-photo-day]').count() === 2
    && await tpage.locator('.photo-compare').count() === 1 && await tpage.locator('[data-photo-form]').count() === 0);
  await tpage.waitForTimeout(1500);
  const seen = await rest(`progress_photo_seen?trainer_id=eq.${trainerId}&client_id=eq.${clientId}&select=seen_at`);
  check('trainer: opening the feed marks the photos seen', seen.length === 1);
  await tpage.goto(`${base}#/trainees/${clientId}`);
  await tpage.waitForSelector('[data-photo-tile="ready"]', { timeout: 30000 });
  check('trainer: back on the card, no more «новое»', await tpage.locator('[data-photo-tile] [data-photo-new]').count() === 0);
  await tpage.goto(`${base}#/photos/${rows[1].id}`);
  await tpage.waitForSelector('[data-photo-discuss]', { timeout: 30000 });
  check('trainer: the photo viewer has «Обсудить в чате» and no delete', await tpage.locator('[data-photo-delete]').count() === 0);
  await tpage.click('[data-photo-discuss]');
  await tpage.waitForFunction(() => /^#\/chat\/[0-9a-f-]{36}$/.test(location.hash), null, { timeout: 30000 });
  await tpage.waitForSelector(`[data-shared-photo="${rows[1].id}"]`, { timeout: 30000 });
  const msgs = await rest(`messages?progress_photo_id=eq.${rows[1].id}&select=kind,body`);
  check('«Обсудить в чате»: the thread with the client shows the photo card', msgs.length === 1 && msgs[0].kind === 'text' && msgs[0].body.startsWith('Фото прогресса: '),
    JSON.stringify(msgs.map((m) => m.body)));
  check('trainer: no page errors', terrors.length === 0, terrors.join(' | '));

  // ---- the switch off hides the photos from the trainer.
  await page.goto(`${base}#/photos`);
  await page.waitForSelector('[data-photos-visible]', { timeout: 30000 });
  await page.click('.photo-switch');
  await page.waitForFunction(() => document.querySelector('.photo-visibility')?.textContent.includes('Фото видите только вы'), null, { timeout: 30000 });
  await page.waitForTimeout(800);
  const hidden = await listProgressPhotos(trainerApi, clientId);
  check('switch off: the trainer sees no photos, knows they are hidden', hidden.photos.length === 0 && hidden.visible === false);
  await tpage.goto(`${base}#/trainees/${clientId}`);
  await tpage.waitForSelector('[data-photo-tile="hidden"]', { timeout: 30000 });
  check('switch off: the trainer\'s tile says the client hid the photos', (await tpage.textContent('[data-photo-tile]')).includes('скрыл'));
  await tctx.close();
  await page.click('.photo-switch');
  await page.waitForFunction(() => document.querySelector('.photo-visibility')?.textContent.includes('Тренер видит'), null, { timeout: 30000 });

  // ---- the client deletes the older photo.
  await page.goto(`${base}#/photos/${rows[0].id}`);
  await page.waitForSelector('[data-photo-delete]', { timeout: 30000 });
  await page.click('[data-photo-delete]');
  await page.waitForFunction(() => location.hash === '#/photos', null, { timeout: 30000 });
  await page.waitForTimeout(800);
  const left = await rest(`progress_photos?client_id=eq.${clientId}&select=id`);
  const leftObjects = await listObjects(clientId);
  check('client: «Удалить фото» removes the row and the object', left.length === 1 && left[0].id === rows[1].id && leftObjects.length === 1);
  check('client: no horizontal overflow on the phone', !(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)));
  check('client: no page errors', cerrors.length === 0, cerrors.join(' | '));
  await cctx.close();
} catch (err) {
  check('scenario ran to the end', false, String(err?.message || err).split('\n')[0]);
  if (page) {
    const state = await page.evaluate(() => ({ hash: location.hash, msg: document.querySelector('[data-photo-msg]')?.textContent || '' }))
      .catch((e) => ({ evaluateFailed: String(e) }));
    console.log('page state:', JSON.stringify(state));
    console.log('diagnostics:', diag.slice(-15).join(' | ') || 'none');
    if (shotDir) await page.screenshot({ path: path.join(shotDir, 'live-failure.png'), fullPage: true }).catch(() => {});
  }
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
