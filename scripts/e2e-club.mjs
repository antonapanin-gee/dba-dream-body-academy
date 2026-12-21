// Раунд 3, этап 3 — DBA-M19 «Клубный режим»: live check on the deployed site and the hosted project.
// It grows with every M19 PR; this is M19-1 (migration 20261221100000, flag clubMode):
//
//   1. a club that a club account creates is NOT verified: a stranger does not see it, nobody can be
//      invited into it or ask to join it, a non-admin cannot call the admin RPCs;
//   2. a temporary platform admin approves it on #/admin/clubs (browser, tabs «Тренеры / Клубы»);
//   3. then a stranger sees it, the owner invites a verified trainer and the trainer accepts;
//   4. a solo trainer and their client stay invisible to the club;
//   5. withdrawing the verification hides the club and blocks a new invitation, the membership stays.
// Test users dba-e2e-test+club-…@example.com and their club are deleted at the end.
//
// Env: DEPLOYED_URL, SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_ADMIN_KEY (masked),
//      SUPABASE_ACCESS_TOKEN + PROJECT_REF (Management API: SQL checks and the admin row), SHOT_DIR.
import { chromium } from 'playwright';
import { createClient } from '@supabase/supabase-js';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { createDbaClient } from '../js/supabase/client.js';
import { signIn } from '../js/supabase/auth.js';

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
const mail = (tag) => `dba-e2e-test+club-${tag}-${run}@example.com`;
const created = [];
let clubId = '';

/** @param {string} query */
async function sql(query) {
  const res = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
    method: 'POST', headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ query }),
  });
  if (!res.ok) throw new Error(`database query failed: HTTP ${res.status} ${(await res.text()).slice(0, 160)}`);
  return res.json();
}
const lit = (v) => `'${String(v).replaceAll("'", "''")}'`;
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
async function session(email) {
  const client = createDbaClient({
    createClient: (u, k) => createClient(u, k, { auth: { persistSession: false, autoRefreshToken: false } }),
    config: { url, anonKey },
  });
  await signIn(client, { email, password });
  return client;
}
const seesClub = async (client) => {
  const r = await client.from('clubs').select('id').eq('id', clubId);
  return r.error ? `error ${r.error.code}` : r.data.length;
};
const invite = (client, inviter, userId) => client.from('club_memberships')
  .insert({ club_id: clubId, user_id: userId, role: 'trainer', status: 'invited', invited_by: inviter }).select('id').single();
async function browserSignIn(page, email) {
  await page.goto(`${base}account.html`);
  await page.waitForSelector('#status[data-state="signed-out"]', { timeout: 30000 });
  await page.fill('#signin-email', email);
  await page.fill('#signin-password', password);
  await page.click('#signin-btn');
  await page.waitForSelector('#status[data-state="signed-in"]', { timeout: 30000 });
}

const browser = await chromium.launch();
const diag = [];
const watch = (p) => {
  p.on('pageerror', (e) => diag.push(`pageerror: ${String(e?.stack || e).slice(0, 300)}`));
  p.on('response', (r) => { if (r.status() >= 500) diag.push(`http ${r.status()}: ${r.url().replace(/\?.*/, '')}`); });
};
const shot = async (page, name) => { if (shotDir && page) await page.screenshot({ path: path.join(shotDir, `${name}.png`), fullPage: true }).catch(() => {}); };

try {
  const ownerEmail = mail('owner');
  const adminEmail = mail('admin');
  const ownerId = await createUser(ownerEmail, 'club', 'Владелец Клуба E2E');
  const adminId = await createUser(adminEmail, 'club', 'Админ Платформы E2E');
  const strangerId = await createUser(mail('stranger'), 'client', 'Посторонний E2E');
  const trainerId = await createUser(mail('trainer'), 'trainer', 'Тренер Клуба E2E');
  const trainer2Id = await createUser(mail('trainer2'), 'trainer', 'Второй Тренер E2E');
  const soloId = await createUser(mail('solo'), 'trainer', 'Одиночный Тренер E2E');
  const soloClientId = await createUser(mail('soloclient'), 'client', 'Клиент Одиночки E2E');
  await sql(`update public.profiles set trainer_verified_at = now() where id in (${[trainerId, trainer2Id, soloId].map(lit).join(', ')})`);
  await sql(`insert into public.trainer_clients (trainer_id, client_id, status, requested_by, started_at) values (${lit(soloId)}, ${lit(soloClientId)}, 'active', ${lit(soloId)}, now())`);
  check('temporary club owner, platform admin, stranger, 2 club trainers, a solo trainer with a client', created.length === 7);

  // ---------------------------------------------------------------- 1. a new club is pending
  const owner = await session(ownerEmail);
  const made = await owner.from('clubs').insert({ name: `Клуб E2E ${run}`, city: 'Казань' }).select('id').single();
  clubId = made.data?.id || '';
  check('the club account creates a club (owner membership by the trigger)', !!clubId, made.error?.message || '');
  const [state] = await sql(`select c.verified_at is null as pending,
      exists (select 1 from public.club_memberships m where m.club_id = c.id and m.user_id = ${lit(ownerId)} and m.role = 'owner' and m.status = 'active') as owner
    from public.clubs c where c.id = ${lit(clubId)}`);
  check('a new club is NOT verified; the creator is its active owner', state?.pending === true && state?.owner === true, JSON.stringify(state ?? null));
  const stranger = await session(mail('stranger'));
  check('a stranger does not see a pending club', (await seesClub(stranger)) === 0);
  check('the owner sees their pending club', (await seesClub(owner)) === 1);
  const early = await invite(owner, ownerId, trainerId);
  check('the owner cannot invite a trainer into a pending club', !!early.error, early.error?.code || 'inserted');
  const trainer = await session(mail('trainer'));
  const ask = await trainer.from('club_memberships').insert({ club_id: clubId, user_id: trainerId, role: 'trainer', status: 'requested' }).select('id').single();
  check('a trainer cannot ask to join a pending club', !!ask.error, ask.error?.code || 'inserted');
  const notAdminList = await owner.rpc('list_club_verifications');
  const notAdminSet = await owner.rpc('set_club_verified', { p_club_id: clubId, p_verified: true });
  check('a club owner cannot call the admin RPCs (list / set)', notAdminList.error?.code === '42501' && notAdminSet.error?.code === '42501',
    `${notAdminList.error?.code} / ${notAdminSet.error?.code}`);

  // ---------------------------------------------------------------- 2. approval on #/admin/clubs
  await sql(`insert into private.platform_admins (user_id) values (${lit(adminId)})`);
  const actx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await actx.newPage();
  watch(page);
  await browserSignIn(page, adminEmail);
  await page.goto(`${base}#/home`);
  await page.waitForFunction(() => [...document.querySelectorAll('#nav a')].some((a) => a.getAttribute('href') === '#/admin/clubs'), null, { timeout: 30000 });
  check('site: the platform admin has «Проверка клубов» in the menu', true);
  await page.goto(`${base}#/admin/trainers`);
  await page.locator('.admin-tabs a[href="#/admin/clubs"]').waitFor({ timeout: 30000 });
  check('site: «Проверка тренеров» has the tabs «Тренеры / Клубы»', (await page.getAttribute('.admin-tabs a[aria-current="page"]', 'href')) === '#/admin/trainers');
  await page.click('.admin-tabs a[href="#/admin/clubs"]');
  await page.locator(`[data-verify-club-row="${clubId}"]`).waitFor({ timeout: 30000 });
  const rowText = await page.textContent(`[data-verify-club-row="${clubId}"]`);
  check('site: the pending club is listed with the city and the owner (name + e-mail)',
    rowText.includes('Казань') && rowText.includes('Владелец Клуба E2E') && rowText.includes(ownerEmail));
  await shot(page, 'club-admin-pending');
  await page.click(`[data-verify-club="${clubId}"][data-verify-value="true"]`);
  await page.waitForSelector(`[data-verify-club="${clubId}"][data-verify-value="false"]`, { timeout: 30000 });
  const [v] = await sql(`select verified_at is not null as ok, verified_by = ${lit(adminId)} as by_admin from public.clubs where id = ${lit(clubId)}`);
  check('«Подтвердить»: the club is verified, by this admin', v?.ok === true && v?.by_admin === true, JSON.stringify(v ?? null));
  await page.setViewportSize({ width: 390, height: 844 });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  check('site 390px: «Проверка клубов» without horizontal overflow', !overflow);
  await shot(page, 'club-admin-verified-390');

  // ---------------------------------------------------------------- 3. a verified club works
  check('a stranger sees the verified club', (await seesClub(stranger)) === 1);
  const inv = await invite(owner, ownerId, trainerId);
  check('the owner invites a verified trainer', !!inv.data?.id, inv.error?.message || '');
  const acc = await trainer.rpc('respond_club_membership', { p_membership_id: inv.data?.id, p_accept: true });
  const [m] = await sql(`select status from public.club_memberships where club_id = ${lit(clubId)} and user_id = ${lit(trainerId)}`);
  check('the trainer accepts — an active club trainer', !acc.error && m?.status === 'active', acc.error?.message || m?.status || '');

  // ---------------------------------------------------------------- 4. the solo trainer is untouched
  const soloLinks = await owner.from('trainer_clients').select('id').eq('trainer_id', soloId);
  const soloClient = await owner.from('profiles').select('id').eq('id', soloClientId);
  check('the club sees no link and no client of a solo trainer', !soloLinks.error && soloLinks.data.length === 0 && !soloClient.error && soloClient.data.length === 0,
    `${soloLinks.data?.length} / ${soloClient.data?.length}`);
  const solo = await session(mail('solo'));
  const soloOwn = await solo.from('trainer_clients').select('id').eq('client_id', soloClientId);
  check('the solo trainer still has their client', soloOwn.data?.length === 1);

  // ---------------------------------------------------------------- 5. withdrawal
  const admin = await session(adminEmail);
  const off = await admin.rpc('set_club_verified', { p_club_id: clubId, p_verified: false });
  check('the admin withdraws the verification', !off.error, off.error?.message || '');
  check('a stranger no longer sees the club', (await seesClub(stranger)) === 0);
  const late = await invite(owner, ownerId, trainer2Id);
  check('a withdrawn club cannot invite a new trainer', !!late.error, late.error?.code || 'inserted');
  const [still] = await sql(`select status from public.club_memberships where club_id = ${lit(clubId)} and user_id = ${lit(trainerId)}`);
  check('the existing club trainer stays a member', still?.status === 'active');
  check('the club trainer still sees the club', (await seesClub(trainer)) === 1);
  check('no page errors and no 5xx on the site', diag.length === 0, diag.join('; '));
  await actx.close();
} catch (err) {
  check('the run completed', false, String(err?.message || err));
} finally {
  await browser.close().catch(() => {});
  if (clubId) {
    const gone = await sql(`delete from public.clubs where id = ${lit(clubId)} returning 1`).catch(() => []);
    check('the test club deleted', gone?.length === 1);
  }
  for (const id of [...new Set(created)]) {
    const del = await fetch(`${url}/auth/v1/admin/users/${id}`, { method: 'DELETE', headers: adminHeaders });
    check('temporary user deleted', del.ok);
  }
}

const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
