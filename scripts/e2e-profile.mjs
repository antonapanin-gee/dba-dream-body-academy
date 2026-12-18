// DBA-M01/M02 правка 1 (owner-approved 2026-12-18) on the DEPLOYED site: the «Профиль» screen
// (account.html) is fully editable and has no «Каталоги» block.
//   name: saved -> visible after a reload (profiles.full_name and the auth metadata);
//   password: a wrong current password is refused and changes nothing; the right one sets the
//     new password -> signing in with the new password works, the old one does not;
//   e-mail: the change is requested from the form (example.com is refused by Auth's mail-domain
//     check — no real mailbox); the pending change (user.new_email) is shown on the profile; the
//     confirmation link for the NEW address (admin generate_link email_change_new — no real
//     mailbox needed) returns to account.html?email=changed -> «E-mail изменён», the new
//     address signs in; mailer_secure_email_change_enabled is reported (must be false).
//   menu (DBA-M15 правка 2): the drawer is built for the role — no trainer items for a client.
// A temporary, pre-confirmed client (dba-e2e-test+…@example.com) is created with the admin key
// and deleted at the end.
//
// Env: DEPLOYED_URL, SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_ADMIN_KEY (masked, CI only);
//      SUPABASE_ACCESS_TOKEN + PROJECT_REF (optional: read the Auth setting); SHOT_DIR (optional).
import { chromium } from 'playwright';
import { randomBytes } from 'node:crypto';
import path from 'node:path';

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
const password = `E2e${randomBytes(12).toString('hex')}1`; // random, never printed
const newPassword = `N2e${randomBytes(12).toString('hex')}2`;
const email = `dba-e2e-test+profile-${run}@example.com`;
const newEmail = `dba-e2e-test+profile-new-${run}@example.com`;
let userId = '';

const admin = async (p, opts = {}) => {
  const res = await fetch(`${url}/auth/v1/admin${p}`, { headers: adminHeaders, ...opts });
  return res.json();
};
async function passwordWorks(mail, pw) {
  const res = await fetch(`${url}/auth/v1/token?grant_type=password`, {
    method: 'POST', headers: { apikey: anonKey, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: mail, password: pw }),
  });
  return res.ok;
}
async function authSetting() {
  const token = process.env.SUPABASE_ACCESS_TOKEN, ref = process.env.PROJECT_REF;
  if (!token || !ref) return null;
  const res = await fetch(`https://api.supabase.com/v1/projects/${ref}/config/auth`, { headers: { Authorization: `Bearer ${token}` } });
  return res.ok ? (await res.json()).mailer_secure_email_change_enabled : null;
}

const browser = await chromium.launch();
const diag = [];
try {
  const secure = await authSetting();
  if (secure !== null) check('Auth: e-mail change confirmed on the NEW address only (secure change off)', secure === false, `mailer_secure_email_change_enabled=${secure}`);
  const created = await admin('/users', {
    method: 'POST',
    body: JSON.stringify({ email, password, email_confirm: true, user_metadata: { account_role: 'client', full_name: 'E2E Профиль' } }),
  });
  userId = created?.id || '';
  check('temporary client created', !!userId);

  for (const width of [1280, 390]) {
    const ctx = await browser.newContext({ viewport: { width, height: 900 } });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => diag.push(`pageerror: ${String(e).slice(0, 300)}`));
    const W = `${width}px:`;
    await page.goto(`${base}account.html`);
    await page.waitForSelector('#status[data-state="signed-out"]', { timeout: 30000 });
    await page.fill('#signin-email', width === 1280 ? email : newEmail);
    await page.fill('#signin-password', width === 1280 ? password : newPassword);
    await page.click('#signin-btn');
    await page.waitForSelector('#status[data-state="signed-in"], #status[data-state="error"]', { timeout: 30000 });
    check(`${W} signed in on account.html`, (await page.getAttribute('#status', 'data-state')) === 'signed-in', await page.textContent('#status'));
    check(`${W} three forms, no «Каталоги» block`, (await page.locator('#name-form, #email-form, #password-form').count()) === 3
      && !((await page.textContent('#signed-in')) || '').includes('Каталоги'));
    // DBA-M15 (правка 2): the drawer of a client has no trainer items. The drawer is closed (hidden),
    // so wait for the attribute (attached), not for visibility.
    const roleMenu = await page.waitForSelector('#account-nav[data-role="client"]', { state: 'attached', timeout: 15000 }).then(() => true, () => false);
    check(`${W} drawer built for the client role`, roleMenu);
    if (roleMenu) {
      await page.click('#menu-toggle');
      await page.waitForSelector('#dba-drawer.is-open', { timeout: 5000 });
      const labels = await page.locator('#account-nav a').allTextContents();
      check(`${W} client menu: no «Мои подопечные» / «Мои пакеты»`, !labels.includes('Мои подопечные') && !labels.includes('Мои пакеты') && labels.includes('Мои тренировки'), labels.join(', '));
      await page.click('#menu-close');
    }
    check(`${W} no horizontal scroll`, await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    if (width === 390) {
      if (shotDir) await page.screenshot({ path: path.join(shotDir, 'profile-390.png'), fullPage: true });
      await ctx.close();
      continue;
    }
    // --- name ----------------------------------------------------------------
    const NAME = `E2E Анна ${run.slice(-4)}`;
    await page.fill('#name-input', NAME);
    await page.click('#name-btn');
    await page.waitForSelector('#name-msg[data-state]', { timeout: 15000 });
    check('name saved', (await page.textContent('#name-msg')) === 'Имя сохранено', await page.textContent('#name-msg'));
    await page.reload();
    await page.waitForSelector('#status[data-state="signed-in"]', { timeout: 30000 });
    check('name visible after a reload', (await page.textContent('#me-name')) === NAME && (await page.inputValue('#name-input')) === NAME);
    const u1 = await admin(`/users/${userId}`);
    check('name also in the auth metadata', u1?.user_metadata?.full_name === NAME, u1?.user_metadata?.full_name);

    // --- password --------------------------------------------------------------
    await page.fill('#pw-current', 'Wrong12345'); await page.fill('#pw-new', newPassword); await page.fill('#pw-confirm', newPassword);
    await page.click('#password-btn');
    await page.waitForSelector('#password-msg[data-state]', { timeout: 15000 });
    check('wrong current password refused', (await page.textContent('#password-msg')).includes('Текущий пароль неверный'), await page.textContent('#password-msg'));
    check('…and the password is unchanged', await passwordWorks(email, password));
    await page.fill('#pw-current', password);
    await page.click('#password-btn');
    await page.waitForFunction(() => document.getElementById('password-msg').textContent === 'Пароль изменён', null, { timeout: 15000 })
      .catch(() => {});
    check('password changed', (await page.textContent('#password-msg')) === 'Пароль изменён', await page.textContent('#password-msg'));
    check('new password signs in, the old one does not', (await passwordWorks(email, newPassword)) && !(await passwordWorks(email, password)));

    // --- e-mail ------------------------------------------------------------------
    await page.fill('#email-input', newEmail);
    await page.click('#email-btn');
    await page.waitForSelector('#email-msg[data-state]', { timeout: 15000 });
    const emailMsg = (await page.textContent('#email-msg')) || '';
    // example.com has no mail server: Supabase Auth refuses to mail it (email_address_invalid), and
    // the built-in mailer allows ~2 letters an hour (over_email_send_rate_limit). Either refusal
    // means the request reached Auth and the form explained it; a real mailbox is the owner's check.
    check('e-mail change requested from the form (sent, or refused by Auth\'s mail checks with a clear message)',
      emailMsg.includes(`Письмо отправлено на ${newEmail}`) || emailMsg.includes('в адресе ошибка') || emailMsg.includes('Слишком много запросов'), emailMsg);
    const link = await admin('/generate_link', {
      method: 'POST',
      body: JSON.stringify({ type: 'email_change_new', email, new_email: newEmail, redirect_to: `${base}account.html?email=changed` }),
    });
    const action = link?.action_link || link?.properties?.action_link;
    check('confirmation link for the new address generated', !!action);
    const u2 = await admin(`/users/${userId}`);
    check('pending new_email on the account, old address still active', u2?.new_email === newEmail && u2?.email === email, `${u2?.email} -> ${u2?.new_email}`);
    await page.reload();
    await page.waitForSelector('#status[data-state="signed-in"]', { timeout: 30000 });
    check('pending change shown on the profile', ((await page.textContent('#email-pending')) || '').includes(newEmail));
    if (action) {
      await page.goto(action);
      await page.waitForSelector('#status[data-state="email-changed"], #status[data-state="signed-out"], #status[data-state="error"]', { timeout: 30000 });
      check('link returns to the profile: «E-mail изменён»', (await page.getAttribute('#status', 'data-state')) === 'email-changed', `${page.url().replace(/#.*/, '')} ${await page.textContent('#status')}`);
      const u3 = await admin(`/users/${userId}`);
      check('account e-mail is the new address', u3?.email === newEmail, u3?.email);
      check('new address + new password sign in', await passwordWorks(newEmail, newPassword));
      if (shotDir) await page.screenshot({ path: path.join(shotDir, 'profile-1280.png'), fullPage: true });
    }
    await ctx.close();
  }
} catch (err) {
  check('profile e2e ran without an exception', false, String(err?.stack || err).slice(0, 500));
} finally {
  await browser.close();
  if (userId) {
    const res = await fetch(`${url}/auth/v1/admin/users/${userId}`, { method: 'DELETE', headers: adminHeaders });
    check('temporary user deleted', res.ok);
  }
  if (diag.length) console.log('diagnostics:\n  ' + diag.join('\n  '));
}
const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
