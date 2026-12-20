// Раунд 3, этап 1 (security review 2026-12-20) — live check on the deployed site and the hosted
// project (migration 20261220090000, send-invite / accept-invite with INVITATION_TOKEN_KEY):
//
//   1. a trainer who signs up is NOT verified: send-invite refuses (403 trainer_not_verified),
//      a stranger does not find him in the directory, the site shows «Аккаунт тренера на проверке»;
//   2. a temporary platform admin approves him on #/admin/trainers (browser) -> verified, directory;
//   3. a new invitation is token version 2 and copy-link still works (INVITATION_TOKEN_KEY);
//   4. a LEAKED link opened without a session (address + any password) creates no account, confirms
//      nothing, links nobody — it only e-mails the invited address; a second try is throttled;
//   5. the real path: the e-mail link (admin generate_link = the letter's link) opened in a browser
//      -> «Завершите регистрацию» -> password -> invitation accepted; the link is then used up;
//   6. an invitation issued BEFORE the release (token_version 1) still works the old way;
//   7. withdrawing the verification blocks inviting again; non-admins cannot call the admin RPCs.
// Test users dba-e2e-test+…@example.com are deleted at the end (platform admin row cascades).
//
// Env: DEPLOYED_URL, SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_ADMIN_KEY (masked),
//      SUPABASE_ACCESS_TOKEN + PROJECT_REF (Management API: SQL checks and the admin row), SHOT_DIR.
import { chromium } from 'playwright';
import { createClient } from '@supabase/supabase-js';
import { createHash, randomBytes } from 'node:crypto';
import path from 'node:path';
import { createDbaClient } from '../js/supabase/client.js';
import { signIn } from '../js/supabase/auth.js';
import { emailLink } from './lib/e2e-invite-helpers.mjs';

const base = (process.env.DEPLOYED_URL || '').replace(/\/?$/, '/');
const url = process.env.SUPABASE_URL;
const anonKey = process.env.SUPABASE_ANON_KEY;
const adminKey = process.env.SUPABASE_ADMIN_KEY;
const accessToken = process.env.SUPABASE_ACCESS_TOKEN;
const ref = process.env.PROJECT_REF;
const shotDir = process.env.SHOT_DIR || '';
if (!process.env.DEPLOYED_URL || !url || !anonKey || !adminKey || !accessToken || !ref) {
  console.error('DEPLOYED_URL, SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_ADMIN_KEY, SUPABASE_ACCESS_TOKEN and PROJECT_REF are required');
  process.exit(2);
}
const adminHeaders = { apikey: adminKey, Authorization: `Bearer ${adminKey}`, 'Content-Type': 'application/json' };
const results = [];
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`); };

const run = `${process.env.GITHUB_RUN_ID || Date.now()}-${randomBytes(3).toString('hex')}`;
const password = `E2e${randomBytes(18).toString('hex')}`; // random, never printed
const mail = (tag) => `dba-e2e-test+sec-${tag}-${run}@example.com`;
const trainerEmail = mail('trainer');
const adminEmail = mail('admin');
const strangerEmail = mail('stranger');
const clientEmail = mail('client');
const legacyEmail = mail('legacy');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const created = [];

/** @param {string} query */
async function sql(query) {
  const res = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
    method: 'POST', headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ query }),
  });
  if (!res.ok) throw new Error(`database query failed: HTTP ${res.status}`);
  return res.json();
}
async function createUser(email, role, name) {
  const res = await fetch(`${url}/auth/v1/admin/users`, {
    method: 'POST', headers: adminHeaders,
    body: JSON.stringify({ email, password, email_confirm: true, user_metadata: { account_role: role, full_name: name, registration_completed_at: new Date().toISOString() } }),
  });
  const body = await res.json();
  if (!body?.id) throw new Error(`cannot create a test user: HTTP ${res.status}`);
  created.push(body.id);
  return body.id;
}
const sb = () => createDbaClient({
  createClient: (u, k) => createClient(u, k, { auth: { persistSession: false, autoRefreshToken: false } }),
  config: { url, anonKey },
});
async function callFunction(name, body, token) {
  const res = await fetch(`${url}/functions/v1/${name}`, {
    method: 'POST',
    headers: { apikey: anonKey, 'Content-Type': 'application/json', Origin: new URL(base).origin, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  return { status: res.status, payload: await res.json().catch(() => null) };
}
async function browserSignIn(page, email) {
  await page.goto(`${base}account.html`);
  await page.waitForSelector('#status[data-state="signed-out"]', { timeout: 30000 });
  await page.fill('#signin-email', email);
  await page.fill('#signin-password', password);
  await page.click('#signin-btn');
  await page.waitForSelector('#status[data-state="signed-in"]', { timeout: 30000 });
}
const lit = (v) => `'${String(v).replaceAll("'", "''")}'`;

const browser = await chromium.launch();
const diag = [];
const watch = (p) => {
  p.on('pageerror', (e) => diag.push(`pageerror: ${String(e?.stack || e).slice(0, 300)}`));
  p.on('response', (r) => { if (r.status() >= 500) diag.push(`http ${r.status()}: ${r.url().replace(/\?.*/, '')}`); });
};
const shot = async (page, name) => { if (shotDir && page) await page.screenshot({ path: path.join(shotDir, `${name}.png`), fullPage: true }).catch(() => {}); };

try {
  const trainerId = await createUser(trainerEmail, 'trainer', 'Тренер На Проверке');
  const adminId = await createUser(adminEmail, 'club', 'Админ Платформы E2E');
  const strangerId = await createUser(strangerEmail, 'client', 'Посторонний E2E');
  check('temporary trainer, platform admin and stranger created', UUID.test(trainerId) && UUID.test(adminId) && UUID.test(strangerId));

  // ---------------------------------------------------------------- 1. unverified
  const [row] = await sql(`select trainer_verified_at is null as unverified from public.profiles where id = ${lit(trainerId)}`);
  check('a trainer who signs up is NOT verified', row?.unverified === true);
  const trainer = sb();
  const trainerToken = (await signIn(trainer, { email: trainerEmail, password }))?.session?.access_token;
  const refused = await callFunction('send-invite', { email: clientEmail }, trainerToken);
  check('send-invite refuses an unverified trainer (403 trainer_not_verified)',
    refused.status === 403 && refused.payload?.code === 'trainer_not_verified', `HTTP ${refused.status}`);
  const stranger = sb();
  await signIn(stranger, { email: strangerEmail, password });
  const hidden = await stranger.from('profiles').select('id').eq('id', trainerId);
  check('the directory does not show an unverified trainer', !hidden.error && hidden.data?.length === 0, JSON.stringify(hidden.error ?? hidden.data?.length));
  const notAdmin = await trainer.rpc('list_trainer_verifications');
  check('a trainer cannot call the admin RPC', !!notAdmin.error);

  const ctx = await browser.newContext();
  let page = await ctx.newPage();
  watch(page);
  await browserSignIn(page, trainerEmail);
  await page.goto(`${base}#/trainees`);
  await page.locator('[data-trainer-pending]').waitFor({ timeout: 30000 });
  check('site: the unverified trainer sees «Аккаунт тренера на проверке», no invite form', await page.locator('#ci-submit').count() === 0);
  await shot(page, 'sec-trainer-pending');
  await ctx.close();

  // ---------------------------------------------------------------- 2. approval by a platform admin
  await sql(`insert into private.platform_admins (user_id) values (${lit(adminId)})`);
  const actx = await browser.newContext();
  page = await actx.newPage();
  watch(page);
  await browserSignIn(page, adminEmail);
  await page.goto(`${base}#/home`);
  await page.waitForFunction(() => [...document.querySelectorAll('#nav a')].some((a) => a.getAttribute('href') === '#/admin/trainers'), null, { timeout: 30000 });
  check('site: the platform admin has «Проверка тренеров» in the menu', true);
  await page.goto(`${base}#/admin/trainers`);
  await page.locator(`[data-verify-row="${trainerId}"]`).waitFor({ timeout: 30000 });
  check('site: the pending trainer is listed with his e-mail',
    (await page.textContent(`[data-verify-row="${trainerId}"]`)).includes(trainerEmail));
  await shot(page, 'sec-admin-page');
  await page.click(`[data-verify-trainer="${trainerId}"][data-verify-value="true"]`);
  await page.waitForSelector(`[data-verify-trainer="${trainerId}"][data-verify-value="false"]`, { timeout: 30000 });
  const [v] = await sql(`select trainer_verified_at is not null as ok, trainer_verified_by = ${lit(adminId)} as by_admin from public.profiles where id = ${lit(trainerId)}`);
  check('«Подтвердить»: verified, by this admin', v?.ok === true && v?.by_admin === true);
  await actx.close();
  const visible = await stranger.from('profiles').select('id').eq('id', trainerId);
  check('the verified trainer is in the directory', visible.data?.length === 1);

  // ---------------------------------------------------------------- 3. v2 invitation
  const invite = await callFunction('send-invite', { email: clientEmail }, trainerToken);
  const token = /[?&]invite=([0-9a-f]{64})(?:&|$)/.exec(String(invite.payload?.invite_url || ''))?.[1] || '';
  const invitationId = String(invite.payload?.invitation_id || '');
  check('send-invite works after approval', invite.status === 200 && !!token && UUID.test(invitationId), `HTTP ${invite.status}`);
  const [inv] = await sql(`select token_version, token_ciphertext is not null as sealed from public.client_invitations where id = ${lit(invitationId)}`);
  check('the new invitation is token version 2, sealed for copy-link', inv?.token_version === 2 && inv?.sealed === true, JSON.stringify(inv ?? null));
  const copy = await callFunction('send-invite', { action: 'copy-link', invitation_id: invitationId }, trainerToken);
  check('copy-link opens it with INVITATION_TOKEN_KEY (same link)', copy.status === 200 && copy.payload?.invite_url === invite.payload?.invite_url, `HTTP ${copy.status}`);

  // ---------------------------------------------------------------- 4. a leaked link
  const leak = await callFunction('accept-invite', { token, email: clientEmail, password: `Leak${randomBytes(8).toString('hex')}1`, full_name: 'Угонщик' });
  check('leaked link + address + password: no account, only «check your e-mail»',
    leak.status === 200 && leak.payload?.status === 'check_email' && !leak.payload?.session, `HTTP ${leak.status} ${leak.payload?.status ?? leak.payload?.error ?? ''}`);
  const [after] = await sql(`select
      (select count(*) from auth.users where email = ${lit(clientEmail)} and email_confirmed_at is not null)::int as confirmed,
      (select status from public.client_invitations where id = ${lit(invitationId)}) as status,
      (select count(*) from public.trainer_clients where trainer_id = ${lit(trainerId)})::int as links`);
  check('nothing was confirmed or linked; the invitation is still pending',
    after?.confirmed === 0 && after?.status === 'pending' && after?.links === 0, JSON.stringify(after ?? null));
  const again = await callFunction('accept-invite', { token, email: clientEmail });
  check('a second try within 5 minutes is throttled (no new e-mail)', again.payload?.status === 'check_email' && again.payload?.throttled === true);

  // ---------------------------------------------------------------- 5. the real path: the e-mail link
  const { actionLink } = await emailLink(url, adminHeaders, clientEmail, `${base}?invite=${token}`);
  check('the confirmation link exists (what the letter carries)', !!actionLink);
  const cctx = await browser.newContext();
  page = await cctx.newPage();
  watch(page);
  await page.goto(actionLink);
  await page.getByRole('heading', { name: 'Завершите регистрацию' }).waitFor({ timeout: 30000 }).catch(async (e) => {
    // What the page shows instead (route without its query, the first heading; no tokens).
    const seen = await page.evaluate(() => ({ route: location.hash.split('?')[0].slice(0, 40), h1: document.querySelector('h1')?.textContent?.trim().slice(0, 80) || '' }));
    await shot(page, 'sec-email-link-landing');
    throw new Error(`e-mail link landing: ${JSON.stringify(seen)} — ${e.message.split('\n')[0]}`);
  });
  check('site: the link lands on «Завершите регистрацию» (e-mail confirmed by the click)', true);
  await page.fill('#auth-name', 'Клиент E2E');
  await page.fill('#auth-password', password);
  await page.fill('#auth-password2', password);
  await page.click('#auth-submit');
  await page.waitForFunction(() => !/#\/auth\//.test(location.hash) || document.querySelector('.auth-card h1')?.textContent?.includes('Приглашение'), null, { timeout: 30000 });
  await page.waitForTimeout(1500);
  await shot(page, 'sec-client-after-accept');
  const [acc] = await sql(`select i.status, tc.status::text as link, u.email_confirmed_at is not null as confirmed, u.id
      from public.client_invitations i left join public.trainer_clients tc on tc.id = i.trainer_client_id
      left join auth.users u on u.email = ${lit(clientEmail)} where i.id = ${lit(invitationId)}`);
  if (acc?.id) created.push(acc.id);
  check('accepted after the e-mail link: active link, confirmed e-mail',
    acc?.status === 'accepted' && acc?.link === 'active' && acc?.confirmed === true, JSON.stringify({ status: acc?.status, link: acc?.link, confirmed: acc?.confirmed }));
  await cctx.close();
  const reuse = await callFunction('accept-invite', { token, email: clientEmail, password });
  check('the used link cannot be used again without a session', reuse.status === 409, `HTTP ${reuse.status}`);

  // ---------------------------------------------------------------- 6. a v1 (pre-release) invitation
  const legacyToken = randomBytes(32).toString('hex');
  await sql(`insert into public.client_invitations (invited_by, email, token_hash, expires_at, token_version)
             values (${lit(trainerId)}, ${lit(legacyEmail)}, ${lit(createHash('sha256').update(legacyToken).digest('hex'))}, now() + interval '7 days', 1)`);
  const legacy = await callFunction('accept-invite', { token: legacyToken, email: legacyEmail, password, full_name: 'Старое Приглашение' });
  const legacySession = legacy.payload?.session?.access_token;
  if (legacySession) {
    const { data } = await createClient(url, anonKey, { auth: { persistSession: false } }).auth.getUser(legacySession);
    if (data?.user?.id) created.push(data.user.id);
  }
  check('an invitation issued before the release (v1) is accepted the old way', legacy.status === 200 && legacy.payload?.status === 'accepted' && !!legacySession,
    `HTTP ${legacy.status}`);

  // ---------------------------------------------------------------- 7. withdrawal
  const admin = sb();
  await signIn(admin, { email: adminEmail, password });
  const withdraw = await admin.rpc('set_trainer_verified', { p_trainer_id: trainerId, p_verified: false });
  const blocked = await callFunction('send-invite', { email: mail('after') }, trainerToken);
  check('after withdrawal the trainer cannot invite', !withdraw.error && blocked.status === 403, `HTTP ${blocked.status}`);
  const selfVerify = await trainer.from('profiles').update({ trainer_verified_at: new Date().toISOString() }).eq('id', trainerId).select('id');
  check('a trainer cannot verify himself', !!selfVerify.error);

  check('no page errors / server errors in the browser', diag.length === 0, diag.slice(0, 5).join(' | '));
} catch (err) {
  check('unexpected error', false, err instanceof Error ? err.message.split('\n')[0] : JSON.stringify(err));
  if (diag.length) console.log(diag.slice(0, 10).join('\n'));
} finally {
  await browser.close().catch(() => {});
  for (const id of [...new Set(created)]) {
    const del = await fetch(`${url}/auth/v1/admin/users/${id}`, { method: 'DELETE', headers: adminHeaders });
    check('temporary user deleted', del.ok);
  }
  const left = await sql(`delete from auth.users where email like ${lit(`dba-e2e-test+sec-%-${run}@example.com`)} returning 1`).catch(() => []);
  if (left?.length) console.log(`deleted ${left.length} leftover test user(s)`);
}

const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
