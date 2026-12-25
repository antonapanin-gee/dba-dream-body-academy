// Раунд 3, этап 3 — DBA-M19 «Клубный режим»: live check on the deployed site and the hosted project.
// It grows with every M19 PR: M19-1 (migration 20261221100000), M19-2 (20261221110000), M19-3 (20261221120000), M19-4 (20261221130000), flag clubMode:
//
//   1. a club that a club account creates is NOT verified: a stranger does not see it, nobody can be
//      invited into it or ask to join it, a non-admin cannot call the admin RPCs;
//   2. a temporary platform admin approves it on #/admin/clubs (browser, tabs «Тренеры / Клубы»);
//   3. then a stranger sees it, the owner invites a verified trainer and the trainer accepts;
//   4. a solo trainer and their client stay invisible to the club;
//   4b. M19-2 on the site: the owner's «Мой клуб», a trainer found by name and invited, an admin
//      invited by e-mail, the trainer accepts on «Мои подопечные» (390 px), proposes a client, the
//      client agrees (390 px), the club sees name + trainer only; the trainer leaves — keeps the client;
//   4c. M19-3 (20261221120000): a package of a club client belongs to the club; the club admin marks
//      it paid on «Мой клуб» (390 px) and saves reminder defaults; they apply to the club client of a
//      trainer without own settings (the trainer sees a note), not to a solo pair; after the trainer
//      leaves the club can no longer mark the package;
//   4d. M19-4 (20261221130000): no report without the client's consent; the client opens the
//      progress (390 px); the admin sees the dashboard and the journal, downloads the club PDF
//      (no photos); the client sees the export; a club trainer / stranger see neither; revoking
//      stops the report at once;
//   5. withdrawing the verification hides the club and blocks a new invitation, the membership stays.
// Test users dba-e2e-test+club-…@example.com and their club are deleted at the end.
//
// Env: DEPLOYED_URL, SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_ADMIN_KEY (masked),
//      SUPABASE_ACCESS_TOKEN + PROJECT_REF (Management API: SQL checks and the admin row), SHOT_DIR.
import { chromium } from 'playwright';
import { createClient } from '@supabase/supabase-js';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { readFileSync } from 'node:fs';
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
  const clubAdminId = await createUser(mail('clubadmin'), 'club', 'Админ Клуба E2E');
  const clubClientId = await createUser(mail('clubclient'), 'client', 'Клиент Клуба E2E');
  const trainer3Id = await createUser(mail('trainer3'), 'trainer', 'Третий Тренер E2E');
  await sql(`update public.profiles set trainer_verified_at = now() where id in (${[trainerId, trainer2Id, trainer3Id, soloId].map(lit).join(', ')})`);
  await sql(`insert into public.trainer_clients (trainer_id, client_id, status, requested_by, started_at) values (${lit(soloId)}, ${lit(soloClientId)}, 'active', ${lit(soloId)}, now())`);
  check('temporary club owner and admin, platform admin, stranger, 3 trainers, a club client, a solo trainer with a client', created.length === 10);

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

  // ---------------------------------------------------------------- 4b. M19-2: the club screen, an admin, a club client
  await sql(`insert into public.trainer_clients (trainer_id, client_id, status, requested_by, started_at) values (${lit(trainerId)}, ${lit(clubClientId)}, 'active', ${lit(trainerId)}, now())`);
  const octx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const opage = await octx.newPage();
  watch(opage);
  await browserSignIn(opage, ownerEmail);
  await opage.goto(`${base}#/club`);
  await opage.locator('[data-club-trainers]').waitFor({ timeout: 30000 });
  check('site «Мой клуб»: the owner sees the club as verified with the active trainer',
    await opage.locator('[data-club-verified]').count() === 1 && (await opage.textContent('[data-club-trainers]')).includes('Тренер Клуба E2E'));
  await opage.click('#club-trainer-q');
  await opage.keyboard.type('Второй Тренер E2E');
  await opage.locator(`[data-club-invite-trainer="${trainer2Id}"]`).waitFor({ timeout: 30000 });
  const inviteButton = opage.locator(`[data-club-invite-trainer="${trainer2Id}"]`);
  if (await opage.evaluate(() => window.DBA_FEATURES?.clubTeamV21 === true)) {
    const [confirmed] = await Promise.all([
      opage.waitForEvent('dialog', { timeout: 10000 }).then(async dialog => {
        const expected = dialog.type() === 'confirm' && dialog.message() === 'Пригласить в клуб: Второй Тренер E2E?';
        if (expected) await dialog.accept();
        else await dialog.dismiss();
        return expected;
      }),
      inviteButton.click(),
    ]);
    if (!confirmed) throw new Error('Неожиданный запрос подтверждения приглашения тренера');
  } else {
    await inviteButton.click();
  }
  await opage.waitForFunction(() => /Приглашены/.test(document.querySelector('[data-club-trainers]')?.textContent || ''), null, { timeout: 30000 });
  const [inv2] = await sql(`select status, invited_by = ${lit(ownerId)} as by_owner from public.club_memberships where club_id = ${lit(clubId)} and user_id = ${lit(trainer2Id)}`);
  check('site: the owner finds a verified trainer by name and invites him', inv2?.status === 'invited' && inv2?.by_owner === true, JSON.stringify(inv2 ?? null));
  await opage.fill('#club-admin-email', mail('clubadmin'));
  await opage.click('[data-club-invite-admin]');
  await opage.waitForFunction(() => /приглашён/.test(document.querySelector('[data-club-admins]')?.textContent || ''), null, { timeout: 30000 });
  const [adm] = await sql(`select role, status from public.club_memberships where club_id = ${lit(clubId)} and user_id = ${lit(clubAdminId)}`);
  check('site: the owner invites an admin by e-mail (owner\'s decision 2)', adm?.role === 'admin' && adm?.status === 'invited', JSON.stringify(adm ?? null));
  const clubAdmin = await session(mail('clubadmin'));
  const admMembership = await clubAdmin.from('club_memberships').select('id').eq('club_id', clubId).eq('user_id', clubAdminId).single(); // the admin also sees the active members
  const admOk = await clubAdmin.rpc('respond_club_membership', { p_membership_id: admMembership.data?.id, p_accept: true });
  const admOv = await clubAdmin.rpc('get_club_overview', { p_club_id: clubId });
  check('the admin accepts and gets the club screen', !admOk.error && admOv.data?.my_role === 'admin', admOk.error?.message || admOv.error?.message || '');
  const admAdmin = await clubAdmin.rpc('invite_club_member', { p_club_id: clubId, p_role: 'admin', p_user_id: null, p_email: mail('stranger') });
  check('an admin cannot invite admins', admAdmin.error?.code === '42501', admAdmin.error?.code || 'invited');
  await shot(opage, 'club-owner-cabinet');

  const t2ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const t2page = await t2ctx.newPage();
  watch(t2page);
  await browserSignIn(t2page, mail('trainer2'));
  await t2page.goto(`${base}#/trainees`);
  await t2page.locator('[data-my-clubs] [data-club-accept="true"]').waitFor({ timeout: 30000 });
  await t2page.click('[data-my-clubs] [data-club-accept="true"]');
  await t2page.waitForFunction(() => /вы тренер клуба/.test(document.querySelector('[data-my-clubs]')?.textContent || ''), null, { timeout: 30000 });
  check('site 390px: the second trainer accepts the invitation on «Мои подопечные»', true);
  await t2ctx.close();

  const tctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const tpage = await tctx.newPage();
  watch(tpage);
  await browserSignIn(tpage, mail('trainer'));
  await tpage.goto(`${base}#/trainees/${clubClientId}`);
  await tpage.locator(`[data-link-club-propose]`).waitFor({ timeout: 30000 });
  await tpage.click('[data-link-club-propose]');
  await tpage.waitForFunction(() => /ждём согласия клиента/.test(document.querySelector('[data-link-club]')?.textContent || ''), null, { timeout: 30000 });
  const [prop] = await sql(`select club_proposed_id = ${lit(clubId)} as proposed, club_id is null as solo from public.trainer_clients where trainer_id = ${lit(trainerId)} and client_id = ${lit(clubClientId)}`);
  check('site: the trainer proposes to train the client in the club', prop?.proposed === true && prop?.solo === true, JSON.stringify(prop ?? null));
  const before = await owner.rpc('get_club_overview', { p_club_id: clubId });
  check('before the client agrees the club sees only a count', before.data?.pending_proposals === 1 && !JSON.stringify(before.data?.clients || []).includes('Клиент Клуба E2E'));
  await tctx.close();

  const cctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const cpage = await cctx.newPage();
  watch(cpage);
  await browserSignIn(cpage, mail('clubclient'));
  await cpage.goto(`${base}#/client`);
  await cpage.locator('[data-client-club] [data-club-accept="true"]').waitFor({ timeout: 30000 });
  check('site 390px: the client sees what the club will NOT see', (await cpage.textContent('[data-client-club]')).includes('Анкету, вес, замеры и фото прогресса клуб не видит'));
  await cpage.click('[data-client-club] [data-club-accept="true"]');
  await cpage.waitForFunction(() => /Вы тренируетесь/.test(document.querySelector('[data-client-club]')?.textContent || ''), null, { timeout: 30000 });
  const [agreed] = await sql(`select club_id = ${lit(clubId)} as club from public.trainer_clients where trainer_id = ${lit(trainerId)} and client_id = ${lit(clubClientId)}`);
  check('site: the client agrees — a club client', agreed?.club === true);
  await shot(cpage, 'club-client-390');
  await cctx.close();

  await opage.reload();
  await opage.locator('[data-club-client]').waitFor({ timeout: 30000 });
  const clientsText = await opage.textContent('[data-club-clients]');
  check('site «Мой клуб»: the client with their trainer, no e-mail', clientsText.includes('Клиент Клуба E2E') && clientsText.includes('Тренер Клуба E2E') && !clientsText.includes('@'));
  const ov = await owner.rpc('get_club_overview', { p_club_id: clubId });
  check('get_club_overview carries no e-mail of anyone', !JSON.stringify(ov.data || {}).includes('@example.com'));
  await sql(`insert into public.client_intakes (client_id, goal, injuries) values (${lit(clubClientId)}, 'e2e цель', 'e2e колено') on conflict (client_id) do nothing`);
  const peek = await owner.from('client_intakes').select('client_id').eq('client_id', clubClientId);
  const own = await trainer.from('client_intakes').select('client_id').eq('client_id', clubClientId);
  check('the club does not read the client\'s questionnaire (the trainer does)', !peek.error && peek.data.length === 0 && own.data?.length === 1, `${peek.data?.length} / ${own.data?.length}`);
  await octx.close();

  // ---------------------------------------------------------------- 4c. M19-3: club packages, the cash desk, reminder defaults
  const pkg = await trainer.rpc('create_client_package', { p_client_id: clubClientId, p_title: 'Пакет E2E', p_sessions_total: 8, p_starts_on: null, p_ends_on: null, p_paid: false, p_note: null });
  const pkgId = pkg.data?.id || '';
  const [pk] = pkgId ? await sql(`select club_id = ${lit(clubId)} as club from public.client_packages where id = ${lit(pkgId)}`) : [];
  check('a package the trainer makes for a club client belongs to the club', pk?.club === true, pkg.error?.message || JSON.stringify(pk ?? null));
  const trainer2s = await session(mail('trainer2'));
  const notStaff = await trainer2s.rpc('set_package_paid', { p_id: pkgId, p_paid: true });
  const notMember = await stranger.rpc('set_package_paid', { p_id: pkgId, p_paid: true });
  const t2peek = await trainer2s.from('client_packages').select('id').eq('id', pkgId);
  check('another club trainer and a stranger can neither mark it paid nor read it', notStaff.error?.code === '42501' && notMember.error?.code === '42501'
    && !t2peek.error && t2peek.data.length === 0, `${notStaff.error?.code} / ${notMember.error?.code} / ${t2peek.data?.length}`);
  const kctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const kpage = await kctx.newPage();
  watch(kpage);
  await browserSignIn(kpage, mail('clubadmin'));
  await kpage.goto(`${base}#/club`);
  await kpage.locator(`[data-club-paid="${pkgId}"][data-club-paid-value="true"]`).waitFor({ timeout: 30000 });
  const pkgText = await kpage.textContent('[data-club-packages]');
  check('site 390px «Мой клуб» (admin): the unpaid package with client and trainer, no e-mail',
    pkgText.includes('Пакет E2E') && pkgText.includes('Клиент Клуба E2E') && pkgText.includes('Тренер Клуба E2E') && !pkgText.includes('@'));
  await kpage.click(`[data-club-paid="${pkgId}"]`);
  await kpage.locator(`[data-club-paid="${pkgId}"][data-club-paid-value="false"]`).waitFor({ timeout: 30000 });
  const [paidRow] = await sql(`select paid_at is not null as paid, paid_marked_by = ${lit(clubAdminId)} as by_admin from public.client_packages where id = ${lit(pkgId)}`);
  check('site: the club admin marks the payment (owner\'s decision 4), recorded as the admin', paidRow?.paid === true && paidRow?.by_admin === true, JSON.stringify(paidRow ?? null));
  check('site: «Мой клуб» shows who marked it', (await kpage.textContent('[data-club-packages]')).includes('Админ Клуба E2E'));
  const tPaid = await trainer.from('client_packages').select('paid_at').eq('id', pkgId).single();
  check('the trainer sees the payment the club marked', !!tPaid.data?.paid_at, tPaid.error?.message || '');
  await kpage.locator('[data-club-rem="day"]').waitFor({ timeout: 30000 });
  await kpage.check('[data-club-rem="day"]');
  await kpage.uncheck('[data-club-rem="hour"]');
  await kpage.uncheck('[data-club-rem="email"]');
  await kpage.click('[data-club-rem-save]');
  await kpage.waitForFunction(() => /Сейчас: за день, только в приложении/.test(document.querySelector('[data-club-reminders]')?.textContent || ''), null, { timeout: 30000 });
  const [defs] = await sql(`select day_before, hour_before, email, updated_by = ${lit(clubAdminId)} as by_admin from public.club_reminder_defaults where club_id = ${lit(clubId)}`);
  check('site: the club saves reminder defaults (day before, in the app only)', defs?.day_before === true && defs?.hour_before === false && defs?.email === false && defs?.by_admin === true, JSON.stringify(defs ?? null));
  check('site 390px: «Мой клуб» (admin) without horizontal overflow', await kpage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
  await shot(kpage, 'club-admin-packages-390');
  await kctx.close();
  const eff = await sql(`select * from private.effective_reminders(${lit(trainerId)}, ${lit(clubClientId)})`);
  const effSolo = await sql(`select * from private.effective_reminders(${lit(soloId)}, ${lit(soloClientId)})`);
  check('the club defaults apply to the club client of a trainer without own settings; the solo pair stays off',
    eff.length === 1 && eff[0].day_before === true && eff[0].hour_before === false && effSolo.length === 0, `${JSON.stringify(eff)} / ${effSolo.length}`);
  const nctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const npage = await nctx.newPage();
  watch(npage);
  await browserSignIn(npage, mail('trainer'));
  await npage.goto(`${base}#/trainer`);
  await npage.locator('[data-club-defaults-note]').waitFor({ timeout: 30000 });
  check('site «Напоминания» (trainer): the note names the club and its defaults', (await npage.textContent('[data-club-defaults-note]')).includes(`Клуб E2E ${run}`));
  await nctx.close();

  // ---------------------------------------------------------------- 4d. M19-4: consent, dashboard, journal, the club's report
  await sql(`insert into public.workout_sessions (client_id, trainer_id, title, scheduled_on, status, completed_at)
    values (${lit(clubClientId)}, ${lit(trainerId)}, 'E2E клуб', current_date, 'completed', now())`);
  await sql(`insert into public.body_measurements (client_id, measured_at, weight_kg) values (${lit(clubClientId)}, now() - interval '1 day', 71.5)`);
  const repArgs = { p_client_id: clubClientId, p_from: new Date(Date.now() - 27 * 864e5).toISOString().slice(0, 10), p_to: new Date().toISOString().slice(0, 10), p_photos: true, p_package: true };
  const noConsent = await clubAdmin.rpc('get_progress_report', repArgs);
  check('without the client\'s consent the club cannot build the report (owner\'s decision 3)', noConsent.error?.code === '42501', noConsent.error?.code || 'built');
  const c2ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const c2page = await c2ctx.newPage();
  watch(c2page);
  await browserSignIn(c2page, mail('clubclient'));
  await c2page.goto(`${base}#/client`);
  await c2page.locator('[data-client-consent][data-consent-value="true"]').waitFor({ timeout: 30000 });
  check('site 390px: «Мой клуб видит мой прогресс» is off by default and says what the club never sees',
    (await c2page.textContent('[data-client-consent-box]')).includes('выключено') && (await c2page.textContent('[data-client-consent-box]')).includes('фото и переписку клуб не видит никогда'));
  await c2page.click('[data-client-consent][data-consent-value="true"]');
  await c2page.locator('[data-client-consent][data-consent-value="false"]').waitFor({ timeout: 30000 });
  const [cons] = await sql(`select revoked_at is null as open from public.club_client_consents where club_id = ${lit(clubId)} and client_id = ${lit(clubClientId)}`);
  check('site: the client opens the progress to the club', cons?.open === true, JSON.stringify(cons ?? null));
  await shot(c2page, 'club-client-consent-390');
  await c2ctx.close();

  const dctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
  const dpage = await dctx.newPage();
  watch(dpage);
  await browserSignIn(dpage, mail('clubadmin'));
  await dpage.goto(`${base}#/club`);
  await dpage.locator('[data-club-dashboard] [data-club-tile="clients"]').waitFor({ timeout: 30000 });
  const dashText = await dpage.textContent('[data-club-dashboard]');
  check('site «Мой клуб»: the dashboard — 1 client, the workout done, no client name',
    (await dpage.textContent('[data-club-tile="clients"] b')).trim() === '1' && dashText.includes('1 из 1') && !dashText.includes('Клиент Клуба E2E'), dashText.replace(/\s+/g, ' ').slice(0, 200));
  check('site «Мой клуб»: the journal lists the consent and the payment', (await dpage.textContent('[data-club-audit]')).includes('клиент открыл прогресс клубу')
    && (await dpage.textContent('[data-club-audit]')).includes('оплата отмечена'));
  await dpage.click(`[data-club-report="${clubClientId}"]`);
  await dpage.locator('[data-report-download]').waitFor({ timeout: 30000 });
  check('site: the club report — no photo box, the club note', await dpage.locator('input[name="sec-photos"]').count() === 0
    && (await dpage.textContent('form[data-report-form]')).includes('Отчёт для клуба'));
  const [download] = await Promise.all([dpage.waitForEvent('download', { timeout: 60000 }), dpage.click('[data-report-download]')]);
  const pdfPath = await download.path();
  const head = pdfPath ? readFileSync(pdfPath).subarray(0, 5).toString('latin1') : '';
  check('site: «Скачать PDF» gives a PDF', head === '%PDF-', head);
  await shot(dpage, 'club-report');
  await dctx.close();
  const viaApi = await clubAdmin.rpc('get_progress_report', repArgs);
  check('the club report: weight in, photos never, viewer = club', viaApi.data?.viewer === 'club' && viaApi.data?.weight?.length === 1
    && viaApi.data?.photos === null && viaApi.data?.photos_hidden === true, viaApi.error?.message || '');
  const [exp] = await sql(`select count(*)::int as n from public.report_exports where client_id = ${lit(clubClientId)} and generated_by = ${lit(clubAdminId)}`);
  const [aud] = await sql(`select count(*)::int as n from public.club_audit_log where club_id = ${lit(clubId)} and action = 'report_exported'`);
  check('the export is in the client\'s journal and in the club journal', exp?.n === 1 && aud?.n === 1, `${exp?.n} / ${aud?.n}`);
  const clubClient = await session(mail('clubclient'));
  const seen = await clubClient.from('report_exports').select('generated_by_name').eq('client_id', clubClientId);
  check('the client sees that the club admin exported the report', seen.data?.some((r) => r.generated_by_name === 'Админ Клуба E2E'), seen.error?.message || '');
  const t2dash = await trainer2s.rpc('get_club_dashboard', { p_club_id: clubId });
  const sDash = await stranger.rpc('get_club_dashboard', { p_club_id: clubId });
  const t2rep = await trainer2s.rpc('get_progress_report', repArgs);
  check('a club trainer and a stranger: no dashboard, no report', t2dash.error?.code === '42501' && sDash.error?.code === '42501' && t2rep.error?.code === '42501',
    `${t2dash.error?.code} / ${sDash.error?.code} / ${t2rep.error?.code}`);
  const t2audit = await trainer2s.from('club_audit_log').select('id').eq('club_id', clubId);
  const paAudit = await (await session(adminEmail)).from('club_audit_log').select('id').eq('club_id', clubId);
  check('the journal: a club trainer reads none, the platform admin reads it', !t2audit.error && t2audit.data.length === 0 && (paAudit.data?.length || 0) > 0,
    `${t2audit.data?.length} / ${paAudit.data?.length}`);
  const rv = await clubClient.rpc('revoke_club_consent', { p_club_id: clubId, p_scope: 'progress' });
  const afterRevoke = await clubAdmin.rpc('get_progress_report', repArgs);
  check('the client revokes — the club report is refused at once', !rv.error && afterRevoke.error?.code === '42501', rv.error?.message || afterRevoke.error?.code || 'built');

  // the trainer leaves the club — the client stays with the trainer (owner's decision 1)
  const [tm] = await sql(`select id from public.club_memberships where club_id = ${lit(clubId)} and user_id = ${lit(trainerId)}`);
  const left = await trainer.rpc('end_club_membership', { p_membership_id: tm?.id });
  const [after] = await sql(`select club_id is null as solo, status from public.trainer_clients where trainer_id = ${lit(trainerId)} and client_id = ${lit(clubClientId)}`);
  check('the trainer leaves the club: the client stays with the trainer, no longer the club\'s', !left.error && after?.solo === true && after?.status === 'active', JSON.stringify(after ?? null));
  const lateMark = await clubAdmin.rpc('set_package_paid', { p_id: pkgId, p_paid: false });
  const effAfter = await sql(`select * from private.effective_reminders(${lit(trainerId)}, ${lit(clubClientId)})`);
  check('after the trainer leaves: the club can no longer mark the package, its defaults no longer apply',
    lateMark.error?.code === '42501' && effAfter.length === 0, `${lateMark.error?.code || 'marked'} / ${effAfter.length}`);
  const back = await trainer.rpc('request_to_join_club', { p_club_id: clubId });
  check('the trainer may ask to join again', back.data?.status === 'requested', back.error?.message || '');

  // ---------------------------------------------------------------- 5. withdrawal
  const admin = await session(adminEmail);
  const off = await admin.rpc('set_club_verified', { p_club_id: clubId, p_verified: false });
  check('the admin withdraws the verification', !off.error, off.error?.message || '');
  check('a stranger no longer sees the club', (await seesClub(stranger)) === 0);
  const late = await invite(owner, ownerId, trainer3Id);
  check('a withdrawn club cannot invite a new trainer', !!late.error, late.error?.code || 'inserted');
  const [still] = await sql(`select status from public.club_memberships where club_id = ${lit(clubId)} and user_id = ${lit(trainer2Id)}`);
  check('the existing club trainer stays a member', still?.status === 'active');
  const trainer2 = await session(mail('trainer2'));
  check('the club trainer still sees the club', (await seesClub(trainer2)) === 1);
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
