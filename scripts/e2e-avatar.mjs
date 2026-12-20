// Раунд 2, правка 6 (владелец 2026-12-19) on the DEPLOYED site — the avatar:
//   the client uploads a photo on account.html (phone-sized), crops it square and saves;
//   the photo lands in Storage «avatars/<their id>/<random>.webp», shrunk to 512 × 512,
//   and profiles.avatar_url points at it; Storage refuses another user's folder, a GIF and
//   a file over the bucket limit; the trainer sees the photo in «Мои подопечные», in the
//   client card heading and in the chat list; the client sees it in the «Мои тренировки»
//   header; «Удалить фото» removes the object and brings the initials back.
// Temporary, pre-confirmed trainer and client (dba-e2e-test+…@example.com) are created with
// the admin key and deleted at the end (their Storage objects too); everything else uses the
// public key, like a browser.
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
import { startDirectConversation } from '../js/supabase/voice-chat.js';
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
const trainerEmail = `dba-e2e-test+avatar-trainer-${run}@example.com`;
const clientEmail = `dba-e2e-test+avatar-client-${run}@example.com`;
const CLIENT_NAME = 'Ева Аватарова';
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
/** The names of the Storage objects in avatars/<userId>/ (admin key). */
async function listAvatars(userId) {
  const res = await fetch(`${url}/storage/v1/object/list/avatars`, { method: 'POST', headers: adminHeaders, body: JSON.stringify({ prefix: `${userId}/`, limit: 100 }) });
  const body = await res.json().catch(() => []);
  return Array.isArray(body) ? body.map((o) => o.name).filter((n) => n && !n.startsWith('.')) : [];
}
async function avatarUrlOf(userId) {
  const res = await fetch(`${url}/rest/v1/profiles?id=eq.${userId}&select=avatar_url`, { headers: adminHeaders });
  return (await res.json())?.[0]?.avatar_url ?? null;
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
  const trainerId = await createUser(trainerEmail, 'trainer', 'Тренер Аватаров');
  await verifyTestTrainer(url, adminHeaders, trainerId); // round 3 stage 1: new trainers start unverified
  clientId = await createUser(clientEmail, 'client', CLIENT_NAME);
  check('temporary trainer and client created', true);

  const trainerApi = sb();
  await signIn(trainerApi, { email: trainerEmail, password });
  const link = await requestTrainerClient(trainerApi, { trainerId, clientId });
  const clientApi = sb();
  await signIn(clientApi, { email: clientEmail, password });
  await respondTrainerClient(clientApi, link.id, true);
  await startDirectConversation(trainerApi, clientId);

  // ---- the client, phone-sized: upload, crop, save on account.html.
  const cctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  page = await cctx.newPage();
  watch(page);
  const cerrors = [];
  page.on('pageerror', (e) => cerrors.push(String(e)));
  page.on('dialog', (d) => d.accept());
  const png = Buffer.from(await page.evaluate(() => {
    const c = document.createElement('canvas'); c.width = 1600; c.height = 1200;
    const g = c.getContext('2d'); g.fillStyle = '#7aa600'; g.fillRect(0, 0, 1600, 1200);
    g.fillStyle = '#172012'; g.beginPath(); g.arc(800, 600, 420, 0, Math.PI * 2); g.fill();
    return c.toDataURL('image/png').split(',')[1];
  }), 'base64');
  await browserSignIn(page, clientEmail);
  await page.waitForSelector('#avatar-card:not([hidden]) #avatar-preview .dba-avatar', { timeout: 30000 });
  check('client: «Фото профиля» with initials «ЕА», «Загрузить фото», «Сделать фото» on the phone',
    (await page.textContent('#avatar-preview')) === 'ЕА' && (await page.textContent('#avatar-pick-text')) === 'Загрузить фото'
    && await page.locator('#avatar-camera-label').isVisible());
  await page.setInputFiles('#avatar-file', { name: 'me.png', mimeType: 'image/png', buffer: png });
  await page.waitForSelector('.avatar-crop[role="dialog"]', { timeout: 15000 });
  const stage = await page.locator('.avatar-crop-stage').boundingBox();
  check('client: the crop dialog is square and fits the phone', !!stage && Math.abs(stage.width - stage.height) <= 1 && stage.x >= 0 && stage.x + stage.width <= 390);
  await page.locator('[data-crop-zoom]').fill('1.4');
  if (shotDir) await page.screenshot({ path: path.join(shotDir, 'live-avatar-crop-390.png') });
  await page.click('[data-crop-save]');
  await page.waitForFunction(() => document.getElementById('avatar-msg')?.textContent === 'Фото сохранено', null, { timeout: 30000 });
  const saved = await avatarUrlOf(clientId);
  const objects = await listAvatars(clientId);
  const m = /\/storage\/v1\/object\/public\/avatars\/([0-9a-f-]{36})\/([0-9a-f-]{36}\.(webp|jpg))$/.exec(saved || '');
  check('database: profiles.avatar_url = public avatars/<client id>/<random>.webp; one object stored',
    !!m && m[1] === clientId && objects.length === 1 && objects[0] === m[2], JSON.stringify({ ext: m?.[3], objects: objects.length }));
  const pub = saved ? await fetch(saved) : null;
  const bytes = pub?.ok ? Buffer.from(await pub.arrayBuffer()) : Buffer.alloc(0);
  const dims = bytes.length ? await page.evaluate(async (b64) => {
    const bmp = await createImageBitmap(await (await fetch(`data:image/webp;base64,${b64}`)).blob()); return [bmp.width, bmp.height];
  }, bytes.toString('base64')).catch(() => [0, 0]) : [0, 0];
  check('Storage: the public link serves the photo, shrunk to 512 × 512 and small (≤ 200 KB)',
    !!pub?.ok && /image\/(webp|jpeg)/.test(pub.headers.get('content-type') || '') && bytes.length < 200000 && dims[0] === 512 && dims[1] === 512,
    JSON.stringify({ status: pub?.status, type: pub?.headers.get('content-type'), kb: Math.round(bytes.length / 1024), dims }));
  check('client: the preview shows the photo, «Заменить фото», «Удалить фото»',
    (await page.getAttribute('#avatar-preview img', 'src')) === saved && (await page.textContent('#avatar-pick-text')) === 'Заменить фото'
    && await page.locator('#avatar-remove').isVisible());
  if (shotDir) await page.locator('#avatar-card').screenshot({ path: path.join(shotDir, 'live-avatar-card-390.png') });
  // The client's «Мои тренировки» header.
  await page.goto(`${base}#/client`);
  await page.waitForSelector('.client-head-name .dba-avatar', { timeout: 30000 });
  check('client: «Мои тренировки» header shows the own photo by the name, trainer initials by «Тренер:»',
    (await page.getAttribute('.client-head-name .dba-avatar img', 'src')) === saved
    && (await page.textContent('.client-head-trainer .dba-avatar')) === 'ТА');
  if (shotDir) await page.screenshot({ path: path.join(shotDir, 'live-avatar-client-head-390.png') });

  // ---- Storage rules (public key, like a browser).
  const tiny = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const foreign = await trainerApi.storage.from('avatars').upload(`${clientId}/${randomBytes(8).toString('hex')}.png`, tiny, { contentType: 'image/png', upsert: false });
  check('Storage: the trainer cannot upload into the client\'s folder', !!foreign.error);
  const removedByOther = await trainerApi.storage.from('avatars').remove([`${clientId}/${m?.[2]}`]);
  check('Storage: the trainer cannot delete the client\'s photo', (await listAvatars(clientId)).length === 1, JSON.stringify({ removed: removedByOther.data?.length ?? 0 }));
  const gif = await clientApi.storage.from('avatars').upload(`${clientId}/${randomBytes(8).toString('hex')}.gif`, Buffer.from('GIF89a'), { contentType: 'image/gif' });
  check('Storage: a GIF is refused by the bucket', !!gif.error);
  const huge = await clientApi.storage.from('avatars').upload(`${clientId}/${randomBytes(8).toString('hex')}.png`, Buffer.alloc(1200 * 1024, 1), { contentType: 'image/png' });
  check('Storage: a file over the 1 MB bucket limit is refused', !!huge.error);
  const badUrl = await clientApi.from('profiles').update({ avatar_url: 'javascript:alert(1)' }).eq('id', clientId).select('id');
  check('database: a non-http avatar_url is refused', !!badUrl.error && (await avatarUrlOf(clientId)) === saved);
  // No signOut here: its default (global) scope would also end the browser session of this user.

  // ---- the trainer, desktop: the photo by the client's name everywhere.
  const tctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const tpage = await tctx.newPage();
  watch(tpage);
  const terrors = [];
  tpage.on('pageerror', (e) => terrors.push(String(e)));
  await browserSignIn(tpage, trainerEmail);
  await tpage.goto(`${base}#/trainees`);
  await tpage.waitForSelector(`.trainee-link[href="#/trainees/${clientId}"] .dba-avatar`, { timeout: 30000 });
  check('trainer: «Мои подопечные» shows the client\'s photo by the name',
    (await tpage.getAttribute(`.trainee-link[href="#/trainees/${clientId}"] .dba-avatar img`, 'src')) === saved);
  await tpage.goto(`${base}#/trainees/${clientId}`);
  await tpage.waitForSelector('h1.name-with-avatar .dba-avatar', { timeout: 30000 });
  check('trainer: the client card heading shows the photo left of the name',
    (await tpage.getAttribute('h1.name-with-avatar .dba-avatar img', 'src')) === saved
    && (await tpage.textContent('h1.name-with-avatar')).includes(CLIENT_NAME));
  if (shotDir) await tpage.screenshot({ path: path.join(shotDir, 'live-avatar-trainee-card-1280.png') });
  await tpage.goto(`${base}#/chat`);
  await tpage.waitForSelector('.chat-inbox-item .dba-avatar', { timeout: 30000 });
  check('trainer: the chat list shows the client\'s photo', (await tpage.getAttribute('.chat-inbox-item .dba-avatar img', 'src')) === saved);
  check('trainer: no page errors', terrors.length === 0, terrors.join(' | '));
  await tctx.close();

  // ---- the client deletes the photo.
  await page.goto(`${base}account.html`);
  await page.waitForSelector('#avatar-card:not([hidden]) #avatar-remove:not([hidden])', { timeout: 30000 });
  await page.click('#avatar-remove');
  await page.waitForFunction(() => document.getElementById('avatar-msg')?.textContent === 'Фото удалено', null, { timeout: 30000 });
  check('client: «Удалить фото» — avatar_url null, the object removed, initials back',
    (await avatarUrlOf(clientId)) === null && (await listAvatars(clientId)).length === 0
    && (await page.textContent('#avatar-preview')) === 'ЕА' && await page.locator('#avatar-remove').isHidden());
  check('client: no horizontal overflow on the phone', !(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)));
  check('client: no page errors', cerrors.length === 0, cerrors.join(' | '));
  await cctx.close();
} catch (err) {
  check('scenario ran to the end', false, String(err?.message || err).split('\n')[0]);
  if (page) {
    const state = await page.evaluate(() => ({ hash: location.hash, msg: document.getElementById('avatar-msg')?.textContent || '' }))
      .catch((e) => ({ evaluateFailed: String(e) }));
    console.log('page state:', JSON.stringify(state));
    console.log('diagnostics:', diag.slice(-15).join(' | ') || 'none');
    if (shotDir) await page.screenshot({ path: path.join(shotDir, 'live-failure.png'), fullPage: true }).catch(() => {});
  }
} finally {
  await browser.close();
  if (clientId) {
    const left = await listAvatars(clientId).catch(() => []);
    if (left.length) {
      const del = await fetch(`${url}/storage/v1/object/avatars`, { method: 'DELETE', headers: adminHeaders, body: JSON.stringify({ prefixes: left.map((n) => `${clientId}/${n}`) }) }).catch(() => null);
      check('leftover avatar objects removed', !!del?.ok);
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
