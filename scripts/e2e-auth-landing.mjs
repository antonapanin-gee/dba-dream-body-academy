// DBA-M01 / DBA-M15 browser check: lands index.html and account.html on Supabase Auth
// e-mail-link URLs (invite, recovery, magic link, expired/rejected links) with a stubbed
// supabase-js (scripts/fixtures/stub-supabase.js) and checks the «Завершение регистрации»
// flow never shows «Страница не найдена». Needs the `playwright` package and a Chromium:
//   npm run test:auth-landing          (or: node scripts/e2e-auth-landing.mjs [repo-dir])
import { chromium } from 'playwright';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { isoDay, isoWeek, weekDays, shiftWeek } from '../js/supabase/trainer-week.js';

const root = process.argv[2] || new URL('..', import.meta.url).pathname;
const stub = await readFile(new URL('./fixtures/stub-supabase.js', import.meta.url), 'utf8');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css' };
const server = http.createServer(async (req, res) => {
  const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const file = path.join(root, p.endsWith('/') ? p + 'index.html' : p);
  try { const body = await readFile(file); res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' }); res.end(body); }
  catch { res.writeHead(404); res.end('nf'); }
}).listen(0);
const BASE = `http://127.0.0.1:${server.address().port}/`;
const browser = await chromium.launch();
const TOKEN = 'a'.repeat(64);
const results = [];
// A planned workout's day must stay ahead of «today»: a past day reads as missed (O / R broke on 2026-12-21).
const SOON = (() => { const x = new Date(Date.now() + 2 * 864e5); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; })();
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`); };
// правка 3: the medical block — «Нет» everywhere, pressure normal (pregnancy «Нет» when asked).
async function answerMedicalNo(page) {
  for (const box of await page.locator('#intake-form .intake-yn').all()) await box.locator('input[value="no"]').check();
  await page.check('input[name="pressure"][value="normal"]');
  if (await page.locator('input[name="pregnancy"]').count()) await page.check('input[name="pregnancy"][value="no"]');
}

async function open(url, stubState) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('https://esm.sh/**', (r) => r.fulfill({ contentType: 'text/javascript', body: stub }));
  await page.addInitScript((s) => {
    window.__stub = s;
    window.__h1 = [];
    new MutationObserver(() => { document.querySelectorAll('#app h1').forEach((h) => { const t = h.textContent.trim(); if (window.__h1.at(-1) !== t) window.__h1.push(t); }); })
      .observe(document, { childList: true, subtree: true });
  }, stubState);
  await page.goto(url);
  return { page, ctx, errors };
}
const h1s = (page) => page.evaluate(() => window.__h1);
const calls = (page) => page.evaluate(() => window.__stub.calls);
const invited = { id: 'u1', email: 'new@example.com', invited_at: '2026-12-15T10:00:00Z', email_confirmed_at: '2026-12-15T10:01:00Z', user_metadata: { account_role: 'client' } };
const linkHash = (type) => `#access_token=eyJ.a.b&expires_at=1799999999&expires_in=3600&refresh_token=r1&token_type=bearer&type=${type}`;

// A. invite link, ?invite lost, trainer found by verified e-mail
{
  const { page, ctx, errors } = await open(BASE + linkHash('invite'), {
    hashValid: true, user: invited, profile: { id: 'u1', account_role: 'client', full_name: '' },
    functions: {
      'list-pending': { data: { eligible: true, invitations: [{ id: 'i1', trainer_name: 'Данил', expires_at: '2026-12-20' }], expired: 0 }, error: null },
      'accept-pending': { data: { status: 'accepted', accepted: [{ trainer_name: 'Данил' }], expired: 0, failed: 0 }, error: null },
    },
  });
  await page.getByRole('heading', { name: 'Завершите регистрацию' }).waitFor({ timeout: 8000 });
  check('A invite: lands on #/auth/complete', page.url().endsWith('#/auth/complete'), page.url());
  check('A invite: shows inviting trainer', await page.getByText('Данил').isVisible());
  await page.click('#auth-submit');
  check('A invite: name required (native validation blocks submit)', await page.$eval('#auth-name', (el) => !el.checkValidity()) && !(await calls(page)).some(([k]) => k === 'updateUser'));
  await page.fill('#auth-name', 'Мария');
  await page.fill('#auth-password', 'abcd1234'); await page.fill('#auth-password2', 'abcd9999');
  await page.click('#auth-submit');
  check('A invite: mismatch message', (await page.textContent('#auth-error')).includes('не совпадают'));
  await page.fill('#auth-name', 'Мария');
  await page.fill('#auth-password', 'abcd1234'); await page.fill('#auth-password2', 'abcd1234');
  await page.click('#auth-submit');
  // DBA-M02: right after the invitation is accepted the questionnaire pops up (optional).
  await page.waitForFunction(() => location.hash === '#/intake?welcome=1', null, { timeout: 8000 });
  await page.getByRole('heading', { name: 'Расскажите о себе тренеру' }).waitFor({ timeout: 8000 });
  check('A invite: questionnaire pops up with «Заполнить позже»', await page.locator('#intake-later').isVisible());
  const c = await calls(page);
  check('A invite: password + name saved', c.some(([k, a]) => k === 'updateUser' && a.password === 'abcd1234' && a.data.full_name === 'Мария' && a.data.registration_completed_at));
  check('A invite: profile name updated', c.some(([k, a]) => k === 'profiles.update' && a.full_name === 'Мария'));
  check('A invite: pending invitations accepted', c.some(([k, n, b]) => k === 'invoke' && n === 'accept-invite' && b.action === 'accept-pending'));
  check('A invite: toast', (await page.textContent('#toast')).includes('Регистрация завершена'));
  const seen = await h1s(page);
  check('A invite: never showed 404', !seen.includes('Страница не найдена'), seen.join(' → '));
  // правка 3: 7 blocks step by step, the medical block is required.
  check('A step 1 of 7 with the block list', (await page.textContent('.intake-progress-text')).includes('Шаг 1 из 7')
    && await page.locator('.intake-step').count() === 7 && (await page.textContent('[data-step="medical"]')).includes('обязательно'));
  await page.fill('#intake-weight_kg', '80');
  await page.check('input[name="goal_code"][value="weight_loss"]');
  await page.click('#intake-save');
  await page.waitForFunction(() => location.hash === '#/intake?welcome=1&step=medical', null, { timeout: 8000 });
  const first = (await calls(page)).filter(([k]) => k === 'client_intakes.upsert');
  check('A block 1 saved: only the answers given, others null', first.length === 1 && first[0][1].weight_kg === 80 && first[0][1].goal_code === 'weight_loss'
    && first[0][1].height_cm === null && first[0][1].client_id === 'u1', JSON.stringify(first));
  await page.click('#intake-save');
  await page.locator('#intake-err-pressure').waitFor({ timeout: 5000 });
  check('A medical block is required: errors, nothing saved', await page.locator('#intake-form .intake-error[id^="intake-err-"]').count() >= 14
    && (await calls(page)).filter(([k]) => k === 'client_intakes.upsert').length === 1);
  await answerMedicalNo(page);
  check('A details hidden until «Да»', await page.locator('#intake-injuries').isHidden());
  await page.check('input[name="injuries_any"][value="yes"]');
  check('A «Да» opens the details', await page.locator('#intake-injuries').isVisible());
  await page.fill('#intake-injuries', 'Правое колено');
  if (process.env.SHOT_DIR) {
    await page.screenshot({ path: path.join(process.env.SHOT_DIR, 'intake-medical-1280.png'), fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: path.join(process.env.SHOT_DIR, 'intake-medical-390.png'), fullPage: true });
    await page.setViewportSize({ width: 1280, height: 800 });
  }
  await page.click('#intake-save');
  await page.waitForFunction(() => location.hash === '#/intake?welcome=1&step=experience', null, { timeout: 8000 });
  const med = (await calls(page)).filter(([k]) => k === 'client_intakes.upsert').at(-1)[1];
  check('A medical block saved: injuries column + answers.medical', med.injuries === 'Правое колено' && med.answers.medical.pressure === 'normal'
    && med.answers.medical.parq_chest === 'no' && med.answers.medical.injuries_any === 'yes', JSON.stringify(med));
  // the step list is redrawn after the save answer: wait for it instead of reading it at once
  check('A medical step shows ✓', await page.waitForFunction(() => document.querySelector('[data-step="medical"]')?.textContent.includes('✓'), null, { timeout: 8000 })
    .then(() => true, () => false));
  await page.check('input[name="workouts_per_week"][value="3"]');
  await page.click('#intake-exit');
  await page.waitForFunction(() => location.hash === '#/client', null, { timeout: 8000 });
  const saved = (await calls(page)).filter(([k]) => k === 'client_intakes.upsert').at(-1);
  check('A «Сохранить и выйти»: block 3 saved, earlier blocks kept', saved && saved[1].workouts_per_week === 3 && saved[1].answers.medical?.pressure === 'normal', JSON.stringify(saved));
  check('A questionnaire saved: toast, no reminder on #/client', (await page.textContent('#toast')).includes('Анкета сохранена')
    && !(await page.getByRole('heading', { name: 'Заполните анкету' }).count()) && !(await page.getByRole('heading', { name: 'Заполните блок «Здоровье»' }).count()));
  check('A invite: no page errors', errors.length === 0, errors.join('; '));
  await ctx.close();
}
// B. expired / reused link
{
  const { page, ctx, errors } = await open(BASE + '#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired', { hashValid: true, user: null, profile: null });
  await page.getByRole('heading', { name: 'Ссылка устарела или уже использована' }).waitFor({ timeout: 8000 });
  check('B expired: error screen at #/auth/complete', page.url().endsWith('#/auth/complete'), page.url());
  check('B expired: reset link offered', await page.getByRole('link', { name: 'Восстановить пароль' }).isVisible());
  check('B expired: never showed 404', !(await h1s(page)).includes('Страница не найдена'));
  check('B expired: no page errors', errors.length === 0, errors.join('; '));
  await ctx.close();
}
// B2. expired link but ?invite token still present -> token form too
{
  const { page, ctx } = await open(`${BASE}?invite=${TOKEN}#error=access_denied&error_code=otp_expired`, { hashValid: true, user: null, profile: null });
  await page.getByRole('heading', { name: 'Приглашение от тренера' }).waitFor({ timeout: 8000 });
  check('B2 expired + ?invite: token form shown', await page.locator('#invite-email').isVisible());
  check('B2 expired + ?invite: token kept in URL', page.url().includes('?invite=' + TOKEN));
  await ctx.close();
}
// C. token rejected (e.g. other project)
{
  const { page, ctx } = await open(BASE + linkHash('invite'), { hashValid: false, user: null, profile: null });
  await page.getByRole('heading', { name: 'Не удалось войти по ссылке' }).waitFor({ timeout: 8000 });
  check('C rejected token: error screen, tokens removed from URL', page.url().endsWith('#/auth/complete') && !page.url().includes('access_token'), page.url());
  check('C rejected token: never showed 404', !(await h1s(page)).includes('Страница не найдена'));
  await ctx.close();
}
// D. recovery
{
  const user = { id: 'u2', email: 'old@example.com', user_metadata: { account_role: 'trainer' } };
  const { page, ctx, errors } = await open(BASE + linkHash('recovery'), { hashValid: true, user, profile: { id: 'u2', account_role: 'trainer', full_name: 'Данил' } });
  await page.getByRole('heading', { name: 'Новый пароль' }).waitFor({ timeout: 8000 });
  check('D recovery: no name field', !(await page.locator('#auth-name').count()));
  await page.fill('#auth-password', 'newpass123'); await page.fill('#auth-password2', 'newpass123');
  await page.click('#auth-submit');
  await page.waitForFunction(() => location.hash === '#/trainer', null, { timeout: 8000 });
  const c = await calls(page);
  check('D recovery: password saved, profile untouched', c.some(([k, a]) => k === 'updateUser' && a.password === 'newpass123') && !c.some(([k]) => k === 'profiles.update'));
  check('D recovery: no page errors', errors.length === 0, errors.join('; '));
  await ctx.close();
}
// D2. recovery error from Supabase (same password)
{
  const user = { id: 'u2', email: 'old@example.com', user_metadata: {} };
  const { page, ctx } = await open(BASE + linkHash('recovery'), { hashValid: true, user, profile: { id: 'u2', account_role: 'client', full_name: 'X' },
    updateError: { code: 'same_password', message: 'New password should be different from the old password.' } });
  await page.getByRole('heading', { name: 'Новый пароль' }).waitFor({ timeout: 8000 });
  await page.fill('#auth-password', 'newpass123'); await page.fill('#auth-password2', 'newpass123');
  await page.click('#auth-submit');
  await page.waitForFunction(() => document.querySelector('#auth-error')?.textContent.includes('отличаться'), null, { timeout: 8000 });
  check('D2 recovery: Supabase error shown in Russian on the form', true);
  await ctx.close();
}
// E. existing client, magic link with ?invite token
{
  const user = { id: 'u3', email: 'client@example.com', user_metadata: { registration_completed_at: 'x' } };
  const { page, ctx } = await open(`${BASE}?invite=${TOKEN}${linkHash('magiclink')}`, { hashValid: true, user, profile: { id: 'u3', account_role: 'client', full_name: 'Алексей' },
    functions: { 'list-pending': { data: { eligible: true, invitations: [{ id: 'i1', trainer_name: 'Анна', expires_at: 'x' }], expired: 0 }, error: null }, token: { data: { status: 'accepted' }, error: null } } });
  await page.getByRole('heading', { name: 'Приглашение от тренера' }).waitFor({ timeout: 8000 });
  check('E magic link: no password prompt', !(await page.locator('#auth-password').count()));
  await page.click('#auth-submit');
  await page.waitForFunction(() => location.hash === '#/intake?welcome=1', null, { timeout: 8000 });
  await page.locator('#intake-later').waitFor({ timeout: 8000 });
  await page.click('#intake-later');
  await page.waitForFunction(() => location.hash === '#/client', null, { timeout: 8000 });
  await page.getByRole('heading', { name: 'Заполните анкету' }).waitFor({ timeout: 8000 });
  check('E «Заполнить позже»: remembered in user metadata, reminder on #/client',
    (await calls(page)).some(([k, a]) => k === 'updateUser' && a.data?.intake_prompt_dismissed_at));
  const c = await calls(page);
  check('E magic link: accepted via URL token', c.some(([k, n, b]) => k === 'invoke' && n === 'accept-invite' && b.token === TOKEN));
  check('E magic link: ?invite removed from URL', !page.url().includes('invite='), page.url());
  await ctx.close();
}
// E2. plain magic-link sign-in with nothing pending -> straight to role home
{
  const user = { id: 'u4', email: 't@example.com', user_metadata: {} };
  const { page, ctx } = await open(BASE + linkHash('magiclink'), { hashValid: true, user, profile: { id: 'u4', account_role: 'trainer', full_name: 'T' } });
  await page.waitForFunction(() => location.hash === '#/trainer', null, { timeout: 8000 });
  check('E2 plain magic link: trainer home', true);
  check('E2 plain magic link: never showed 404', !(await h1s(page)).includes('Страница не найдена'));
  await ctx.close();
}
// E3. «Заполнить позже» earlier -> a later accepted invitation does not pop the questionnaire up
{
  const user = { id: 'u6', email: 'c6@example.com', user_metadata: { registration_completed_at: 'x', intake_prompt_dismissed_at: 'x' } };
  const { page, ctx } = await open(`${BASE}?invite=${TOKEN}${linkHash('magiclink')}`, { hashValid: true, user, profile: { id: 'u6', account_role: 'client', full_name: 'Ира' },
    functions: { 'list-pending': { data: { eligible: true, invitations: [{ id: 'i1', trainer_name: 'Анна', expires_at: 'x' }], expired: 0 }, error: null }, token: { data: { status: 'accepted' }, error: null } } });
  await page.locator('#auth-submit').waitFor({ timeout: 8000 });
  await page.click('#auth-submit');
  await page.waitForFunction(() => location.hash === '#/client', null, { timeout: 8000 });
  check('E3 put off before: straight to #/client', true);
  await ctx.close();
}
// K. «Моя анкета» from the menu: filled answers, validation, save
{
  const user = { id: 'u7', email: 'c7@example.com', user_metadata: { registration_completed_at: 'x' } };
  const intake = { client_id: 'u7', birth_date: '1995-04-20', height_cm: 168, weight_kg: 80, goal_code: 'definition', experience_level: '1_3y',
    injuries: null, dietary_notes: 'Без лактозы', workouts_per_week: 4, updated_at: '2026-12-10T10:00:00Z' };
  const { page, ctx, errors } = await open(BASE + '#/client', { hashValid: true, user, storedSession: true, intake,
    profile: { id: 'u7', account_role: 'client', full_name: 'Ольга' } });
  await page.locator('#menu-toggle').click();
  await page.getByRole('link', { name: 'Моя анкета' }).click();
  await page.getByRole('heading', { name: 'Моя анкета' }).waitFor({ timeout: 8000 });
  check('K «Моя анкета»: answers pre-filled, old goal kept, no «Заполнить позже»', await page.inputValue('#intake-weight_kg') === '80'
    && await page.isChecked('input[name="goal_code"][value="definition"]') && !(await page.locator('#intake-later').count()));
  await page.fill('#intake-height_cm', '400');
  await page.fill('#intake-weight_kg', '78,5');
  await page.click('#intake-save');
  await page.locator('#intake-err-height_cm').waitFor({ timeout: 5000 });
  check('K validation: message next to the field, focus on it, typed values kept', (await page.textContent('#intake-err-height_cm')).includes('от 50 до 260')
    && await page.evaluate(() => document.activeElement?.id) === 'intake-height_cm' && await page.inputValue('#intake-weight_kg') === '78,5'
    && !(await calls(page)).some(([k]) => k === 'client_intakes.upsert'));
  await page.fill('#intake-height_cm', '168');
  await page.click('#intake-save');
  await page.waitForFunction(() => window.__stub.calls.some((c) => c[0] === 'client_intakes.upsert'), null, { timeout: 8000 });
  const saved = (await calls(page)).find(([k]) => k === 'client_intakes.upsert')[1];
  check('K save: new weight 78.5, other answers kept', saved.weight_kg === 78.5 && saved.height_cm === 168 && saved.goal_code === 'definition'
    && saved.birth_date === '1995-04-20' && !('dietary_notes' in saved) && !('workouts_per_week' in saved), JSON.stringify(saved));
  await page.waitForFunction(() => location.hash === '#/intake?step=medical', null, { timeout: 8000 });
  check('K save: next block «Здоровье» of «Моя анкета»', (await page.textContent('.intake-progress-text')).includes('Шаг 2 из 7'));
  // Draft: unsaved answers survive a reload on this device.
  await page.check('input[name="injuries_any"][value="yes"]');
  await page.fill('#intake-injuries', 'Плечо');
  await page.reload();
  await page.locator('#intake-injuries').waitFor({ timeout: 8000 });
  check('K draft: unsaved answers survive a reload', await page.inputValue('#intake-injuries') === 'Плечо'
    && await page.isChecked('input[name="injuries_any"][value="yes"]'));
  await page.click('#intake-back');
  await page.waitForFunction(() => location.hash === '#/intake?step=main', null, { timeout: 8000 });
  await page.click('[data-step="nutrition"]');
  await page.locator('#intake-dietary_notes').waitFor({ timeout: 8000 });
  check('K jump to «Питание»: the old answer is there', await page.inputValue('#intake-dietary_notes') === 'Без лактозы');
  check('K no page errors', errors.length === 0, errors.join('; '));
  await ctx.close();
}
// L. trainer's trainee card: «Анкета не заполнена» / the answers
for (const [label, intake] of [['empty', null], ['filled', { client_id: 'c9', birth_date: '1995-04-20', height_cm: 168, weight_kg: 78, goal_code: 'muscle_gain',
  experience_level: 'lt_1y', injuries: 'Колено', dietary_notes: null, workouts_per_week: 3, updated_at: '2026-12-15T10:00:00Z' }]]) {
  const user = { id: 't9', email: 't9@example.com', user_metadata: {} };
  const { page, ctx, errors } = await open(BASE + '#/trainees/c9', { hashValid: true, user, storedSession: true, intake,
    profile: { id: 't9', account_role: 'trainer', full_name: 'Данил' },
    tables: { trainer_clients: [{ id: 'l9', status: 'active', started_at: '2026-12-14T10:00:00Z', client: { id: 'c9', full_name: 'Анна' } }] } });
  await page.getByRole('heading', { name: 'Карточка клиента · Анна' }).waitFor({ timeout: 8000 });
  await page.waitForFunction(() => !document.querySelector('[data-intake-fold]')?.textContent.includes('загрузка'), null, { timeout: 8000 });
  // Task 3: collapsed by default — the status is on the «Анкета» row; a press opens it.
  check(`L card (${label}): questionnaire collapsed, status on the row`, await page.getAttribute('[data-intake-fold]', 'aria-expanded') === 'false'
    && (await page.textContent('[data-intake-fold]')).includes(intake ? 'заполнена' : 'не заполнена') && await page.locator('#trainee-intake-body').isHidden());
  await page.click('[data-intake-fold]');
  const text = await page.textContent('#app');
  if (!intake) check('L card, empty: «Анкета не заполнена»', text.includes('Анкета не заполнена') && !text.includes('пока недоступна'));
  else check('L card, filled: answers with Russian labels', ['Набор массы', 'До года', '3 тренировки', '168 см', '78 кг', 'Колено'].every((t) => text.includes(t)), text.slice(0, 400));
  // правка 3: red flags of the medical block on top of the card.
  const flags = await page.textContent('.red-flags');
  if (!intake) check('L card, empty: «медблок анкеты не заполнен» on top', flags.includes('медблок анкеты не заполнен'));
  else check('L card, filled: red flag «Травмы и операции: Колено» on top', flags.includes('Красные флаги') && flags.includes('Травмы и операции') && flags.includes('Колено'), flags);
  if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, `trainee-flags-${label}.png`), fullPage: true });
  check(`L card (${label}): no page errors`, errors.length === 0, errors.join('; '));
  await ctx.close();
}
// M. DBA-M04 bug fix (2026-12-17): the owner's scenario. Invitation -> registration ->
// questionnaire -> «Сохранить» must open the client's OWN empty card, never the prototype
// seed client «Алексей». The browser already holds a "dirty" prototype localStorage
// (package 6 of 8, a done «День 1 · Ноги и спина» with fact «1212») like the owner's had.
{
  const me = { id: 'cm1', email: 'olga@example.com', invited_at: '2026-12-17T10:00:00Z', email_confirmed_at: '2026-12-17T10:01:00Z', user_metadata: { account_role: 'client' } };
  const trainer = { id: 'tm1', full_name: 'Мария Тренер', avatar_url: null, bio: 'Силовая подготовка и осанка', phone: '+7 900 000-00-00',
    trainer_details: { info: 'Персональный тренер', social: '@maria.coach', work: 'Клуб Север', credentials: 'КМС по пауэрлифтингу' } };
  const state = {
    hashValid: true, user: me, profile: { id: 'cm1', account_role: 'client', full_name: '' }, profiles: { tm1: trainer },
    tables: { trainer_clients: [{ id: 'lm1', started_at: '2026-12-17T10:02:00Z', trainer: { id: 'tm1', full_name: 'Мария Тренер', avatar_url: null } }] },
    // The questionnaire weight is already a body_measurements point (as on the live project).
    rpc: { get_trainee_progress: { data: { client_id: 'cm1', weight: [{ measured_at: '2026-12-17T10:05:00Z', weight_kg: 64 }], upcoming: [], recent: [], weeks: [], streak_weeks: 0 }, error: null },
      start_direct_conversation: { data: 'conv-m1', error: null } },
    functions: {
      'list-pending': { data: { eligible: true, invitations: [{ id: 'im1', trainer_name: 'Мария Тренер', expires_at: '2026-12-24' }], expired: 0 }, error: null },
      'accept-pending': { data: { status: 'accepted', accepted: [{ trainer_name: 'Мария Тренер' }], expired: 0, failed: 0 }, error: null },
    },
  };
  // 1) the prototype has run in this browser before: dirty seed data in localStorage.
  const { page, ctx, errors } = await open(BASE + '#/home', { ...state, hashValid: false, user: null });
  await page.waitForFunction(() => typeof S === 'object');
  await page.evaluate(() => {
    /* global S, KEY */
    S.packages[0].left = 6;
    Object.assign(S.workouts[0], { status: 'done', date: '2026-12-12' });
    S.workouts[0].exercises[2].fact = '1212';
    localStorage.setItem(KEY, JSON.stringify(S));
  });
  // 2) the invitation e-mail link -> registration -> questionnaire -> «Сохранить».
  await page.goto(BASE + linkHash('invite'));
  await page.evaluate((s) => { Object.assign(window.__stub, s); }, state);
  await page.getByRole('heading', { name: 'Завершите регистрацию' }).waitFor({ timeout: 8000 });
  await page.fill('#auth-name', 'Ольга Новикова');
  await page.fill('#auth-password', 'abcd1234'); await page.fill('#auth-password2', 'abcd1234');
  await page.click('#auth-submit');
  await page.waitForFunction(() => location.hash === '#/intake?welcome=1', null, { timeout: 8000 });
  await page.fill('#intake-weight_kg', '64');
  await page.check('input[name="goal_code"][value="maintenance"]');
  await page.click('#intake-exit');
  await page.waitForFunction(() => location.hash === '#/client', null, { timeout: 8000 });
  await page.waitForFunction(() => document.querySelector('#app .client-head'), null, { timeout: 8000 });
  const app = await page.textContent('#app');
  // The avatar's initials are decorative (aria-hidden): read the text without them (правка 6).
  const visibleText = (sel) => page.$eval(sel, (el) => { const c = el.cloneNode(true); c.querySelectorAll('.dba-avatar').forEach((a) => a.remove()); return c.textContent.trim(); });
  const h1 = await visibleText('#app h1');
  check('M after the questionnaire: the header is the client\'s own name (no «Клиент ·»)', h1 === 'Ольга Новикова', h1);
  check('M own card: no seed client «Алексей» or their data', !['Алексей', 'Пакет 8', 'Ноги и спина', '1212', '2200', 'Неделя 1', 'Выполнено тренировок всего', 'осталось'].some((t) => app.includes(t)), app.slice(0, 300));
  check('M own card: empty until the trainer assigns', app.includes('Тренер пока ничего не назначил'));
  check('M own card: progress asked for the signed-in client only', (await calls(page)).filter(([k]) => k === 'rpc.get_trainee_progress').every(([, a]) => a.p_client_id === 'cm1'));
  const link = page.locator('#app .client-head-trainer a');
  check('M header: «Тренер: Мария Тренер» links to the trainer card', (await visibleText('#app .client-head-trainer')).replace(/\s+/g, ' ') === 'Тренер: Мария Тренер'
    && await link.getAttribute('href') === '#/trainers/tm1');
  if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, 'client-card-1280.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, 'client-card-390.png'), fullPage: true });
  check('M header at 390 px: «Написать тренеру» visible', await page.getByRole('button', { name: 'Написать тренеру' }).isVisible());
  await page.setViewportSize({ width: 1280, height: 800 });
  await link.click();
  await page.getByRole('heading', { name: 'Мария Тренер' }).waitFor({ timeout: 8000 });
  const card = await page.textContent('#app');
  if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, 'trainer-card-1280.png'), fullPage: true });
  check('M trainer card: the trainer\'s info', ['Силовая подготовка и осанка', 'Персональный тренер', '@maria.coach', 'Клуб Север', 'КМС по пауэрлифтингу', '+7 900 000-00-00'].every((t) => card.includes(t)), card.slice(0, 300));
  await page.getByRole('button', { name: 'Написать тренеру' }).click();
  await page.waitForFunction(() => location.hash === '#/chat/conv-m1', null, { timeout: 8000 });
  check('M «Написать тренеру» opens the dialog with the trainer', (await calls(page)).some(([k, a]) => k === 'rpc.start_direct_conversation' && a.p_other_user_id === 'tm1'));
  const seen = await h1s(page);
  check('M never showed «Клиент · Алексей»', !seen.some((t) => t.includes('Алексей')), seen.join(' → '));
  check('M no page errors', errors.length === 0, errors.join('; '));
  await ctx.close();
}
// N. DBA-M05 (owner decision 2026-12-17): «Найти в каталоге: <группа>» is ALWAYS under the
// favourites of the selected group in «Создать тренировку» — with favourites («Квадрицепс · 4»)
// and without («Пресс · 0») — and follows the dropdown.
for (const width of [1280, 390]) {
  const fav = (id, name) => ({ id, name, name_en: '', muscle_group: 'Квадрицепс', muscle_groups: ['quads'], use_count: 0 });
  const user = { id: 'tn1', email: 'tn1@example.com', user_metadata: {} };
  const { page, ctx, errors } = await open(BASE + '#/workouts/new', { hashValid: true, user, storedSession: true,
    profile: { id: 'tn1', account_role: 'trainer', full_name: 'Тренер N' },
    rpc: { list_favorite_exercises: { data: [fav('q1', 'Приседания'), fav('q2', 'Жим ногами'), fav('q3', 'Выпады'), fav('q4', 'Разгибания ног')], error: null } } });
  await page.setViewportSize({ width, height: 900 });
  await page.waitForSelector('[data-fav-picker][data-state="ready"]', { timeout: 10000 });
  const opt = async (v) => (await page.$$eval('#dba-favpick-muscle option', (o, val) => o.find((x) => x.value === val)?.textContent, v));
  // правка 4: the dropdown offers the 8 big groups only («Ноги · 4», «Кор · 0»).
  const values = await page.$$eval('#dba-favpick-muscle option', (o) => o.map((x) => x.value));
  check(`N ${width}px: dropdown — 8 big groups, no detailed muscles`, JSON.stringify(values.slice(1, 9)) === JSON.stringify(['legs', 'glutes', 'chest', 'back', 'arms', 'shoulders', 'core', 'cardio'])
    && !values.includes('quads') && !values.includes('abs'), values.join(','));
  check(`N ${width}px: dropdown counts «Ноги · 4», «Кор · 0»`, await opt('legs') === 'Ноги · 4' && await opt('core') === 'Кор · 0', `${await opt('legs')} / ${await opt('core')}`);
  check(`N ${width}px: no group selected — no link yet`, !(await page.locator('[data-fav-find]').count()));
  const below = async (sel) => {
    const link = await page.locator('[data-fav-find]').boundingBox();
    const ref = await page.locator(sel).last().boundingBox();
    return !!link && !!ref && link.y >= ref.y + ref.height - 1;
  };
  await page.selectOption('#dba-favpick-muscle', 'legs');
  const link = page.locator('[data-fav-picker] [data-fav-find]');
  check(`N ${width}px «Ноги · 4»: 4 cards and the link under them`, await page.locator('#dba-favpick-results .dba-favpick-item').count() === 4
    && await link.isVisible() && (await link.textContent()) === 'Найти в каталоге: Ноги'
    && await link.getAttribute('href') === '#/catalogue?muscle=legs' && await below('#dba-favpick-results'), await link.textContent());
  check(`N ${width}px: cards keep the detailed muscle tag «Квадрицепс»`, (await page.textContent('#dba-favpick-results')).includes('Квадрицепс'));
  if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, `find-link-legs-${width}.png`), fullPage: true });
  await page.selectOption('#dba-favpick-muscle', 'core');
  check(`N ${width}px «Кор · 0»: empty state and the link under it, text follows the dropdown`, await page.locator('[data-fav-state="group-empty"]').isVisible()
    && await link.isVisible() && (await link.textContent()) === 'Найти в каталоге: Кор'
    && await link.getAttribute('href') === '#/catalogue?muscle=core' && await below('[data-fav-state="group-empty"]') && await page.locator('[data-fav-find]').count() === 1);
  if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, `find-link-core-${width}.png`), fullPage: true });
  check(`N ${width}px: the link opens a new tab (the workout stays)`, await link.getAttribute('target') === '_blank');
  await page.selectOption('#dba-favpick-muscle', '');
  check(`N ${width}px back to «Выберите группу мышц»: the link goes away`, !(await page.locator('[data-fav-find]').count()));
  check(`N ${width}px: no page errors`, errors.length === 0, errors.join('; '));
  await ctx.close();
}
// Y. DBA-M05 правка 4 (2026-12-19): the catalogue filter offers only the big groups
// (Ноги, Ягодицы, Грудь, Спина, Руки, Плечи, Кор, Кардио); the cards keep the detailed
// muscles; an old link #/catalogue?muscle=quads selects «Ноги».
for (const width of [1280, 390]) {
  const ex = (id, name, groups, big) => ({ id, name, name_en: '', owner_id: null, muscle_group: groups.join(', '), muscle_groups: [], big_group: big, is_archived: false });
  const exercises = [ex('y1', 'Бег на дорожке', ['Квадрицепс'], 'cardio'), ex('y2', 'Приседания', ['Квадрицепс', 'Ягодицы'], 'legs'),
    ex('y3', 'Сгибания ног', ['Задняя поверхность бедра'], 'legs'), ex('y4', 'Жим лёжа', ['Грудь', 'Трицепс'], 'chest')];
  const user = { id: 'ty1', email: 'ty1@example.com', user_metadata: {} };
  const { page, ctx, errors } = await open(BASE + '#/catalogue?muscle=quads', { hashValid: true, user, storedSession: true,
    profile: { id: 'ty1', account_role: 'trainer', full_name: 'Тренер Y' }, tables: { exercises, muscle_groups: [{ code: 'neck' }] } });
  await page.setViewportSize({ width, height: 900 });
  await page.waitForSelector('#dba-exercise-muscle', { timeout: 10000 });
  await page.waitForFunction(() => document.getElementById('dba-exercise-cards')?.dataset.state === 'ready', null, { timeout: 10000 });
  const values = await page.$$eval('#dba-exercise-muscle option', (o) => o.map((x) => `${x.value}=${x.textContent}`));
  check(`Y ${width}px: catalogue filter — only the 8 big groups (+ «Без группы»)`, JSON.stringify(values) === JSON.stringify(['=Все группы мышц', 'legs=Ноги', 'glutes=Ягодицы',
    'chest=Грудь', 'back=Спина', 'arms=Руки', 'shoulders=Плечи', 'core=Кор', 'cardio=Кардио', '_none=Без группы']), values.join(', '));
  check(`Y ${width}px: an old link ?muscle=quads selects «Ноги» and filters big_group = legs`, await page.inputValue('#dba-exercise-muscle') === 'legs'
    && (await calls(page)).some(([k, v]) => k === 'exercises.big_group' && v === 'legs')
    && await page.locator('#dba-exercise-cards > *').count() === 2);
  const cardsText = await page.textContent('#dba-exercise-cards');
  check(`Y ${width}px: cards keep the detailed muscles`, ['Квадрицепс', 'Ягодицы', 'Задняя поверхность бедра'].every((t) => cardsText.includes(t)));
  await page.selectOption('#dba-exercise-muscle', 'cardio');
  await page.waitForFunction(() => document.getElementById('dba-exercise-cards')?.dataset.state === 'ready'
    && document.getElementById('dba-exercise-cards').textContent.includes('Бег на дорожке'), null, { timeout: 10000 });
  check(`Y ${width}px: «Кардио» — by type, not by muscle`, await page.locator('#dba-exercise-cards > *').count() === 1
    && (await page.textContent('#dba-exercise-shown')).includes('в группе «Кардио»'), await page.textContent('#dba-exercise-shown'));
  if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, `catalogue-big-groups-${width}.png`), fullPage: false });
  check(`Y ${width}px: no page errors`, errors.length === 0, errors.join('; '));
  await ctx.close();
}
// Y2. правка 4: the favourites panel of the catalogue (#/favorites) filters by the big group
// that list_favorite_exercises returns (big_group) — one group per exercise.
for (const width of [1280, 390]) {
  const fav = (id, name, groups, big) => ({ id, name, name_en: '', muscle_group: '', muscle_groups: groups, big_group: big, owner_id: null, use_count: 0 });
  const favs = [fav('f1', 'Австралийские подтягивания', ['back', 'biceps'], 'back'), fav('f2', 'JM-жим', ['triceps'], 'arms'),
    { ...fav('f3', 'Моё без группы', [], null), owner_id: 'ty2' }];
  const user = { id: 'ty2', email: 'ty2@example.com', user_metadata: {} };
  const { page, ctx, errors } = await open(BASE + '#/catalogue', { hashValid: true, user, storedSession: true,
    profile: { id: 'ty2', account_role: 'trainer', full_name: 'Тренер Y2' }, tables: { exercises: [], muscle_groups: [{ code: 'neck' }] },
    rpc: { list_favorite_exercises: { data: favs, error: null } } });
  await page.setViewportSize({ width, height: 900 });
  await page.waitForSelector('#dba-fav-toggle', { timeout: 10000 });
  await page.click('#dba-fav-toggle');
  await page.waitForSelector('#dba-fav-muscle', { timeout: 10000 });
  const names = () => page.locator('#dba-fav-list .dba-draft-name').allTextContents();
  const opts = await page.$$eval('#dba-fav-muscle option', (o) => o.map((x) => x.textContent));
  check(`Y2 ${width}px: favourites select — big groups with counts`, opts.includes('Спина · 1') && opts.includes('Руки · 1') && opts.includes('Без группы · 1'), opts.join(' | '));
  await page.selectOption('#dba-fav-muscle', 'back');
  await page.waitForFunction(() => document.querySelectorAll('#dba-fav-list .dba-draft-name').length === 1, null, { timeout: 5000 }).catch(() => {});
  check(`Y2 ${width}px: «Спина» narrows the favourites to the back exercise`, JSON.stringify(await names()) === JSON.stringify(['Австралийские подтягивания']), (await names()).join(' | '));
  await page.selectOption('#dba-fav-muscle', '_none');
  await page.waitForFunction(() => document.querySelectorAll('#dba-fav-list .dba-draft-name').length === 1, null, { timeout: 5000 }).catch(() => {});
  check(`Y2 ${width}px: «Без группы» — only the own exercise without a group`, JSON.stringify(await names()) === JSON.stringify(['Моё без группы']), (await names()).join(' | '));
  check(`Y2 ${width}px: no page errors`, errors.length === 0, errors.join('; '));
  await ctx.close();
}
// O. DBA-M06 task 3 (owner-approved 2026-12-17): the trainer opens the card -> the
// questionnaire is collapsed -> the upcoming workout opens by a press -> «Редактировать» ->
// adds an exercise from the catalogue -> «Сохранить» -> the SAME session is updated; the
// client opens it from their own card and sees the added exercise.
{
  const exercise = (id, name) => ({ id, name, name_en: '', owner_id: null, muscle_group: 'Бицепс', muscle_groups: ['biceps'], is_archived: false });
  const sets = (n, reps, w) => Array.from({ length: n }, (_, k) => ({ set_number: k + 1, target_reps: reps, target_weight_kg: w, reps: null, weight_kg: null, is_completed: false }));
  const session = { id: 'so1', title: 'TEST ARms day', scheduled_on: SOON, status: 'planned', client_id: 'co1', trainer_id: 'to1',
    session_exercises: [
      { id: 'se1', exercise_id: 'ea', name: 'Сгибание рук со штангой', position: 1, notes: null, session_sets: sets(3, 10, '30.00') },
      { id: 'se2', exercise_id: 'eb', name: 'Французский жим', position: 2, notes: 'отдых 90 сек', session_sets: sets(3, 12, '20.00') },
    ] };
  const sessions = { so1: session };
  const tables = {
    trainer_clients: [{ id: 'lo1', status: 'active', started_at: '2026-12-14T10:00:00Z', client: { id: 'co1', full_name: 'Ирина' } }],
    exercises: [exercise('ea', 'Сгибание рук со штангой'), exercise('eb', 'Французский жим'), exercise('ec', 'Молотки с гантелями')],
  };
  const progress = { data: { client_id: 'co1', upcoming: [{ id: 'so1', title: 'TEST ARms day', scheduled_on: SOON, status: 'planned' }], recent: [], weight: [], weeks: [], streak_weeks: 0 }, error: null };
  const intake = { client_id: 'co1', birth_date: '1995-04-20', height_cm: 168, weight_kg: 78, goal_code: 'muscle_gain', experience_level: 'lt_1y',
    injuries: 'Колено', dietary_notes: null, workouts_per_week: 3, updated_at: '2026-12-15T10:00:00Z' };
  for (const width of [1280, 390]) {
    const user = { id: 'to1', email: 'to1@example.com', user_metadata: {} };
    const { page, ctx, errors } = await open(BASE + '#/trainees/co1', { hashValid: true, user, storedSession: true, intake, sessions: structuredClone(sessions), tables,
      profile: { id: 'to1', account_role: 'trainer', full_name: 'Тренер O' }, rpc: { get_trainee_progress: progress } });
    await page.setViewportSize({ width, height: 900 });
    await page.getByRole('heading', { name: 'Карточка клиента · Ирина' }).waitFor({ timeout: 8000 });
    await page.waitForSelector('[data-session-row="so1"]', { timeout: 8000 });
    const fold = page.locator('[data-intake-fold]');
    check(`O ${width}px: questionnaire collapsed — only the «Анкета» row`, await fold.getAttribute('aria-expanded') === 'false'
      && await page.locator('#trainee-intake-body').isHidden() && !(await page.textContent('#app')).includes('До года'));
    check(`O ${width}px: red flags on top without opening the questionnaire`, (await page.textContent('.red-flags')).includes('Колено'));
    const box = await fold.boundingBox();
    check(`O ${width}px: the «Анкета» row is a full-width button ≥ 44 px`, !!box && box.height >= 44);
    if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, `session-card-${width}.png`), fullPage: true });
    await fold.click();
    check(`O ${width}px: a press opens the questionnaire`, await fold.getAttribute('aria-expanded') === 'true' && (await page.textContent('#trainee-intake-body')).includes('Колено'));
    await page.locator('[data-intake-fold]').click();
    check(`O ${width}px: a second press collapses it`, await page.getAttribute('[data-intake-fold]', 'aria-expanded') === 'false' && await page.locator('#trainee-intake-body').isHidden());
    // The workout is a button-row; it opens the workout itself.
    const row = page.locator('[data-session-row="so1"]');
    check(`O ${width}px: the workout is a row-link «TEST ARms day · … · запланирована»`, (await row.textContent()).includes('TEST ARms day') && (await row.textContent()).includes('запланирована'));
    await row.click();
    await page.waitForFunction(() => location.hash === '#/trainees/co1/sessions/so1', null, { timeout: 8000 });
    await page.waitForSelector('.session-detail', { timeout: 8000 });
    const view = await page.textContent('.session-detail');
    check(`O ${width}px: opened workout shows exercises, sets × reps · weight`, view.includes('Сгибание рук со штангой') && view.includes('3 × 10 · 30 кг')
      && view.includes('Французский жим') && view.includes('3 × 12 · 20 кг') && view.includes('отдых 90 сек'), view.slice(0, 200));
    if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, `session-view-${width}.png`), fullPage: true });
    await page.getByRole('button', { name: 'Редактировать тренировку' }).click();
    await page.waitForSelector('.exBlock', { timeout: 8000 });
    check(`O ${width}px: the full editor opens on the same screen with the workout`, await page.locator('.exBlock').count() === 2
      && page.url().endsWith('#/trainees/co1/sessions/so1') && await page.inputValue('[data-ex-index="0"]') === 'Сгибание рук со штангой');
    await page.getByRole('button', { name: '＋ Добавить упражнение' }).click();
    const input = page.locator('[data-ex-index="2"]');
    await input.fill('Молот');
    await page.locator('.dba-ac-opt', { hasText: 'Молотки с гантелями' }).first().click();
    await page.waitForFunction(() => document.querySelector('[data-ex-index="2"]')?.value === 'Молотки с гантелями', null, { timeout: 8000 });
    await page.locator('.exBlock').nth(2).locator('[data-ex-field="sets"]').fill('4');
    await page.locator('.exBlock').nth(2).getByLabel('Повторения').fill('12');
    await page.locator('.exBlock').nth(2).getByLabel('Вес').fill('14 кг');
    // DBA-M05 правка 3(в): a per-exercise recommendation for the client.
    await page.locator('.exBlock').nth(2).getByLabel('Рекомендация клиенту').fill('Локти прижаты, без рывков');
    await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('.session-detail')?.textContent.includes('Молотки с гантелями'), null, { timeout: 8000 });
    const c = (await calls(page)).filter(([k]) => k === 'rpc.update_assigned_session');
    check(`O ${width}px: saved into the SAME session (update_assigned_session so1, 3 exercises)`, c.length === 1 && c[0][1].p_session_id === 'so1'
      && c[0][1].p_exercises.length === 3 && c[0][1].p_exercises[2].exercise_id === 'ec' && c[0][1].p_exercises[2].sets === 4 && c[0][1].p_exercises[2].weight_kg === 14,
      JSON.stringify(c.map(([, a]) => a)));
    check(`O ${width}px: recommendation sent only for the exercise that has one`, c[0][1].p_exercises[2].recommendation === 'Локти прижаты, без рывков'
      && !('recommendation' in c[0][1].p_exercises[0]));
    check(`O ${width}px: the opened workout shows «Рекомендация тренера»`, (await page.textContent('.session-detail')).includes('Рекомендация тренера: Локти прижаты, без рывков'));
    check(`O ${width}px: no copy — nothing assigned anew`, !(await calls(page)).some(([k]) => k === 'rpc.create_session_from_template' || k === 'workout_sessions.insert'));
    const after = await page.textContent('.session-detail');
    check(`O ${width}px: the opened workout shows the added exercise`, after.includes('Молотки с гантелями') && after.includes('4 × 12 · 14 кг') && (await page.textContent('#toast')).includes('клиент видит'));
    if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, `session-saved-${width}.png`), fullPage: true });
    // The client: own card -> the same workout, updated.
    const stored = await page.evaluate(() => window.__stub.sessions.so1);
    const client = { id: 'co1', email: 'co1@example.com', user_metadata: { account_role: 'client' } };
    const other = await open(BASE + '#/client', { hashValid: true, user: client, storedSession: true, sessions: { so1: stored },
      profile: { id: 'co1', account_role: 'client', full_name: 'Ирина' }, intake,
      tables: { trainer_clients: [{ id: 'lo1', started_at: '2026-12-14T10:00:00Z', trainer: { id: 'to1', full_name: 'Тренер O', avatar_url: null } }] },
      rpc: { get_trainee_progress: { data: { ...progress.data, upcoming: [{ ...progress.data.upcoming[0], title: stored.title }] }, error: null } } });
    await other.page.setViewportSize({ width, height: 900 });
    await other.page.waitForSelector('[data-session-row="so1"]', { timeout: 8000 });
    await other.page.click('[data-session-row="so1"]');
    await other.page.waitForSelector('.session-detail', { timeout: 8000 });
    const mine = await other.page.textContent('.session-detail');
    check(`O ${width}px client: own card opens the same workout with the added exercise, read-only`, other.page.url().endsWith('#/client/sessions/so1')
      && mine.includes('Молотки с гантелями') && mine.includes('4 × 12 · 14 кг') && !(await other.page.locator('[data-session-edit]').count()));
    if (process.env.SHOT_DIR) await other.page.screenshot({ path: path.join(process.env.SHOT_DIR, `session-client-${width}.png`), fullPage: true });
    check(`O ${width}px: no page errors`, errors.length === 0 && other.errors.length === 0, [...errors, ...other.errors].join('; '));
    await other.ctx.close();
    await ctx.close();
  }
}
// R. DBA-M06/M08/M12 (правка 3, владелец 2026-12-18): the client opens a trainer's workout
// («TEST ARms day», 3 exercises «3 × —») -> every exercise is a button -> the exercise screen
// shows the plan, the trainer's recommendation and «В прошлый раз» -> the client types the fact
// and ticks a set (saved at once, the workout starts, the rest timer starts with the preset)
// -> «Завершить тренировку» -> questionnaire -> complete_my_session -> «выполнена» + the answers.
{
  const sets = (n, reps, w) => Array.from({ length: n }, (_, k) => ({ id: `${reps ?? 'x'}-${w ?? 'x'}-${k + 1}`, set_number: k + 1, target_reps: reps, target_weight_kg: w, reps: null, weight_kg: null, is_completed: false }));
  const session = { id: 'sr1', title: 'TEST ARms day', scheduled_on: SOON, status: 'planned', client_id: 'cr1', trainer_id: 'tr1',
    session_exercises: [
      { id: 'sre1', exercise_id: 'ea', name: 'Сгибание рук со штангой', position: 1, notes: null, recommendation: 'Локти прижаты, без рывков', session_sets: sets(3, null, null).map((st) => ({ ...st, id: 'a' + st.set_number })) },
      { id: 'sre2', exercise_id: 'eb', name: 'Французский жим', position: 2, notes: null, session_sets: sets(3, null, null).map((st) => ({ ...st, id: 'b' + st.set_number })) },
      { id: 'sre3', exercise_id: 'ec', name: 'Молотки с гантелями', position: 3, notes: null, session_sets: sets(3, null, null).map((st) => ({ ...st, id: 'c' + st.set_number })) },
    ] };
  const progress = { data: { client_id: 'cr1', upcoming: [{ id: 'sr1', title: 'TEST ARms day', scheduled_on: SOON, status: 'planned' }], recent: [], weight: [], weeks: [], streak_weeks: 0 }, error: null };
  const last = { data: { on: '2026-12-13', done_at: '2026-12-13T10:00:00Z', sets: [{ set_number: 1, reps: 10, weight_kg: 25 }, { set_number: 2, reps: 8, weight_kg: 27.5 }] }, error: null };
  for (const width of [1280, 390]) {
    const client = { id: 'cr1', email: 'cr1@example.com', user_metadata: { account_role: 'client' } };
    const { page, ctx, errors } = await open(BASE + '#/client/sessions/sr1', { hashValid: true, user: client, storedSession: true, sessions: { sr1: structuredClone(session) },
      profile: { id: 'cr1', account_role: 'client', full_name: 'Ирина' },
      tables: { trainer_clients: [{ id: 'lr1', started_at: '2026-12-14T10:00:00Z', trainer: { id: 'tr1', full_name: 'Тренер R', avatar_url: null } }] },
      rpc: { get_trainee_progress: progress, get_last_exercise_fact: last } });
    await page.setViewportSize({ width, height: 900 });
    await page.waitForSelector('.session-run [data-session-ex-open]', { timeout: 8000 });
    const links = page.locator('[data-session-ex-open]');
    check(`R ${width}px: all 3 exercises are links «3 × —»`, await links.count() === 3 && (await links.nth(0).getAttribute('href')) === '#/client/sessions/sr1/exercises/sre1'
      && (await page.textContent('.session-run')).includes('3 × —'));
    const box = await links.nth(1).boundingBox();
    check(`R ${width}px: an exercise row is a ≥ 44 px target`, !!box && box.height >= 44);
    check(`R ${width}px: no «Завершить» before a set is ticked, a hint instead`, !(await page.locator('[data-session-finish]').count())
      && (await page.textContent('.session-run')).includes('Нажмите на упражнение'));
    if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, `run-session-${width}.png`), fullPage: true });
    await links.nth(0).click();
    await page.waitForSelector('[data-session-exercise="sre1"]', { timeout: 8000 });
    await page.waitForFunction(() => document.querySelector('[data-ex-last]')?.textContent.includes('27,5'), null, { timeout: 8000 });
    const ex = await page.textContent('[data-session-exercise="sre1"]');
    check(`R ${width}px: exercise screen — name, plan, recommendation`, ex.includes('Сгибание рук со штангой') && ex.includes('План тренера')
      && ex.includes('Рекомендация тренера: Локти прижаты, без рывков') && ex.includes('Упражнение 1 из 3'), ex.slice(0, 200));
    check(`R ${width}px: «В прошлый раз» shows the last fact`, ex.includes('В прошлый раз') && ex.includes('10 × 25 кг') && ex.includes('8 × 27,5 кг'));
    check(`R ${width}px: «В прошлый раз» asked for this session exercise`, (await calls(page)).some(([k, a]) => k === 'rpc.get_last_exercise_fact' && a.p_session_exercise_id === 'sre1'));
    check(`R ${width}px: a reps and a weight field per set (3 sets)`, await page.locator('[data-set-reps]').count() === 3 && await page.locator('[data-set-weight]').count() === 3);
    // раунд 4 (пункт 1): «Было …» under every set — set N of the last time; nothing under set 3.
    await page.waitForFunction(() => document.querySelector('[data-set-was="1"]')?.textContent.includes('Было'), null, { timeout: 8000 });
    check(`R ${width}px: «Было 10 × 25 кг» under set 1, «Было 8 × 27,5 кг» under set 2, nothing under set 3`,
      (await page.textContent('[data-set-was="1"]')) === 'Было 10 × 25 кг' && (await page.textContent('[data-set-was="2"]')) === 'Было 8 × 27,5 кг'
      && (await page.textContent('[data-set-was="3"]')) === '' && !(await page.locator('[data-set-was="3"]').isVisible()));
    // раунд 4 (пункт 8): an RPE choice per set (— and 1…10), ≥ 44 px.
    const rpeBox = await page.locator('[data-set-rpe="a1"]').boundingBox();
    check(`R ${width}px: an RPE choice per set (3), ≥ 44 px, «—» by default`, await page.locator('[data-set-rpe]').count() === 3 && !!rpeBox && rpeBox.height >= 44
      && await page.inputValue('[data-set-rpe="a1"]') === '');
    await page.selectOption('[data-set-rpe="a1"]', '8.5');
    check(`R ${width}px: rest presets 1:00 / 1:30 / 2:00, 1:30 by default`, await page.locator('[data-rest-preset]').count() === 3
      && await page.getAttribute('[data-rest-preset="90"]', 'aria-pressed') === 'true');
    await page.click('[data-rest-preset="60"]');
    check(`R ${width}px: preset 60 is chosen and remembered`, await page.getAttribute('[data-rest-preset="60"]', 'aria-pressed') === 'true'
      && await page.evaluate(() => localStorage.getItem('dba.restPreset')) === '60');
    await page.fill('[data-set-reps="a1"]', '12');
    await page.fill('[data-set-weight="a1"]', '22,5');
    await page.fill('[data-set-reps="a2"]', '9'); // typed, not ticked yet — must survive the re-render
    await page.click('[data-set-done="a1"]');
    await page.waitForSelector('[data-set-row="1"][data-done="true"]', { timeout: 8000 });
    const c1 = await calls(page);
    check(`R ${width}px: «✓ Подход» saves the fact at once (12 × 22,5) with RPE 8,5`, c1.some(([k, a]) => k === 'session_sets.update' && a.reps === 12 && a.weight_kg === 22.5 && a.is_completed === true && a.rpe === 8.5));
    check(`R ${width}px: the done set shows «факт 12 × 22,5 кг · RPE 8,5» and keeps «Было»`, (await page.textContent('[data-set-row="1"] [data-set-compare]')) === 'факт 12 × 22,5 кг · RPE 8,5'
      && (await page.textContent('[data-set-was="1"]')) === 'Было 10 × 25 кг' && await page.inputValue('[data-set-rpe="a1"]') === '8.5');
    check(`R ${width}px: the first ticked set starts the workout`, c1.some(([k, a]) => k === 'workout_sessions.update' && a.status === 'in_progress'));
    check(`R ${width}px: the rest timer started with the 60 s preset`, await page.getAttribute('[data-rest-timer]', 'data-running') === 'true'
      && /^0:(5\d|60)|^1:00/.test(await page.textContent('#rest-timer-value')), await page.textContent('#rest-timer-value'));
    check(`R ${width}px: the typed value of set 2 survived`, await page.inputValue('[data-set-reps="a2"]') === '9');
    await page.click('[data-rest-stop]');
    check(`R ${width}px: «Стоп» stops the timer`, await page.getAttribute('[data-rest-timer]', 'data-running') === 'false');
    await page.click('[data-set-done="a2"]'); // reps 9 typed, empty weight -> plan (none) -> null
    await page.waitForSelector('[data-set-row="2"][data-done="true"]', { timeout: 8000 });
    if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, `run-exercise-${width}.png`), fullPage: true });
    await page.click('[data-ex-next]');
    await page.waitForSelector('[data-session-exercise="sre2"]', { timeout: 8000 });
    check(`R ${width}px: «Следующее упражнение →» opens exercise 2, timer still there`, (await page.textContent('.ex-kicker')).includes('Упражнение 2 из 3'));
    await page.locator('.session-back').click();
    await page.waitForSelector('.session-run', { timeout: 8000 });
    const runText = await page.textContent('.session-run');
    check(`R ${width}px: back on the workout — «2 из 3» and the status «идёт сейчас», no reload`, runText.includes('2 из 3') && runText.includes('идёт сейчас')
      && runText.includes('Сделано подходов: 2 из 9'));
    await page.click('[data-session-finish]');
    await page.waitForSelector('#session-finish-form', { timeout: 8000 });
    await page.click('[data-finish-submit]');
    check(`R ${width}px: the questionnaire asks for energy first`, (await page.textContent('#session-finish-form')).includes('Оцените энергию'));
    await page.locator('[data-finish-scale="energy"] .finish-option', { hasText: '4' }).click();
    await page.locator('[data-finish-scale="fatigue"] .finish-option', { hasText: '3' }).click();
    await page.locator('[data-finish-scale="next"] .finish-option', { hasText: 'Тяжелее' }).click();
    check(`R ${width}px: the workout RPE 1–10 is offered, optional`, await page.locator('[data-finish-scale="effort"] input').count() === 10
      && (await page.textContent('[data-finish-scale="effort"]')).includes('по желанию'));
    await page.locator('[data-finish-scale="effort"] .finish-option', { hasText: /^8$/ }).click();
    await page.fill('#finish-notes', 'Последний подход тяжело');
    if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, `run-finish-${width}.png`), fullPage: true });
    await page.click('[data-finish-submit]');
    await page.waitForSelector('.session-run[data-status="completed"]', { timeout: 8000 });
    const fin = (await calls(page)).filter(([k]) => k === 'rpc.complete_my_session');
    check(`R ${width}px: complete_my_session with the questionnaire`, fin.length === 1 && fin[0][1].p_session_id === 'sr1' && fin[0][1].p_energy === 4
      && fin[0][1].p_fatigue === 3 && fin[0][1].p_next_load === 'harder' && fin[0][1].p_notes === 'Последний подход тяжело' && fin[0][1].p_effort === 8, JSON.stringify(fin));
    const done = await page.textContent('.session-run');
    check(`R ${width}px: «выполнена» with the client's answers, toast about the trainer`, done.includes('выполнена') && done.includes('Ваш отзыв') && done.includes('4 из 5')
      && done.includes('Тяжелее') && done.includes('Тяжесть (RPE)') && done.includes('8 из 10') && (await page.textContent('#toast')).includes('тренер получил уведомление'));
    if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, `run-done-${width}.png`), fullPage: true });
    check(`R ${width}px: no page errors`, errors.length === 0, errors.join('; '));
    await ctx.close();
  }
}
// Z. Раунд 2, правка 5 (DBA-M06, владелец 2026-12-19): дата тренировки в «Мои тренировки» —
// слева от названия, крупнее и жирнее, «сегодня / завтра / вчера», статус под датой;
// просроченная запланированная — «просрочена»; предстоящие от ближайшей, выполненные от свежей.
// На обеих вкладках, 1280 и 390 px.
{
  const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); const p = (x) => String(x).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
  const at = (n, h) => { const d = new Date(); d.setDate(d.getDate() + n); d.setHours(h, 0, 0, 0); return d.toISOString(); };
  const up = [
    { id: 'zl', title: 'Через неделю', scheduled_on: day(7), status: 'planned', source: 'trainer' },
    { id: 'zt', title: 'Завтра ноги', scheduled_on: day(1), status: 'planned', source: 'trainer' },
    { id: 'zo', title: 'Пропущенный день', scheduled_on: day(-3), status: 'planned', source: 'trainer' },
    { id: 'zn', title: 'Сегодня спина', scheduled_on: day(0), status: 'in_progress', source: 'trainer' },
    { id: 'zm', title: 'Моя на завтра', scheduled_on: day(1), status: 'planned', source: 'client' },
  ];
  const recent = [
    { id: 'zs', title: 'Давно пропущена', scheduled_on: day(-9), status: 'skipped', completed_at: null, source: 'trainer' },
    { id: 'zy', title: 'Вчерашняя грудь', scheduled_on: day(-2), status: 'completed', completed_at: at(-1, 18), source: 'trainer' },
    { id: 'zc', title: 'Моя вчера', scheduled_on: day(-1), status: 'completed', completed_at: at(-1, 9), source: 'client' },
  ];
  const progress = { data: { client_id: 'cz1', upcoming: up, recent, weight: [], weeks: [], streak_weeks: 0 }, error: null };
  const tables = { trainer_clients: [{ id: 'lz1', started_at: '2026-12-01T10:00:00Z', trainer: { id: 'tz1', full_name: 'Тренер Z', avatar_url: null } }] };
  for (const width of [1280, 390]) {
    const client = { id: 'cz1', email: 'cz1@example.com', user_metadata: { account_role: 'client' } };
    const { page, ctx, errors } = await open(BASE + '#/client', { hashValid: true, user: client, storedSession: true, sessions: {},
      profile: { id: 'cz1', account_role: 'client', full_name: 'Зоя' }, tables, rpc: { get_trainee_progress: progress } });
    await page.setViewportSize({ width, height: 900 });
    const Z = `Z ${width}px:`;
    await page.waitForSelector('#client-tabpanel [data-session-row]', { timeout: 8000 });
    const rows = () => page.$$eval('#client-tabpanel', (panels) => {
      const out = [];
      let section = '';
      for (const el of panels[0].querySelectorAll('h3, [data-session-row]')) {
        if (el.tagName === 'H3') { section = el.textContent; continue; }
        out.push({ section, id: el.dataset.sessionRow, date: el.querySelector('.session-date')?.textContent || '',
          rel: el.querySelector('.session-rel')?.textContent || '', status: el.querySelector('.session-status')?.textContent || '',
          overdue: el.classList.contains('is-overdue') });
      }
      return out;
    });
    let r = await rows();
    check(`${Z} trainer tab — «Предстоящие» nearest first (overdue on top), «Выполненные» newest first`,
      r.map((x) => `${x.section[0]}:${x.id}`).join(',') === 'П:zo,П:zn,П:zt,П:zl,В:zy,В:zs', JSON.stringify(r.map((x) => x.id)));
    const by = Object.fromEntries(r.map((x) => [x.id, x]));
    check(`${Z} relative days: сегодня / завтра / вчера, none for others`, by.zn.rel === 'сегодня' && by.zt.rel === 'завтра' && by.zy.rel === 'вчера'
      && by.zl.rel === '' && by.zo.rel === '' && by.zs.rel === '', JSON.stringify(r.map((x) => x.rel)));
    check(`${Z} the status stands next to the date; the overdue planned one is «просрочена» (only it)`, by.zo.status === 'просрочена' && by.zo.overdue
      && by.zn.status === 'идёт сейчас' && by.zt.status === 'запланирована' && by.zy.status === 'выполнена' && by.zs.status === 'пропущена'
      && r.filter((x) => x.overdue).length === 1, JSON.stringify(r.map((x) => x.status)));
    check(`${Z} a finished workout shows the day it was done (yesterday), not its planned day`, by.zy.date !== '' && by.zy.rel === 'вчера');
    // Layout: the date is on the left of the title, on the same line, larger and bolder than the title.
    const geo = await page.$eval('[data-session-row="zt"]', (row) => {
      const d = row.querySelector('.session-date'), t = row.querySelector('.session-row-title');
      const a = d.getBoundingClientRect(), b = t.getBoundingClientRect(), cs = getComputedStyle(d), ct = getComputedStyle(t);
      return { left: a.right <= b.left + 1, sameLine: a.top < b.bottom && b.top < a.bottom, size: parseFloat(cs.fontSize), weight: Number(cs.fontWeight),
        tSize: parseFloat(ct.fontSize), tWeight: Number(ct.fontWeight), color: cs.color };
    });
    check(`${Z} the date is left of the title on the same line, larger and bolder (not pale)`, geo.left && geo.sameLine && geo.size > geo.tSize
      && geo.weight >= 700 && geo.weight > geo.tWeight - 1 && geo.color !== 'rgb(119, 119, 119)', JSON.stringify(geo));
    const overdueBorder = await page.$eval('[data-session-row="zo"]', (row) => getComputedStyle(row).borderLeftColor);
    check(`${Z} the overdue row is highlighted (red edge)`, /^rgb\(2\d\d, \d{1,2}, \d{1,2}\)$/.test(overdueBorder), overdueBorder);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    check(`${Z} no horizontal overflow`, !overflow);
    if (process.env.SHOT_DIR) await page.locator('.client-workouts').screenshot({ path: path.join(process.env.SHOT_DIR, `dates-trainer-tab-${width}.png`) });
    await page.click('[role="tab"][href="#/client?tab=own"]');
    await page.waitForFunction(() => document.querySelector('#client-tabpanel')?.dataset.tabPanel === 'own', null, { timeout: 8000 });
    r = await rows();
    check(`${Z} own tab — the same layout: «завтра» upcoming, «вчера» finished`, r.map((x) => `${x.section[0]}:${x.id}:${x.rel}:${x.status}`).join(',')
      === 'П:zm:завтра:запланирована,В:zc:вчера:выполнена', JSON.stringify(r));
    if (process.env.SHOT_DIR) await page.locator('.client-workouts').screenshot({ path: path.join(process.env.SHOT_DIR, `dates-own-tab-${width}.png`) });
    check(`${Z} no page errors`, errors.length === 0, errors.join('; '));
    await ctx.close();
  }
}
// S. DBA-M06 правка 2 (владелец 2026-12-18): «Мои тренировки» клиента — две вкладки
// («Тренировки тренера» / «Мои тренировки»), своя тренировка из каталога (без «Избранных»),
// выполнение, «Повторить»; пометка «сам / от тренера»; тренер видит её «создал сам» без «Редактировать».
{
  const exercise = (id, name) => ({ id, name, name_en: '', owner_id: null, muscle_group: 'Грудь', muscle_groups: ['chest'], is_archived: false });
  const trainerSession = { id: 'st1', title: 'Ноги от тренера', scheduled_on: '2026-12-21', status: 'planned', source: 'trainer' };
  const ownDone = { id: 'sd1', title: 'Моя спина', scheduled_on: '2026-12-15', status: 'completed', source: 'client' };
  const progress = { data: { client_id: 'cs1', upcoming: [trainerSession], recent: [ownDone], weight: [],
    weeks: [{ week_start: '2026-12-14', is_current: true, completed: 2, completed_self: 1, tonnage: 1200 }], streak_weeks: 1 }, error: null };
  const tables = { exercises: [exercise('ea', 'Жим лёжа'), exercise('eb', 'Разводка гантелей')],
    trainer_clients: [{ id: 'ls1', started_at: '2026-12-14T10:00:00Z', trainer: { id: 'ts1', full_name: 'Тренер S', avatar_url: null } }] };
  for (const width of [1280, 390]) {
    const client = { id: 'cs1', email: 'cs1@example.com', user_metadata: { account_role: 'client' } };
    const { page, ctx, errors } = await open(BASE + '#/client', { hashValid: true, user: client, storedSession: true, sessions: {},
      profile: { id: 'cs1', account_role: 'client', full_name: 'Ольга' }, tables, rpc: { get_trainee_progress: progress, get_last_exercise_fact: { data: null, error: null } } });
    await page.setViewportSize({ width, height: 900 });
    const S_ = `S ${width}px:`;
    await page.waitForSelector('[role="tablist"] [role="tab"]', { timeout: 8000 });
    const tabs = await page.locator('[role="tab"]').allTextContents();
    check(`${S_} two tabs «Тренировки тренера» / «Мои тренировки»`, tabs.length === 2 && tabs.some((t) => t.includes('Тренировки тренера')) && tabs.some((t) => t.includes('Мои тренировки')), tabs.join(' | '));
    check(`${S_} with a trainer the trainer tab is open first`, await page.getAttribute('[role="tab"][aria-selected="true"]', 'href') === '#/client?tab=trainer');
    let panel = await page.textContent('#client-tabpanel');
    check(`${S_} trainer tab: the trainer's workout tagged «от тренера», no own one`, panel.includes('Ноги от тренера') && !panel.includes('Моя спина')
      && await page.locator('#client-tabpanel [data-session-row="st1"] .src-tag[data-source="trainer"]').count() === 1, panel.slice(0, 200));
    check(`${S_} one «Прогресс» counts both: «от тренера 1 · сам 1»`, (await page.textContent('#app')).includes('Прогресс')
      && (await page.textContent('[data-week-source]')).includes('от тренера 1 · сам 1'));
    if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, `own-tabs-trainer-${width}.png`), fullPage: true });
    await page.click('[role="tab"][href="#/client?tab=own"]');
    await page.waitForFunction(() => location.hash === '#/client?tab=own' && document.querySelector('#client-tabpanel')?.dataset.tabPanel === 'own', null, { timeout: 8000 });
    panel = await page.textContent('#client-tabpanel');
    check(`${S_} own tab: own workout tagged «сам» + «＋ Создать тренировку»`, panel.includes('Моя спина') && !panel.includes('Ноги от тренера')
      && await page.locator('#client-tabpanel [data-session-row="sd1"] .src-tag[data-source="client"]').count() === 1 && await page.locator('[data-own-create]').count() === 1);
    if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, `own-tabs-own-${width}.png`), fullPage: true });
    // Create: the same constructor, without the trainer's favourites and recommendation.
    await page.click('[data-own-create]');
    await page.waitForFunction(() => location.hash === '#/client/workouts/new', null, { timeout: 8000 });
    await page.waitForSelector('.exBlock', { timeout: 8000 });
    check(`${S_} constructor without «Избранные» and «Рекомендация клиенту», with a date`, await page.locator('[data-fav-picker]').count() === 0
      && await page.getByLabel('Рекомендация клиенту').count() === 0 && /^\d{4}-\d{2}-\d{2}$/.test(await page.inputValue('#sessionDate')));
    await page.getByRole('button', { name: 'Создать тренировку' }).last().click();
    check(`${S_} no title -> refused, nothing sent`, (await page.textContent('#toast')).includes('Введите название') && !(await calls(page)).some(([k]) => k === 'rpc.create_my_session'));
    await page.fill('input[placeholder="Например, Тренировка ног"]', 'Грудь сама');
    await page.fill('#sessionDate', '2026-12-22');
    await page.locator('[data-ex-index="0"]').fill('Жим');
    await page.locator('.dba-ac-opt', { hasText: 'Жим лёжа' }).first().click();
    await page.waitForFunction(() => document.querySelector('[data-ex-index="0"]')?.value === 'Жим лёжа', null, { timeout: 8000 });
    await page.locator('.exBlock').nth(0).locator('[data-ex-field="sets"]').fill('3');
    await page.locator('.exBlock').nth(0).getByLabel('Повторения').fill('10');
    await page.locator('.exBlock').nth(0).getByLabel('Вес').fill('40 кг');
    if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, `own-new-${width}.png`), fullPage: true });
    await page.getByRole('button', { name: 'Создать тренировку' }).last().click();
    await page.waitForFunction(() => location.hash === '#/client/sessions/own-new-1', null, { timeout: 8000 });
    await page.waitForSelector('.session-run', { timeout: 8000 });
    let c = (await calls(page)).filter(([k]) => k === 'rpc.create_my_session');
    check(`${S_} create_my_session(title, date, catalogue exercise 3 × 10 · 40)`, c.length === 1 && c[0][1].p_title === 'Грудь сама' && c[0][1].p_scheduled_on === '2026-12-22'
      && c[0][1].p_exercises.length === 1 && c[0][1].p_exercises[0].exercise_id === 'ea' && c[0][1].p_exercises[0].sets === 3 && c[0][1].p_exercises[0].reps === 10
      && c[0][1].p_exercises[0].weight_kg === 40 && !('name' in c[0][1].p_exercises[0]) && !('recommendation' in c[0][1].p_exercises[0]), JSON.stringify(c.map(([, a]) => a)));
    check(`${S_} nothing written through the trainer's tables`, !(await calls(page)).some(([k]) => k === 'workout_sessions.insert' || k === 'rpc.update_assigned_session'));
    const run = await page.textContent('.session-run');
    check(`${S_} the new workout opens: «сам», «Редактировать», «Повторить», back to «Мои тренировки»`, run.includes('Грудь сама')
      && await page.locator('.session-run h1 .src-tag[data-source="client"]').count() === 1 && await page.locator('[data-own-edit]').count() === 1
      && await page.locator('[data-own-repeat]').count() === 1 && await page.getAttribute('.session-back', 'href') === '#/client?tab=own');
    if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, `own-run-${width}.png`), fullPage: true });
    // Run: the same flow as a trainer's workout — a ticked set is saved and starts the workout.
    await page.click('[data-session-ex-open]');
    await page.waitForSelector('[data-session-exercise]', { timeout: 8000 });
    const setId = await page.getAttribute('[data-set-done]', 'data-set-done');
    await page.click(`[data-set-done="${setId}"]`);
    await page.waitForSelector('[data-set-row="1"][data-done="true"]', { timeout: 8000 });
    c = await calls(page);
    check(`${S_} own workout runs: set saved 10 × 40, status «in_progress»`, c.some(([k, a]) => k === 'session_sets.update' && a.reps === 10 && a.weight_kg === 40 && a.is_completed === true)
      && c.some(([k, a]) => k === 'workout_sessions.update' && a.status === 'in_progress'));
    await page.locator('.session-back').click();
    await page.waitForSelector('.session-run', { timeout: 8000 });
    check(`${S_} once started, «Редактировать» is gone, «Повторить» stays`, await page.locator('[data-own-edit]').count() === 0 && await page.locator('[data-own-repeat]').count() === 1);
    // «Повторить»: the constructor prefilled from this workout -> a NEW workout on another date.
    await page.click('[data-own-repeat]');
    await page.waitForFunction(() => location.hash === '#/client/workouts/new?repeat=own-new-1', null, { timeout: 8000 });
    await page.waitForFunction(() => document.querySelector('[data-ex-index="0"]')?.value === 'Жим лёжа', null, { timeout: 8000 });
    check(`${S_} «Повторить» prefills the title and the exercise`, await page.inputValue('input[placeholder="Например, Тренировка ног"]') === 'Грудь сама'
      && (await page.textContent('#app')).includes('Повторить тренировку'));
    await page.fill('#sessionDate', '2026-12-29');
    await page.getByRole('button', { name: 'Создать тренировку' }).last().click();
    await page.waitForFunction(() => location.hash === '#/client/sessions/own-new-2', null, { timeout: 8000 });
    c = (await calls(page)).filter(([k]) => k === 'rpc.create_my_session');
    check(`${S_} «Повторить» creates a second workout on 2026-12-29 with the same plan`, c.length === 2 && c[1][1].p_scheduled_on === '2026-12-29'
      && c[1][1].p_exercises[0].exercise_id === 'ea' && c[1][1].p_exercises[0].sets === 3 && c[1][1].p_exercises[0].weight_kg === 40, JSON.stringify(c[1]?.[1]));
    check(`${S_} no horizontal scroll`, await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    // The trainer: the client's own workout is read-only, tagged «создал сам».
    const stored = await page.evaluate(() => window.__stub.sessions['own-new-1']);
    const trainer = { id: 'ts1', email: 'ts1@example.com', user_metadata: {} };
    const t = await open(BASE + '#/trainees/cs1/sessions/own-new-1', { hashValid: true, user: trainer, storedSession: true, sessions: { 'own-new-1': stored },
      profile: { id: 'ts1', account_role: 'trainer', full_name: 'Тренер S' },
      tables: { trainer_clients: [{ id: 'ls1', status: 'active', started_at: '2026-12-14T10:00:00Z', client: { id: 'cs1', full_name: 'Ольга' } }], exercises: tables.exercises },
      rpc: { get_trainee_progress: { data: { ...progress.data, client_id: 'cs1' }, error: null } } });
    await t.page.setViewportSize({ width, height: 900 });
    await t.page.waitForSelector('.session-detail', { timeout: 8000 });
    const tv = await t.page.textContent('.session-detail');
    check(`${S_} trainer: «создал сам», no «Редактировать», the explanation`, tv.includes('Грудь сама') && (await t.page.textContent('.session-detail h1')).includes('создал сам')
      && await t.page.locator('[data-session-edit]').count() === 0 && (await t.page.textContent('#app')).includes('Клиент создал эту тренировку сам — редактировать её может только он'), tv.slice(0, 200));
    if (process.env.SHOT_DIR) await t.page.screenshot({ path: path.join(process.env.SHOT_DIR, `own-trainer-${width}.png`), fullPage: true });
    check(`${S_} no page errors`, errors.length === 0 && t.errors.length === 0, [...errors, ...t.errors].join('; '));
    await t.ctx.close();
    await ctx.close();
  }
}
// T. DBA-M09 правка 2(в) (владелец 2026-12-18): «Показать тренеру». The client's own workout ->
// «Показать тренеру» -> the direct thread with the trainer holds a workout card -> the trainer
// opens it from the chat: read-only, «создал сам». Without a trainer the button is disabled.
{
  const ownSession = { id: 'own-t1', title: 'Грудь сама', scheduled_on: '2026-12-22', status: 'completed', source: 'client', client_id: 'ct1', trainer_id: null,
    energy_level: 4, fatigue_level: 3, next_load: 'same', client_notes: null, perceived_effort: 7,
    session_exercises: [{ id: 'ot-se1', exercise_id: 'ea', name: 'Жим лёжа', position: 1, notes: null,
      session_sets: [{ id: 'ot-1', set_number: 1, target_reps: 10, target_weight_kg: 40, reps: 10, weight_kg: 40, rpe: 8, is_completed: true }] }] };
  const progress = { data: { client_id: 'ct1', upcoming: [], recent: [{ id: 'own-t1', title: 'Грудь сама', scheduled_on: '2026-12-22', status: 'completed', source: 'client' }], weight: [], weeks: [], streak_weeks: 0 }, error: null };
  const conversations = [{ id: 'conv-t', kind: 'direct', title: null, conversation_participants: [
    { user_id: 'ct1', last_read_at: null, profiles: { id: 'ct1', full_name: 'Ольга', avatar_url: null } },
    { user_id: 'tt1', last_read_at: null, profiles: { id: 'tt1', full_name: 'Тренер T', avatar_url: null } }] }];
  for (const width of [1280, 390]) {
    const T = `T ${width}px:`;
    const client = { id: 'ct1', email: 'ct1@example.com', user_metadata: { account_role: 'client' } };
    const { page, ctx, errors } = await open(BASE + '#/client/sessions/own-t1', { hashValid: true, user: client, storedSession: true, sessions: { 'own-t1': structuredClone(ownSession) },
      profile: { id: 'ct1', account_role: 'client', full_name: 'Ольга' },
      tables: { conversations, trainer_clients: [{ id: 'lt1', started_at: '2026-12-14T10:00:00Z', trainer: { id: 'tt1', full_name: 'Тренер T', avatar_url: null } }] },
      rpc: { get_trainee_progress: progress, start_direct_conversation: { data: 'conv-t', error: null } } });
    await page.setViewportSize({ width, height: 900 });
    await page.waitForSelector('[data-own-share]:not([disabled])', { timeout: 8000 });
    const box = await page.locator('[data-own-share]').boundingBox();
    check(`${T} own workout has «Показать тренеру» (≥ 44 px)`, (await page.textContent('[data-own-share]')) === 'Показать тренеру' && !!box && box.height >= 44);
    if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, `share-button-${width}.png`), fullPage: true });
    await page.click('[data-own-share]');
    await page.waitForFunction(() => location.hash === '#/chat/conv-t', null, { timeout: 8000 });
    await page.waitForSelector('.chat-workout-card', { timeout: 8000 });
    const c = await calls(page);
    const ins = c.filter(([k]) => k === 'messages.insert');
    check(`${T} the direct thread with the trainer is opened`, c.some(([k, a]) => k === 'rpc.start_direct_conversation' && a.p_other_user_id === 'tt1'));
    check(`${T} one text message with workout_session_id and the card text`, ins.length === 1 && ins[0][1].conversation_id === 'conv-t' && ins[0][1].kind === 'text'
      && ins[0][1].workout_session_id === 'own-t1' && /^Моя тренировка: «Грудь сама» · /.test(ins[0][1].body), JSON.stringify(ins));
    const card = page.locator('.chat-workout-card');
    check(`${T} the chat shows the card «Вы показали тренеру», opening the client's copy`, (await card.textContent()).includes('Вы показали тренеру')
      && (await card.textContent()).includes('Открыть тренировку') && await card.getAttribute('href') === '#/client/sessions/own-t1');
    check(`${T} toast «Тренировка отправлена тренеру»`, (await page.textContent('#toast')).includes('Тренировка отправлена тренеру'));
    if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, `share-chat-client-${width}.png`), fullPage: true });
    const stored = await page.evaluate(() => window.__stub.messages);
    check(`${T} no page errors (client)`, errors.length === 0, errors.join('; '));
    await ctx.close();
    // The trainer: the same thread -> the card -> the read-only workout «создал сам».
    const trainer = { id: 'tt1', email: 'tt1@example.com', user_metadata: {} };
    const t = await open(BASE + '#/chat/conv-t', { hashValid: true, user: trainer, storedSession: true, messages: stored, sessions: { 'own-t1': structuredClone(ownSession) },
      profile: { id: 'tt1', account_role: 'trainer', full_name: 'Тренер T' },
      tables: { conversations, trainer_clients: [{ id: 'lt1', status: 'active', started_at: '2026-12-14T10:00:00Z', client: { id: 'ct1', full_name: 'Ольга' } }] },
      rpc: { get_trainee_progress: progress } });
    await t.page.setViewportSize({ width, height: 900 });
    await t.page.waitForSelector('.chat-workout-card', { timeout: 8000 });
    const tcard = t.page.locator('.chat-workout-card');
    check(`${T} trainer: the card «Клиент показал тренировку» links to the client's card`, (await tcard.textContent()).includes('Клиент показал тренировку')
      && (await tcard.textContent()).includes('Грудь сама') && await tcard.getAttribute('href') === '#/trainees/ct1/sessions/own-t1');
    if (process.env.SHOT_DIR) await t.page.screenshot({ path: path.join(process.env.SHOT_DIR, `share-chat-trainer-${width}.png`), fullPage: true });
    await tcard.click();
    await t.page.waitForSelector('.session-detail', { timeout: 8000 });
    check(`${T} trainer: the workout opens read-only, «создал сам», with the fact and the feedback`, (await t.page.textContent('.session-detail h1')).includes('создал сам')
      && await t.page.locator('[data-session-edit]').count() === 0 && (await t.page.textContent('.session-detail')).includes('Отзыв клиента'));
    // раунд 4 (пункты 1, 8): plan → fact per set with «=», the set's RPE and the workout's RPE.
    const tdetail = await t.page.textContent('.session-detail');
    check(`${T} trainer: plan → fact per set «план 10 × 40 кг → факт 10 × 40 кг = · RPE 8», workout RPE 7 из 10`,
      tdetail.includes('план 10 × 40 кг → факт 10 × 40 кг') && await t.page.getAttribute('[data-set-compare]', 'data-trend') === 'same'
      && tdetail.includes('RPE 8') && tdetail.includes('Тяжесть (RPE)') && tdetail.includes('7 из 10'), tdetail.slice(0, 300));
    check(`${T} no page errors (trainer)`, t.errors.length === 0, t.errors.join('; '));
    await t.ctx.close();
  }
  // Without an active trainer: the button is disabled and says why; nothing is sent.
  const client = { id: 'ct2', email: 'ct2@example.com', user_metadata: { account_role: 'client' } };
  const { page, ctx, errors } = await open(BASE + '#/client/sessions/own-t1', { hashValid: true, user: client, storedSession: true,
    sessions: { 'own-t1': { ...structuredClone(ownSession), client_id: 'ct2', status: 'planned' } },
    profile: { id: 'ct2', account_role: 'client', full_name: 'Без тренера' }, tables: { trainer_clients: [] },
    rpc: { get_trainee_progress: { data: { ...progress.data, client_id: 'ct2' }, error: null } } });
  await page.waitForSelector('[data-own-share-hint]', { timeout: 8000 });
  check('T no trainer: «Показать тренеру» disabled with the hint', await page.locator('[data-own-share]').isDisabled()
    && (await page.textContent('[data-own-share-hint]')).includes('когда у вас есть тренер'));
  await page.locator('[data-own-share]').click({ force: true });
  check('T no trainer: nothing is sent', !(await calls(page)).some(([k]) => k === 'messages.insert' || k === 'rpc.start_direct_conversation'));
  check('T no trainer: no page errors', errors.length === 0, errors.join('; '));
  await ctx.close();
}
// F. unknown path still 404
{
  const { page, ctx } = await open(BASE + '#/does-not-exist', { hashValid: true, user: null, profile: null });
  await page.getByRole('heading', { name: 'Страница не найдена' }).waitFor({ timeout: 5000 });
  check('F unknown path: still «Страница не найдена»', true);
  await ctx.close();
}
// G. invited user closed the tab before setting a password -> resumed on any page
{
  const { page, ctx } = await open(BASE + '#/home', { hashValid: true, user: invited, storedSession: true, profile: { id: 'u1', account_role: 'client', full_name: '' },
    functions: { 'list-pending': { data: { eligible: true, invitations: [], expired: 1 }, error: null } } });
  await page.getByRole('heading', { name: 'Завершите регистрацию' }).waitFor({ timeout: 8000 });
  check('G unfinished invite: resumed at #/auth/complete', page.url().endsWith('#/auth/complete'), page.url());
  check('G unfinished invite: expired invitation note', await page.getByText('Срок приглашения истёк').isVisible());
  await ctx.close();
}
// H. trainer account opens a client invite link
{
  const user = { id: 'u5', email: 't@example.com', user_metadata: {} };
  const { page, ctx } = await open(`${BASE}?invite=${TOKEN}${linkHash('magiclink')}`, { hashValid: true, user, profile: { id: 'u5', account_role: 'trainer', full_name: 'T' } });
  await page.getByRole('heading', { name: 'Приглашение для аккаунта клиента' }).waitFor({ timeout: 8000 });
  check('H trainer + client invite: explained, nothing accepted', !(await calls(page)).some(([k, n]) => k === 'invoke' && n === 'accept-invite'));
  await ctx.close();
}
// I. account.html: «Забыли пароль?»
{
  const { page, ctx, errors } = await open(BASE + 'account.html?reset=1&next=./', { hashValid: true, user: null, profile: null });
  await page.locator('#reset-form').waitFor({ state: 'visible', timeout: 8000 });
  await page.fill('#reset-email', 'client@example.com');
  await page.click('#reset-btn');
  await page.waitForFunction(() => document.getElementById('status').dataset.state === 'reset-sent', null, { timeout: 8000 });
  const c = await calls(page);
  check('I reset: e-mail requested with app redirect', c.some(([k, e, o]) => k === 'resetPasswordForEmail' && e === 'client@example.com' && o.redirectTo === BASE), JSON.stringify(c));
  await page.click('#reset-cancel');
  check('I reset: back to sign-in form', await page.locator('#signin-form').isVisible());
  check('I reset: no page errors', errors.length === 0, errors.join('; '));
  await ctx.close();
}
// J. account.html: invited user signs in with password -> marked completed
{
  const { page, ctx } = await open(BASE + 'account.html', { hashValid: true, user: invited, profile: { id: 'u1', account_role: 'client', full_name: 'M' } });
  await page.locator('#signin-form').waitFor({ state: 'visible', timeout: 8000 });
  await page.fill('#signin-email', 'new@example.com'); await page.fill('#signin-password', 'abcd1234');
  await page.click('#signin-btn');
  await page.waitForFunction(() => window.__stub.calls.some((c) => c[0] === 'updateUser'), null, { timeout: 8000 });
  check('J password sign-in marks registration completed', true);
  await ctx.close();
}
// P. DBA-M01 (правка 1): editable profile on account.html — name, e-mail change, password; no «Каталоги» block.
for (const width of [1280, 390]) {
  const user = { id: 'u7', email: 'anna@example.com', user_metadata: {} };
  const { page, ctx, errors } = await open(BASE + 'account.html', {
    hashValid: true, storedSession: true, user, password: 'old12345', profile: { id: 'u7', account_role: 'client', full_name: 'Анна' },
  });
  await page.setViewportSize({ width, height: 900 });
  await page.locator('#signed-in').waitFor({ state: 'visible', timeout: 8000 });
  await page.waitForFunction(() => document.getElementById('me-email').textContent === 'anna@example.com', null, { timeout: 8000 });
  const P = `P profile ${width}px:`;
  check(`${P} no «Каталоги» block`, !(await page.locator('#signed-in').innerText()).includes('Каталоги') && !(await page.locator('#count-foods').count()));
  check(`${P} name prefilled`, (await page.inputValue('#name-input')) === 'Анна');
  // name
  await page.fill('#name-input', '  ');
  await page.click('#name-btn');
  check(`${P} empty name refused`, (await page.textContent('#name-msg')).includes('Введите имя'));
  await page.fill('#name-input', 'Анна Петрова');
  await page.click('#name-btn');
  await page.waitForFunction(() => document.getElementById('name-msg').textContent === 'Имя сохранено', null, { timeout: 8000 });
  let c = await calls(page);
  check(`${P} name saved to profile + metadata`, c.some(([k, a]) => k === 'profiles.update' && a.full_name === 'Анна Петрова') && c.some(([k, a]) => k === 'updateUser' && a.data?.full_name === 'Анна Петрова'));
  check(`${P} name shown`, (await page.textContent('#me-name')) === 'Анна Петрова');
  // e-mail
  await page.fill('#email-input', 'ANNA@example.com');
  await page.click('#email-btn');
  check(`${P} same e-mail refused`, (await page.textContent('#email-msg')).includes('текущий'));
  await page.fill('#email-input', 'anna.new@example.com');
  await page.click('#email-btn');
  await page.waitForFunction(() => document.getElementById('email-msg').dataset.state === 'ok', null, { timeout: 8000 });
  c = await calls(page);
  check(`${P} e-mail change requested with redirect back`, c.some(([k, a, o]) => k === 'updateUser' && a.email === 'anna.new@example.com' && o?.emailRedirectTo === BASE + 'account.html?email=changed'), JSON.stringify(c.filter(([k]) => k === 'updateUser')));
  check(`${P} letter message names the new address`, (await page.textContent('#email-msg')).includes('Письмо отправлено на anna.new@example.com'));
  check(`${P} pending change shown`, await page.locator('#email-pending').isVisible() && (await page.textContent('#email-pending')).includes('anna.new@example.com'));
  check(`${P} current e-mail unchanged until the link`, (await page.textContent('#me-email')) === 'anna@example.com');
  // password
  await page.fill('#pw-current', 'wrong999'); await page.fill('#pw-new', 'new12345'); await page.fill('#pw-confirm', 'new12345');
  await page.click('#password-btn');
  await page.waitForFunction(() => document.getElementById('password-msg').dataset.state === 'error', null, { timeout: 8000 });
  check(`${P} wrong current password refused`, (await page.textContent('#password-msg')).includes('Текущий пароль неверный'));
  check(`${P} nothing saved on a wrong password`, !(await calls(page)).some(([k, a]) => k === 'updateUser' && a.password));
  await page.fill('#pw-current', 'old12345'); await page.fill('#pw-new', 'new12345'); await page.fill('#pw-confirm', 'new99999');
  await page.click('#password-btn');
  check(`${P} mismatch refused`, (await page.textContent('#password-msg')).includes('не совпадают'));
  await page.fill('#pw-confirm', 'new12345');
  await page.click('#password-btn');
  await page.waitForFunction(() => document.getElementById('password-msg').textContent === 'Пароль изменён', null, { timeout: 8000 });
  c = await calls(page);
  check(`${P} password saved once after the check`, c.filter(([k, a]) => k === 'updateUser' && a.password === 'new12345').length === 1 && c.some(([k, e]) => k === 'signIn' && e === 'anna@example.com'));
  check(`${P} fields cleared`, (await page.inputValue('#pw-current')) === '' && (await page.inputValue('#pw-new')) === '');
  check(`${P} no horizontal scroll`, await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  check(`${P} no page errors`, errors.length === 0, errors.join('; '));
  await ctx.close();
}
// P2. the e-mail confirmation link returns to account.html?email=changed
{
  const user = { id: 'u7', email: 'anna.new@example.com', user_metadata: {} };
  const { page, ctx } = await open(BASE + 'account.html?email=changed', { hashValid: true, storedSession: true, user, profile: { id: 'u7', account_role: 'client', full_name: 'Анна' } });
  await page.waitForFunction(() => document.getElementById('status').dataset.state === 'email-changed', null, { timeout: 8000 });
  check('P2 e-mail changed: message + new address', (await page.textContent('#status')).includes('E-mail изменён') && (await page.textContent('#me-email')) === 'anna.new@example.com');
  await ctx.close();
}
// Q. DBA-M15 (правка 2): the account.html drawer follows the role — no trainer items for a client.
for (const [role, width] of [['client', 1280], ['client', 390], ['trainer', 1280]]) {
  const user = { id: 'u8', email: 'q@example.com', user_metadata: {} };
  const { page, ctx, errors } = await open(BASE + 'account.html', { hashValid: true, storedSession: true, user, profile: { id: 'u8', account_role: role, full_name: 'Q' } });
  await page.setViewportSize({ width, height: 800 });
  await page.waitForFunction((r) => document.getElementById('account-nav').dataset.role === r, role, { timeout: 8000 });
  await page.click('#menu-toggle');
  await page.locator('#dba-drawer.is-open').waitFor({ timeout: 4000 });
  const labels = await page.locator('#account-nav a').allTextContents();
  const Q = `Q account menu ${role} ${width}px:`;
  if (role === 'client') {
    check(`${Q} no «Мои подопечные» / «Мои пакеты» / «Избранные упражнения»`, !labels.some((l) => ['Мои подопечные', 'Мои пакеты', 'Избранные упражнения'].includes(l)), labels.join(', '));
    check(`${Q} «Мои тренировки» opens the client card`, (await page.getAttribute('#account-nav a:text-is("Мои тренировки")', 'href')) === './#/client');
    check(`${Q} «Моя анкета» present`, labels.includes('Моя анкета'));
  } else {
    check(`${Q} trainer items present`, ['Мой профиль', 'Мои подопечные', 'Мои тренировки', 'Мои пакеты', 'Избранные упражнения'].every((l) => labels.includes(l)), labels.join(', '));
  }
  check(`${Q} ends with «Аккаунт»`, labels.at(-1) === 'Аккаунт');
  check(`${Q} no page errors`, errors.length === 0, errors.join('; '));
  await ctx.close();
}
{
  const { page, ctx } = await open(BASE + 'account.html', { hashValid: true, user: null, profile: null });
  await page.locator('#signin-form').waitFor({ state: 'visible', timeout: 8000 });
  const labels = await page.locator('#account-nav a').allTextContents();
  check('Q account menu signed out: common items only', !labels.some((l) => /Мои|Моя|Мой/.test(l)), labels.join(', '));
  await ctx.close();
}
// U. DBA-M07 правка 4: the food (KBJU) catalogue is hidden by the foodCatalogue flag (js/features.js);
// switching the flag on brings the block and the menu label back.
for (const [flag, width] of [[false, 1280], [false, 390], [true, 1280]]) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('https://esm.sh/**', (r) => r.fulfill({ contentType: 'text/javascript', body: stub }));
  if (flag) await page.route('**/js/features.js', (r) => r.fulfill({ contentType: 'text/javascript', body: 'window.DBA_FEATURES = Object.freeze({ foodCatalogue: true });' }));
  const food = { id: 'f1', name: 'Гречка', kcal_per_100g: 343, protein_per_100g: 13, fat_per_100g: 3.4, carbs_per_100g: 72, owner_id: null };
  await page.addInitScript((st) => { window.__stub = st; }, { hashValid: true, storedSession: true, user: { id: 'u9', email: 'u9@example.com', user_metadata: {} },
    profile: { id: 'u9', account_role: 'client', full_name: 'U' }, tables: { foods: [food], exercises: [] } });
  await page.goto(BASE + '#/catalogue');
  await page.waitForSelector('#dba-catalogue[data-state="ready"], #dba-catalogue[data-state="error"]', { timeout: 10000 });
  const U = `U food catalogue ${flag ? 'ON' : 'off'} ${width}px:`;
  const text = await page.textContent('#dba-catalogue');
  const navLabel = await page.locator('#nav a[href="#/catalogue"]').textContent();
  if (!flag) {
    check(`${U} no «Продукты (КБЖУ)» block`, !text.includes('Продукты (КБЖУ)') && (await page.locator('#dba-food-cards').count()) === 0);
    check(`${U} title and menu «Каталог упражнений»`, (await page.textContent('#dba-catalogue-title')) === 'Каталог упражнений' && navLabel === 'Каталог упражнений', navLabel);
    check(`${U} exercises still there`, (await page.locator('#dba-exercise-cards').count()) === 1);
  } else {
    check(`${U} the block comes back with the foods`, text.includes('Продукты (КБЖУ)') && (await page.locator('#dba-food-cards .dba-card').count()) === 1);
    check(`${U} menu label back to «Каталоги упражнений и КБЖУ»`, navLabel === 'Каталоги упражнений и КБЖУ', navLabel);
  }
  check(`${U} no page errors`, errors.length === 0, errors.join('; '));
  await ctx.close();
}
// W. DBA-M08 раунд 2, правка 1: «Рабочие веса» — список выполненных упражнений без дропдауна,
// свежие сверху, план→факт, 3 последних выполнения; нажатие открывает график; 1280 и 390 px.
{
  const ww = [
    { exercise_id: 'ex-old', name: 'Присед', last_on: '2026-12-10', sessions: 1, last: { on: '2026-12-10', sets: 3, weight_kg: 60 }, plan: null,
      history: [{ on: '2026-12-10', sets: 3, weight_kg: 60 }], points: [{ on: '2026-12-10', max_weight_kg: 60 }] },
    { exercise_id: 'ex-new', name: 'Жим лёжа', last_on: '2026-12-18', sessions: 3, last: { on: '2026-12-18', sets: 4, weight_kg: 32.5, reps: 8 },
      plan: { sets: 4, weight_kg: 30, reps: 8 },
      history: [{ on: '2026-12-18', sets: 4, weight_kg: 32.5 }, { on: '2026-12-11', sets: 4, weight_kg: 30 }, { on: '2026-12-04', sets: 4, weight_kg: 30 }],
      points: [{ on: '2026-12-04', max_weight_kg: 30 }, { on: '2026-12-11', max_weight_kg: 30 }, { on: '2026-12-18', max_weight_kg: 32.5 }] },
  ];
  const progress = { data: { client_id: 'cw1', upcoming: [], weight: [], streak_weeks: 1,
    recent: [{ id: 'sw1', title: 'Грудь', scheduled_on: '2026-12-18', status: 'completed', source: 'trainer' }],
    weeks: [{ week_start: '2026-12-14', is_current: true, scheduled: 1, completed: 1, completed_self: 0, tonnage_kg: 1040 }],
    working_weights: { default_exercise_id: 'ex-new', exercises: ww } }, error: null };
  const tables = { trainer_clients: [{ id: 'lw1', started_at: '2026-12-01T10:00:00Z', trainer: { id: 'tw1', full_name: 'Тренер W', avatar_url: null } }] };
  for (const width of [1280, 390]) {
    const client = { id: 'cw1', email: 'cw1@example.com', user_metadata: { account_role: 'client' } };
    const { page, ctx, errors } = await open(BASE + '#/client', { hashValid: true, user: client, storedSession: true, sessions: {},
      profile: { id: 'cw1', account_role: 'client', full_name: 'Вера' }, tables, rpc: { get_trainee_progress: progress } });
    await page.setViewportSize({ width, height: 900 });
    const W = `W ${width}px:`;
    await page.waitForSelector('.ww-list', { timeout: 8000 });
    const card = await page.textContent('#app');
    check(`${W} «Рабочие веса» without a dropdown`, card.includes('Рабочие веса') && await page.locator('.ww-list').locator('xpath=ancestor::div[contains(@class,"card")]//select').count() === 0);
    const order = await page.locator('.ww-item').evaluateAll((els) => els.map((e) => e.getAttribute('data-ww')));
    check(`${W} a block per performed exercise, freshest first`, order.join(',') === 'ex-new,ex-old', order.join(','));
    const first = await page.textContent('[data-ww="ex-new"]');
    check(`${W} last execution, plan→fact delta, last 3 executions`, first.includes('4×32,5 кг') && first.includes('план 4×30 · факт 4×32,5 ↑')
      && (first.match(/·/g) || []).length >= 4, first.replace(/\s+/g, ' '));
    check(`${W} no plan → «без плана тренера»`, (await page.textContent('[data-ww="ex-old"]')).includes('без плана тренера'));
    check(`${W} closed blocks have no chart`, await page.locator('[data-ww-chart]').count() === 0);
    await page.click('[data-ww="ex-new"] .ww-head');
    await page.waitForSelector('[data-ww-chart="ex-new"] svg', { timeout: 8000 });
    check(`${W} tap opens the weight chart of that exercise`, await page.getAttribute('[data-ww="ex-new"] .ww-head', 'aria-expanded') === 'true'
      && (await page.textContent('[data-ww-chart="ex-new"]')).includes('30 кг → 32,5 кг'));
    if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, `working-weights-${width}.png`), fullPage: true });
    await page.click('[data-ww="ex-new"] .ww-head');
    await page.waitForFunction(() => !document.querySelector('[data-ww-chart]'), null, { timeout: 8000 });
    check(`${W} a second tap closes it`, true);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    check(`${W} no horizontal scroll`, !overflow);
    check(`${W} no page errors`, errors.length === 0, errors.join('; '));
    await ctx.close();
  }
}
// X. DBA-M08 раунд 2, правка 2: текущая неделя в центре полосы недель и графика тоннажа
// (5 назад + текущая + 5 вперёд, в будущих — план); на 390 px полоса сама доскролливается к ней.
{
  const monday = (offset) => { const d = new Date(); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7) + offset * 7); return d.toISOString().slice(0, 10); };
  const weeks = Array.from({ length: 11 }, (_, i) => ({ week_start: monday(i - 5), is_current: i === 5, is_future: i > 5,
    scheduled: i === 5 ? 2 : i === 7 ? 3 : i < 5 ? 1 : 0, completed: i === 5 ? 1 : i < 5 ? 1 : 0, completed_self: 0, tonnage_kg: i <= 5 ? 400 + i * 100 : 0 }));
  const progress = { data: { client_id: 'cx1', upcoming: [], weight: [], streak_weeks: 3,
    recent: [{ id: 'sx1', title: 'Спина', scheduled_on: monday(0), status: 'completed', source: 'trainer' }],
    weeks, working_weights: { default_exercise_id: null, exercises: [] } }, error: null };
  const tables = { trainer_clients: [{ id: 'lx1', started_at: '2026-11-01T10:00:00Z', trainer: { id: 'tx1', full_name: 'Тренер X', avatar_url: null } }] };
  for (const width of [1280, 390]) {
    const client = { id: 'cx1', email: 'cx1@example.com', user_metadata: { account_role: 'client' } };
    const { page, ctx, errors } = await open(BASE + '#/client', { hashValid: true, user: client, storedSession: true, sessions: {},
      profile: { id: 'cx1', account_role: 'client', full_name: 'Ира' }, tables, rpc: { get_trainee_progress: progress } });
    await page.setViewportSize({ width, height: 900 });
    const X = `X ${width}px:`;
    await page.waitForSelector('[data-wk-scroll]', { timeout: 8000 });
    const kinds = await page.locator('.wk-cell').evaluateAll((els) => els.map((e) => e.className.replace('wk-cell wk-', '')));
    check(`${X} 11 weeks, the current one in the middle, 5 future`, kinds.length === 11 && kinds.indexOf('current') === 5 && kinds.filter((k) => k === 'future').length === 5, kinds.join(','));
    const strip = await page.textContent('.wk-grid');
    check(`${X} current «эта неделя 1/2», future weeks show the plan`, strip.includes('эта неделя1/2') && strip.includes('план 3'), strip.replace(/\s+/g, ' ').slice(0, 160));
    const aligned = await page.evaluate(() => {
      const [cells, bars] = [...document.querySelectorAll('.wk-grid')].map((g) => [...g.children].map((c) => Math.round(c.getBoundingClientRect().left)));
      return cells.length === 11 && bars.length === 11 && cells.every((x, i) => Math.abs(x - bars[i]) <= 1);
    });
    check(`${X} every tonnage bar sits under its week`, aligned);
    const centred = await page.evaluate(() => [...document.querySelectorAll('[data-wk-scroll]')].map((el) => {
      const cur = el.querySelector('[data-wk-current]').getBoundingClientRect(); const box = el.getBoundingClientRect();
      return Math.abs((cur.left + cur.width / 2) - (box.left + box.width / 2));
    }));
    check(`${X} the current week is centred in both rows (scrolled on a phone)`, centred.every((d) => d <= 40), centred.map(Math.round).join(','));
    check(`${X} the current week is highlighted`, await page.locator('.wk-cell.wk-current[aria-current="date"]').count() === 1 && await page.locator('.wk-bar.wk-current').count() === 1);
    check(`${X} no horizontal scroll of the page`, !(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)));
    if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, `weeks-centred-${width}.png`), fullPage: true });
    check(`${X} no page errors`, errors.length === 0, errors.join('; '));
    await ctx.close();
  }
}
// AV. Раунд 2, правка 6 (владелец 2026-12-19): «Фото профиля» на account.html — загрузка
// (галерея; камера на телефоне), кадрирование квадратом, замена, удаление; jpg/png/webp до
// 5 МБ, автоуменьшение до 512 × 512. Флаг avatarUpload=false прячет загрузку.
{
  // A real 1600 × 1000 PNG and a 6 MB «PNG» made in a throw-away page.
  const maker = await browser.newPage();
  const png = Buffer.from(await maker.evaluate(() => {
    const c = document.createElement('canvas'); c.width = 1600; c.height = 1000;
    const g = c.getContext('2d'); g.fillStyle = '#7aa600'; g.fillRect(0, 0, 1600, 1000); g.fillStyle = '#172012'; g.beginPath(); g.arc(800, 500, 380, 0, Math.PI * 2); g.fill();
    return c.toDataURL('image/png').split(',')[1];
  }), 'base64');
  await maker.close();
  const big = Buffer.alloc(6 * 1024 * 1024, 1);
  for (const [width, mobile] of [[1280, false], [390, true]]) {
    const ctx = await browser.newContext({ viewport: { width, height: 860 }, ...(mobile ? { isMobile: true, hasTouch: true } : {}) });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('dialog', (d) => d.accept());
    await page.route('https://esm.sh/**', (r) => r.fulfill({ contentType: 'text/javascript', body: stub }));
    await page.route('**/storage/v1/object/public/**', (r) => r.fulfill({ contentType: 'image/png', body: png }));
    await page.addInitScript((st) => { window.__stub = st; }, { hashValid: true, storedSession: true, user: { id: 'ua1', email: 'anna@example.com', user_metadata: {} },
      profile: { id: 'ua1', account_role: 'client', full_name: 'Анна Петрова', avatar_url: null } });
    await page.goto(BASE + 'account.html');
    const A = `AV ${width}px:`;
    await page.waitForSelector('#avatar-card:not([hidden]) #avatar-preview .dba-avatar', { timeout: 10000 });
    check(`${A} «Фото профиля» with initials «АП», «Загрузить фото», no «Удалить»`, (await page.textContent('#avatar-preview')) === 'АП'
      && (await page.textContent('#avatar-pick-text')) === 'Загрузить фото' && await page.locator('#avatar-remove').isHidden());
    check(`${A} «Сделать фото» (camera) only on a phone`, (await page.locator('#avatar-camera-label').isVisible()) === mobile
      && (await page.getAttribute('#avatar-camera', 'capture')) === 'user');
    await page.setInputFiles('#avatar-file', { name: 'anim.gif', mimeType: 'image/gif', buffer: Buffer.from('GIF89a') });
    check(`${A} a GIF is refused with a Russian message, nothing uploaded`, (await page.textContent('#avatar-msg')).includes('JPG, PNG или WebP')
      && !(await calls(page)).some(([k]) => k === 'storage.upload'));
    await page.setInputFiles('#avatar-file', { name: 'huge.png', mimeType: 'image/png', buffer: big });
    check(`${A} a 6 MB photo is refused («больше 5 МБ»)`, (await page.textContent('#avatar-msg')).includes('больше 5 МБ'));
    // Cancel (Esc) uploads nothing.
    await page.setInputFiles('#avatar-file', { name: 'me.png', mimeType: 'image/png', buffer: png });
    await page.waitForSelector('.avatar-crop[role="dialog"]', { timeout: 8000 });
    await page.keyboard.press('Escape');
    check(`${A} Esc closes the crop without uploading`, await page.locator('.avatar-crop').count() === 0 && !(await calls(page)).some(([k]) => k === 'storage.upload'));
    // Upload: crop square, drag, zoom, save.
    await page.setInputFiles('#avatar-file', { name: 'me.png', mimeType: 'image/png', buffer: png });
    await page.waitForSelector('.avatar-crop[role="dialog"]', { timeout: 8000 });
    const stage = await page.locator('.avatar-crop-stage').boundingBox();
    check(`${A} the crop dialog: a square stage that fits the screen, focus inside`, !!stage && Math.abs(stage.width - stage.height) <= 1 && stage.x >= 0 && stage.x + stage.width <= width
      && await page.evaluate(() => !!document.activeElement?.closest('.avatar-crop')), JSON.stringify(stage));
    await page.mouse.move(stage.x + stage.width / 2, stage.y + stage.height / 2);
    await page.mouse.down(); await page.mouse.move(stage.x + stage.width / 2 + 60, stage.y + stage.height / 2, { steps: 4 }); await page.mouse.up();
    await page.locator('[data-crop-zoom]').fill('1.6');
    if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, `avatar-crop-${width}.png`) });
    await page.click('[data-crop-save]');
    await page.waitForFunction(() => document.getElementById('avatar-msg')?.textContent === 'Фото сохранено', null, { timeout: 10000 });
    const up = (await calls(page)).filter(([k]) => k === 'storage.upload').map(([, v]) => v);
    const dims = await page.evaluate(async () => { const [k] = Object.keys(window.__stubBlobs); const b = await createImageBitmap(window.__stubBlobs[k]); return [b.width, b.height]; });
    check(`${A} uploaded to avatars/<me>/<random>.webp, shrunk to 512 × 512 and small`, up.length === 1 && up[0].bucket === 'avatars'
      && /^ua1\/[0-9a-f-]{36}\.webp$/.test(up[0].path) && up[0].type === 'image/webp' && up[0].size < 200000 && up[0].upsert === false
      && dims[0] === 512 && dims[1] === 512, JSON.stringify({ up, dims }));
    const prof = await page.evaluate(() => window.__stub.profile.avatar_url);
    check(`${A} profiles.avatar_url points at it; the preview shows the photo; «Заменить фото», «Удалить фото»`, prof.endsWith(up[0].path)
      && (await page.getAttribute('#avatar-preview img', 'src')) === prof && (await page.textContent('#avatar-pick-text')) === 'Заменить фото'
      && await page.locator('#avatar-remove').isVisible());
    if (process.env.SHOT_DIR) await page.locator('#avatar-card').screenshot({ path: path.join(process.env.SHOT_DIR, `avatar-card-${width}.png`) });
    // Replace: a new object, the old one removed.
    await page.setInputFiles('#avatar-file', { name: 'me2.png', mimeType: 'image/png', buffer: png });
    await page.waitForSelector('.avatar-crop[role="dialog"]', { timeout: 8000 });
    await page.click('[data-crop-save]');
    await page.waitForFunction((old) => window.__stub.profile.avatar_url && !window.__stub.profile.avatar_url.endsWith(old), up[0].path, { timeout: 10000 });
    const removed = (await calls(page)).filter(([k]) => k === 'storage.remove').map(([, v]) => v.paths).flat();
    check(`${A} replace: new photo saved, the old object removed`, removed.includes(up[0].path));
    // Delete: initials again, the object removed.
    const last = await page.evaluate(() => window.__stub.profile.avatar_url.split('/avatars/')[1]);
    await page.click('#avatar-remove');
    await page.waitForFunction(() => document.getElementById('avatar-msg')?.textContent === 'Фото удалено', null, { timeout: 10000 });
    const removed2 = (await calls(page)).filter(([k]) => k === 'storage.remove').map(([, v]) => v.paths).flat();
    check(`${A} delete: avatar_url null, object removed, initials back`, (await page.evaluate(() => window.__stub.profile.avatar_url)) === null
      && removed2.includes(last) && (await page.textContent('#avatar-preview')) === 'АП' && await page.locator('#avatar-remove').isHidden());
    check(`${A} no horizontal overflow`, !(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)));
    check(`${A} no page errors`, errors.length === 0, errors.join('; '));
    await ctx.close();
  }
  // The flag hides the upload.
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.route('https://esm.sh/**', (r) => r.fulfill({ contentType: 'text/javascript', body: stub }));
  await page.route('**/js/features.js', (r) => r.fulfill({ contentType: 'text/javascript', body: 'window.DBA_FEATURES = Object.freeze({ foodCatalogue: false, avatarUpload: false });' }));
  await page.addInitScript((st) => { window.__stub = st; }, { hashValid: true, storedSession: true, user: { id: 'ua2', email: 'b@example.com', user_metadata: {} },
    profile: { id: 'ua2', account_role: 'client', full_name: 'Б' } });
  await page.goto(BASE + 'account.html');
  await page.waitForSelector('#status[data-state="signed-in"]', { timeout: 10000 });
  check('AV flag avatarUpload=false: no «Фото профиля»', await page.locator('#avatar-card').isHidden());
  await ctx.close();
}
// AV2. правка 6: the avatar (photo or initials) next to every name — the trainer's list of
// clients, the client card heading, the chat list and thread, the client's own header.
{
  const PHOTO = `${BASE}storage/v1/object/public/avatars/ca1/p.webp`;
  const tiny = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  for (const width of [1280, 390]) {
    const user = { id: 'ta1', email: 'ta1@example.com', user_metadata: {} };
    const { page, ctx, errors } = await open(BASE + '#/trainees', { hashValid: true, user, storedSession: true,
      profile: { id: 'ta1', account_role: 'trainer', full_name: 'Тренер Аватар', avatar_url: null },
      tables: { trainer_clients: [{ id: 'la1', status: 'active', started_at: '2026-12-14T10:00:00Z', client: { id: 'ca1', full_name: 'Анна Петрова', avatar_url: PHOTO } },
        { id: 'la2', status: 'active', started_at: '2026-12-14T10:00:00Z', client: { id: 'ca2', full_name: 'Олег Смирнов', avatar_url: null } }] },
      rpc: { get_chat_inbox: { data: [{ conversation_id: 'cv1', kind: 'direct', other_user_id: 'ca1', other_name: 'Анна Петрова', other_avatar_url: PHOTO, unread_count: 0 }], error: null } } });
    await page.route('**/storage/v1/object/public/**', (r) => r.fulfill({ contentType: 'image/png', body: tiny }));
    await page.setViewportSize({ width, height: 900 });
    const B = `AV2 ${width}px:`;
    await page.waitForSelector('.trainee-link .dba-avatar', { timeout: 10000 });
    const rows = await page.$$eval('.trainee-link', (r) => r.map((x) => ({ name: x.querySelector('b')?.textContent, kind: x.querySelector('.dba-avatar')?.dataset.avatar,
      src: x.querySelector('.dba-avatar img')?.getAttribute('src') || '', text: x.querySelector('.dba-avatar')?.textContent })));
    check(`${B} «Мои подопечные»: photo for Анна, initials «ОС» for Олег`, rows.length === 2 && rows[0].kind === 'photo' && rows[0].src === PHOTO
      && rows[1].kind === 'initials' && rows[1].text === 'ОС', JSON.stringify(rows));
    await page.click('.trainee-link >> nth=0');
    await page.getByRole('heading', { name: 'Карточка клиента · Анна Петрова' }).waitFor({ timeout: 8000 });
    check(`${B} client card heading: the avatar left of the name (accessible name unchanged)`, await page.locator('h1.name-with-avatar .dba-avatar img').getAttribute('src') === PHOTO);
    if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, `avatar-trainee-card-${width}.png`) });
    await page.goto(BASE + '#/chat');
    await page.waitForSelector('.chat-inbox-item .dba-avatar', { timeout: 8000 });
    check(`${B} chat list: the client's photo next to the name`, await page.locator('.chat-inbox-item .dba-avatar img').getAttribute('src') === PHOTO);
    check(`${B} no page errors`, errors.length === 0, errors.join('; '));
    await ctx.close();
  }
  // The client's own header: their photo next to the name, the trainer's initials next to «Тренер:».
  const client = { id: 'ca1', email: 'ca1@example.com', user_metadata: { account_role: 'client' } };
  const { page, ctx, errors } = await open(BASE + '#/client', { hashValid: true, user: client, storedSession: true,
    profile: { id: 'ca1', account_role: 'client', full_name: 'Анна Петрова', avatar_url: PHOTO },
    tables: { trainer_clients: [{ id: 'la1', started_at: '2026-12-14T10:00:00Z', trainer: { id: 'ta1', full_name: 'Тренер Аватар', avatar_url: null } }] },
    rpc: { get_trainee_progress: { data: { client_id: 'ca1', upcoming: [], recent: [], weight: [], weeks: [], streak_weeks: 0 }, error: null } } });
  await page.route('**/storage/v1/object/public/**', (r) => r.fulfill({ contentType: 'image/png', body: tiny }));
  await page.waitForSelector('.client-head .dba-avatar', { timeout: 10000 });
  check('AV2 «Мои тренировки» header: own photo by the name, trainer initials «ТА» by «Тренер:»',
    await page.locator('.client-head-name .dba-avatar img').getAttribute('src') === PHOTO
    && (await page.textContent('.client-head-trainer .dba-avatar')) === 'ТА');
  if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, 'avatar-client-head.png') });
  check('AV2 client header: no page errors', errors.length === 0, errors.join('; '));
  await ctx.close();
}
// PH. Раунд 2, правка 7 (владелец 2026-12-19): «Мои фотографии» — клиент: напоминание раз в 2 недели,
// меню, загрузка с датой и ракурсом (уменьшение ≤ 1600 px), лента по датам с весом и замерами,
// «до / после» слайдером и рядом, переключатель «Показывать тренеру», «Обсудить в чате», изменение,
// удаление; тренер: плашка «Фотографии» наверху карточки с датой последнего фото и «новое», лента,
// отметка «просмотрено», «Обсудить в чате», без удаления; клиент скрыл фото; флаг progressPhotos=false.
{
  const { photoDateText } = await import('../js/supabase/progress-photos.js');
  const iso = (o) => { const d = new Date(Date.now() + o * 864e5); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
  const TODAY = iso(0), OLD = iso(-29), MID = iso(-12);
  const tiny = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const maker = await browser.newPage();
  const png = Buffer.from(await maker.evaluate(() => {
    const c = document.createElement('canvas'); c.width = 2000; c.height = 1500;
    const g = c.getContext('2d'); g.fillStyle = '#d9e8b4'; g.fillRect(0, 0, 2000, 1500); g.fillStyle = '#334422'; g.fillRect(800, 200, 400, 1100);
    return c.toDataURL('image/png').split(',')[1];
  }), 'base64');
  await maker.close();
  const oldPhoto = { id: 'ph-old', client_id: 'cp1', taken_on: OLD, angle: 'front', storage_path: 'cp1/old.webp', width: 1200, height: 1600, created_at: `${OLD}T10:00:00Z` };
  const clientState = () => ({ hashValid: true, storedSession: true, user: { id: 'cp1', email: 'cp1@example.com', user_metadata: { account_role: 'client' } },
    profile: { id: 'cp1', account_role: 'client', full_name: 'Мария Фото', photos_visible_to_trainer: true },
    tables: { trainer_clients: [{ id: 'lp1', started_at: '2026-11-01T10:00:00Z', trainer: { id: 'tp1', full_name: 'Тренер Фото', avatar_url: null } }],
      body_measurements: [{ measured_at: `${OLD}T08:00:00Z`, weight_kg: 70 }] },
    intake: { client_id: 'cp1', answers: { measures: { on: OLD, waist: 68, hips: 96 } } },
    photos: [{ ...oldPhoto }],
    rpc: { get_trainee_progress: { data: { client_id: 'cp1', upcoming: [], recent: [], weight: [], weeks: [], streak_weeks: 0 }, error: null },
      start_direct_conversation: { data: 'conv-ph', error: null } } });
  for (const [width, mobile] of [[1280, false], [390, true]]) {
    const ctx = await browser.newContext({ viewport: { width, height: 900 }, ...(mobile ? { isMobile: true, hasTouch: true } : {}) });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('dialog', (d) => d.accept());
    await page.route('https://esm.sh/**', (r) => r.fulfill({ contentType: 'text/javascript', body: stub }));
    await page.route('**/storage/v1/object/sign/**', (r) => r.fulfill({ contentType: 'image/png', body: tiny }));
    await page.addInitScript((st) => { if (!window.__stub) window.__stub = st; }, clientState());
    const P = `PH client ${width}px:`;
    await page.goto(BASE + '#/client');
    await page.waitForSelector('[data-photo-reminder]', { timeout: 10000 });
    check(`${P} home: the soft reminder «Пора добавить новое» (last photo 29 days ago) with «Добавить фото»`,
      (await page.textContent('[data-photo-reminder]')).includes(`Последнее фото — ${photoDateText(OLD)}`) && await page.locator('[data-photo-reminder] a[href="#/photos"]').count() === 1);
    await page.click('[data-photo-reminder-later]');
    check(`${P} «Позже» hides it (for 14 days, on this device)`, await page.locator('[data-photo-reminder]').count() === 0
      && !!(await page.evaluate(() => localStorage.getItem('dba.photoReminder.cp1'))));
    const menu = await page.$$eval('#nav a', (a) => a.map((x) => [x.getAttribute('href'), x.textContent.trim()]));
    check(`${P} the client menu has «Мои фотографии»`, menu.some(([h, t]) => h === '#/photos' && t === 'Мои фотографии'), JSON.stringify(menu.map((m) => m[1])));
    await page.goto(BASE + '#/photos');
    await page.waitForSelector('[data-photo-form]', { timeout: 10000 });
    check(`${P} «Мои фотографии»: switch on, date = today (max today), «Спереди» picked, save disabled until a photo is chosen`,
      await page.isChecked('[data-photos-visible]') && (await page.inputValue('[data-photo-date]')) === TODAY && (await page.getAttribute('[data-photo-date]', 'max')) === TODAY
      && await page.isChecked('[data-photo-angle][value="front"]') && await page.isDisabled('[data-photo-save]'));
    check(`${P} «Сделать фото» (camera) only on a phone`, (await page.locator('#photo-camera').count() === 1) === mobile);
    await page.setInputFiles('#photo-file', { name: 'a.gif', mimeType: 'image/gif', buffer: Buffer.from('GIF89a') });
    check(`${P} a GIF is refused in Russian`, (await page.textContent('[data-photo-msg]')).includes('JPG, PNG или WebP'));
    await page.setInputFiles('#photo-file', { name: 'me.png', mimeType: 'image/png', buffer: png });
    await page.waitForSelector('.photo-upload-preview[src^="blob:"]', { timeout: 8000 });
    await page.click('.photo-angle:has(input[value="side"])');
    await page.fill('[data-photo-date]', MID);
    await page.dispatchEvent('[data-photo-date]', 'change');
    await page.click('[data-photo-save]');
    await page.waitForFunction(() => document.querySelector('[data-photo-msg]')?.textContent === 'Фото сохранено', null, { timeout: 15000 });
    const all = await calls(page);
    const up = all.filter(([k]) => k === 'storage.upload').map(([, v]) => v);
    const ins = all.filter(([k]) => k === 'progress_photos.insert').map(([, v]) => v);
    check(`${P} uploaded to the private bucket progress-photos/<me>/<random>.webp, shrunk to 1600 × 1200`,
      up.length === 1 && up[0].bucket === 'progress-photos' && /^cp1\/[0-9a-f-]{36}\.webp$/.test(up[0].path) && up[0].type === 'image/webp' && up[0].size < 3145728 && up[0].upsert === false
      && ins.length === 1 && ins[0].taken_on === MID && ins[0].angle === 'side' && ins[0].width === 1600 && ins[0].height === 1200 && ins[0].storage_path === up[0].path, JSON.stringify({ up, ins }));
    await page.waitForSelector(`[data-photo-day="${MID}"] .photo-thumb img`, { timeout: 8000 });
    const days = await page.$$eval('[data-photo-day]', (d) => d.map((x) => [x.dataset.photoDay, x.querySelector('h3')?.textContent, x.querySelector('[data-photo-caption]')?.textContent || '',
      [...x.querySelectorAll('.photo-angle-tag')].map((t) => t.textContent)]));
    check(`${P} the feed by dates, newest first; the caption = weight and girths on that date`,
      days.length === 2 && days[0][0] === MID && days[0][3].join() === 'Сбоку' && days[1][0] === OLD && days[1][2] === 'Вес 70 кг · талия 68 · бёдра 96 см'
      && days[0][2].startsWith('Вес 70 кг (') , JSON.stringify(days));
    check(`${P} photos come by signed links (private bucket)`, (await page.getAttribute(`[data-photo-day="${OLD}"] img`, 'src')).includes('/storage/v1/object/sign/progress-photos/cp1/old.webp'));
    // «до / после»
    await page.waitForSelector('.photo-compare [data-compare-mode="slider"]', { timeout: 8000 });
    check(`${P} «Сравнить до / после»: slider, before = the older date, after = the newer`,
      (await page.inputValue('[data-compare-before]')) === 'ph-old' && (await page.inputValue('[data-compare-after-select]')) !== 'ph-old'
      && (await page.textContent('.photo-compare-captions')).includes(`До: ${photoDateText(OLD)}`));
    await page.locator('[data-compare-pos]').fill('25');
    check(`${P} the slider moves the divider`, (await page.$eval('.photo-compare-slider', (el) => el.style.getPropertyValue('--pos').trim())) === '25%'
      && Math.abs((await page.$eval('.photo-compare-divider', (el) => el.getBoundingClientRect().left - el.parentElement.getBoundingClientRect().left)) / (await page.$eval('.photo-compare-frame', (el) => el.getBoundingClientRect().width)) - 0.25) < 0.02);
    await page.click('[data-compare-set-mode="side"]');
    check(`${P} «Рядом»: two photos side by side`, await page.locator('.photo-compare-side figure').count() === 2 && (await page.getAttribute('[data-compare-set-mode="side"]', 'aria-pressed')) === 'true');
    if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, `photos-client-${width}.png`), fullPage: true });
    await page.click('[data-compare-set-mode="slider"]');
    if (process.env.SHOT_DIR) await page.locator('.photo-compare').screenshot({ path: path.join(process.env.SHOT_DIR, `photos-compare-${width}.png`) });
    // the switch
    await page.click('.photo-switch');
    await page.waitForFunction(() => window.__stub.profile.photos_visible_to_trainer === false, null, { timeout: 8000 });
    check(`${P} switch off: saved, «Фото видите только вы»`, (await page.textContent('.photo-visibility')).includes('Фото видите только вы') && !(await page.isChecked('[data-photos-visible]')));
    await page.click('.photo-switch');
    await page.waitForFunction(() => window.__stub.profile.photos_visible_to_trainer === true, null, { timeout: 8000 });
    // the viewer: «Обсудить в чате», edit, delete
    const newId = ins[0] && (await page.evaluate(() => window.__stub.photos.at(-1).id));
    await page.click(`[data-photo-id="${newId}"]`);
    await page.waitForSelector('[data-photo-viewer]', { timeout: 8000 });
    check(`${P} the viewer: date · angle, «Раньше» to the older photo, «Обсудить в чате», edit, delete`,
      (await page.textContent('[data-photo-viewer] h1')) === `${photoDateText(MID)} · Сбоку` && (await page.getAttribute('[data-photo-prev]', 'href')) === '#/photos/ph-old'
      && await page.locator('[data-photo-discuss]').count() === 1 && await page.locator('[data-photo-delete]').count() === 1);
    if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, `photos-viewer-${width}.png`), fullPage: true });
    await page.click('[data-photo-edit]');
    await page.selectOption('[data-photo-edit-angle]', 'back');
    await page.click('[data-photo-edit-form] button[type="submit"]');
    await page.waitForFunction(() => document.querySelector('[data-photo-viewer] h1')?.textContent.endsWith('Сзади'), null, { timeout: 8000 });
    check(`${P} «Изменить дату или ракурс» saves the angle`, (await calls(page)).some(([k, v]) => k === 'progress_photos.update' && v.angle === 'back' && v.taken_on === MID));
    await page.click('[data-photo-discuss]');
    await page.waitForFunction(() => location.hash === '#/chat/conv-ph', null, { timeout: 8000 });
    const msg = (await calls(page)).filter(([k]) => k === 'messages.insert').map(([, v]) => v).at(-1);
    check(`${P} «Обсудить в чате»: the thread with the trainer, a message with the photo`,
      (await calls(page)).some(([k, v]) => k === 'rpc.start_direct_conversation' && v.p_other_user_id === 'tp1')
      && msg?.progress_photo_id === newId && msg?.kind === 'text' && msg?.body === `Фото прогресса: ${photoDateText(MID)} · сзади`, JSON.stringify(msg));
    await page.goto(BASE + `#/photos/${newId}`);
    await page.waitForSelector('[data-photo-delete]', { timeout: 8000 });
    await page.click('[data-photo-delete]');
    await page.waitForFunction(() => location.hash === '#/photos', null, { timeout: 8000 });
    await page.waitForSelector('[data-photo-day]', { timeout: 8000 });
    check(`${P} delete (after a confirm): the row and the object removed, back to the feed`,
      (await calls(page)).some(([k, v]) => k === 'storage.remove' && v.bucket === 'progress-photos' && v.paths[0] === up[0].path)
      && await page.locator('[data-photo-day]').count() === 1 && await page.locator('.photo-compare').count() === 0);
    check(`${P} no horizontal overflow`, !(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)));
    check(`${P} no page errors`, errors.length === 0, errors.join('; '));
    await ctx.close();
  }
  // The trainer.
  const trainerState = (over = {}) => ({ hashValid: true, storedSession: true, user: { id: 'tp1', email: 'tp1@example.com', user_metadata: {} },
    profile: { id: 'tp1', account_role: 'trainer', full_name: 'Тренер Фото', avatar_url: null },
    profiles: { cp1: { id: 'cp1', full_name: 'Мария Фото', photos_visible_to_trainer: true } },
    tables: { trainer_clients: [{ id: 'lp1', status: 'active', started_at: '2026-11-01T10:00:00Z', client: { id: 'cp1', full_name: 'Мария Фото', avatar_url: null } }] },
    photos: [{ ...oldPhoto }, { id: 'ph-new', client_id: 'cp1', taken_on: MID, angle: 'front', storage_path: 'cp1/new.webp', width: 1200, height: 1600, created_at: new Date().toISOString() }],
    photoSeen: { seen_at: `${OLD}T12:00:00Z` },
    rpc: { get_trainee_progress: { data: { client_id: 'cp1', upcoming: [], recent: [], weight: [], weeks: [], streak_weeks: 0 }, error: null },
      start_direct_conversation: { data: 'conv-tr', error: null } }, ...over });
  for (const width of [1280, 390]) {
    const { page, ctx, errors } = await open(BASE + '#/trainees/cp1', trainerState());
    await page.route('**/storage/v1/object/sign/**', (r) => r.fulfill({ contentType: 'image/png', body: tiny }));
    await page.setViewportSize({ width, height: 900 });
    const T = `PH trainer ${width}px:`;
    await page.waitForSelector('[data-photo-tile="ready"]', { timeout: 10000 });
    const order = await page.evaluate(() => { const app = document.getElementById('app').innerHTML; return [app.indexOf('data-photo-tile'), app.indexOf('Анкета')]; });
    check(`${T} the client card: «Фотографии» near the top (before «Анкета»), last photo date, count, «новое», a thumbnail`,
      order[0] > 0 && order[0] < order[1] && (await page.textContent('[data-photo-tile]')).includes(`Последнее фото: ${photoDateText(MID)} · 2 фото`)
      && await page.locator('[data-photo-tile] [data-photo-new]').count() === 1 && (await page.getAttribute('[data-photo-tile] img', 'src')).includes('cp1/new.webp'), JSON.stringify(order));
    if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, `photos-trainer-card-${width}.png`) });
    await page.click('[data-photo-tile]');
    await page.waitForSelector('.photo-feed', { timeout: 8000 });
    check(`${T} «Фотографии · Мария Фото»: the same feed and «до / после»; no upload, no switch`,
      (await page.textContent('#app h1')).includes('Фотографии · Мария Фото') && await page.locator('[data-photo-day]').count() === 2
      && await page.locator('.photo-compare').count() === 1 && await page.locator('[data-photo-form], [data-photos-visible]').count() === 0);
    await page.waitForFunction(() => window.__stub.calls.some(([k]) => k === 'progress_photo_seen.upsert'), null, { timeout: 8000 });
    check(`${T} opening the feed marks the photos seen`, (await calls(page)).some(([k, v]) => k === 'progress_photo_seen.upsert' && v.client_id === 'cp1' && v.trainer_id === 'tp1'));
    if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, `photos-trainer-feed-${width}.png`), fullPage: true });
    await page.click('[data-photo-id="ph-new"]');
    await page.waitForSelector('[data-photo-viewer]', { timeout: 8000 });
    check(`${T} the viewer: «Обсудить в чате», no edit / delete, back to the client's photos`,
      await page.locator('[data-photo-discuss]').count() === 1 && await page.locator('[data-photo-delete], [data-photo-edit]').count() === 0
      && (await page.getAttribute('[data-photo-viewer] a.btnlink', 'href')) === '#/trainees/cp1/photos');
    await page.click('[data-photo-discuss]');
    await page.waitForFunction(() => location.hash === '#/chat/conv-tr', null, { timeout: 8000 });
    check(`${T} «Обсудить в чате» opens the thread with the client`, (await calls(page)).some(([k, v]) => k === 'rpc.start_direct_conversation' && v.p_other_user_id === 'cp1')
      && (await calls(page)).some(([k, v]) => k === 'messages.insert' && v.progress_photo_id === 'ph-new'));
    check(`${T} no page errors`, errors.length === 0, errors.join('; '));
    await ctx.close();
  }
  {
    const { page, ctx, errors } = await open(BASE + '#/trainees/cp1', trainerState({ profiles: { cp1: { id: 'cp1', full_name: 'Мария Фото', photos_visible_to_trainer: false } }, photos: [] }));
    await page.waitForSelector('[data-photo-tile="hidden"]', { timeout: 10000 });
    check('PH trainer: the client hid the photos — «Клиент скрыл фото прогресса», no link', (await page.textContent('[data-photo-tile]')).includes('скрыл') && await page.locator('a[data-photo-tile]').count() === 0);
    await page.goto(BASE + '#/trainees/cp1/photos');
    await page.waitForFunction(() => document.getElementById('app')?.textContent.includes('Клиент скрыл фото прогресса от тренера'), null, { timeout: 8000 });
    check('PH trainer: the photo page says the client hid them', true);
    check('PH trainer hidden: no page errors', errors.length === 0, errors.join('; '));
    await ctx.close();
  }
  // The flag hides the section.
  {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('https://esm.sh/**', (r) => r.fulfill({ contentType: 'text/javascript', body: stub }));
    await page.route('**/js/features.js', (r) => r.fulfill({ contentType: 'text/javascript', body: 'window.DBA_FEATURES = Object.freeze({ foodCatalogue: false, avatarUpload: true, progressPhotos: false });' }));
    await page.addInitScript((st) => { window.__stub = st; }, clientState());
    await page.goto(BASE + '#/client');
    await page.waitForSelector('.client-head', { timeout: 10000 });
    await page.waitForTimeout(300);
    check('PH flag progressPhotos=false: no reminder, no «Мои фотографии» in the menu, no photo requests',
      await page.locator('[data-photo-reminder]').count() === 0 && !(await page.$$eval('#nav a', (a) => a.some((x) => x.getAttribute('href') === '#/photos')))
      && !(await calls(page)).some(([k]) => String(k).startsWith('progress_photo')));
    check('PH flag off: no page errors', errors.length === 0, errors.join('; '));
    await ctx.close();
  }
}
// PK. Раунд 3, этап 2 — M16 пакеты (флаг payments) и M17 напоминания (флаг reminders).
{
  const today = new Date();
  const day = (d) => { const x = new Date(today.getFullYear(), today.getMonth(), today.getDate() + d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
  const pkg = { id: 'pk1', trainer_id: 'tk1', client_id: 'ck1', title: 'Пакет 8 тренировок', sessions_total: 8, sessions_used: 7,
    starts_on: day(-20), ends_on: day(30), paid_at: null, note: 'Наличными', status: 'active', closed_at: null, created_at: '2026-12-01T10:00:00Z' };
  const links = [{ id: 'lk1', status: 'active', started_at: '2026-12-14T10:00:00Z', client: { id: 'ck1', full_name: 'Анна' } }];
  const session = { id: 'sk1', title: 'Ноги', scheduled_on: day(1), scheduled_at: null, status: 'planned', client_id: 'ck1', trainer_id: 'tk1', source: 'trainer',
    session_exercises: [{ id: 'sek1', exercise_id: 'ex1', name: 'Присед', position: 1, notes: null, session_sets: [{ set_number: 1, target_reps: 10, target_weight_kg: '40.00', reps: null, weight_kg: null, is_completed: false }] }] };
  const progress = { data: { client_id: 'ck1', upcoming: [{ id: 'sk1', title: 'Ноги', scheduled_on: day(1), status: 'planned' }], recent: [], weight: [], weeks: [], streak_weeks: 0 }, error: null };
  const user = { id: 'tk1', email: 'tk1@example.com', user_metadata: {} };
  const trainerProfile = { id: 'tk1', account_role: 'trainer', full_name: 'Тренер К', trainer_verified_at: '2026-12-01T00:00:00Z' };
  for (const width of [1280, 390]) {
    const { page, ctx, errors } = await open(BASE + '#/trainees', { hashValid: true, user, storedSession: true, profile: trainerProfile,
      sessions: { sk1: structuredClone(session) },
      tables: { trainer_clients: links, client_packages: [pkg], trainer_reminder_settings: { day_before: true, hour_before: true, email: true } },
      rpc: { get_trainee_progress: progress, set_package_paid: { data: { ...pkg, paid_at: '2026-12-20T10:00:00Z' }, error: null },
        adjust_package_sessions: { data: pkg, error: null }, set_session_time: { data: null, error: null },
        set_reminder_settings: { data: { trainer_id: 'tk1', day_before: true, hour_before: false, email: true }, error: null } } });
    await page.setViewportSize({ width, height: 900 });
    await page.locator('[data-pkg-level]').first().waitFor({ timeout: 8000 });
    check(`PK ${width}px list: «Пакет заканчивается» + «не оплачен» next to the client`,
      (await page.textContent('.trainee-link')).includes('Пакет заканчивается') && await page.locator('.trainee-link [data-pkg-unpaid]').count() === 1);
    await page.goto(BASE + '#/trainees/ck1');
    await page.locator('[data-pkg-block][data-pkg-id="pk1"]').waitFor({ timeout: 8000 });
    const block = await page.textContent('[data-pkg-block]');
    check(`PK ${width}px card: remaining 1 of 8, the warning, not paid`, block.includes('Осталось 1 из 8') && await page.locator('[data-pkg-warning="ending"]').count() === 1
      && block.includes('Не оплачен'), block.slice(0, 200));
    check(`PK ${width}px card: no horizontal overflow`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, `package-card-${width}.png`), fullPage: true });
    await page.click('[data-pkg-action="paid"]');
    await page.waitForFunction(() => window.__stub.calls.some(([k, a]) => k === 'rpc.set_package_paid' && a.p_id === 'pk1' && a.p_paid === true), null, { timeout: 8000 });
    check(`PK ${width}px: «Отметить оплату» calls set_package_paid(pk1, true)`, true);
    await page.locator('[data-pkg-action="plus"]:not([disabled])').waitFor({ timeout: 8000 });
    await page.click('[data-pkg-action="plus"]');
    await page.waitForFunction(() => window.__stub.calls.some(([k, a]) => k === 'rpc.adjust_package_sessions' && a.p_delta === 1), null, { timeout: 8000 });
    check(`PK ${width}px: «+ занятие» calls adjust_package_sessions(+1)`, true);
    // the workout's start time
    await page.goto(BASE + '#/trainees/ck1/sessions/sk1');
    await page.locator('form[data-session-time-form]').waitFor({ timeout: 8000 });
    await page.fill('#session-time', '18:30');
    await page.evaluate(() => render());
    check(`PK ${width}px: a redraw keeps the typed time`, await page.inputValue('#session-time') === '18:30');
    await page.click('form[data-session-time-form] button[type="submit"]');
    const sent = await page.waitForFunction(() => window.__stub.calls.find(([k]) => k === 'rpc.set_session_time')?.[1], null, { timeout: 8000 }).then((h) => h.jsonValue());
    const want = (() => { const [y, m, d] = session.scheduled_on.split('-').map(Number); return new Date(y, m - 1, d, 18, 30).toISOString(); })();
    check(`PK ${width}px: «Сохранить время» sends the local 18:30 as an instant`, sent.p_session_id === 'sk1' && sent.p_starts_at === want, JSON.stringify(sent));
    await page.locator('[data-session-time-clear]').waitFor({ timeout: 8000 });
    check(`PK ${width}px: the saved time stays in the form`, await page.inputValue('#session-time') === '18:30');
    // the reminder settings card
    await page.goto(BASE + '#/trainer');
    await page.locator('form[data-reminder-form]').waitFor({ timeout: 8000 });
    check(`PK ${width}px: «Напоминания клиентам» — on, the saved boxes`, await page.locator('[data-reminder-status="on"]').count() === 1
      && await page.isChecked('#rem-day') && await page.isChecked('#rem-hour') && await page.isChecked('#rem-email'));
    await page.uncheck('#rem-hour');
    await page.evaluate(() => render());
    check(`PK ${width}px: a redraw keeps the unticked box`, !(await page.isChecked('#rem-hour')) && await page.isChecked('#rem-day'));
    await page.click('form[data-reminder-form] button[type="submit"]');
    await page.waitForFunction(() => window.__stub.calls.some(([k, a]) => k === 'rpc.set_reminder_settings' && a.p_day_before === true && a.p_hour_before === false && a.p_email === true), null, { timeout: 8000 });
    check(`PK ${width}px: «Сохранить» calls set_reminder_settings(true, false, true)`, true);
    check(`PK ${width}px trainer: no page errors`, errors.length === 0, errors.join('; '));
    await ctx.close();
  }
  {
    // no package yet: «＋ Новый пакет» → the form → create_client_package
    const { page, ctx, errors } = await open(BASE + '#/trainees/ck1', { hashValid: true, user, storedSession: true, profile: trainerProfile,
      tables: { trainer_clients: links, client_packages: [] },
      rpc: { get_trainee_progress: progress, create_client_package: { data: pkg, error: null } } });
    await page.locator('[data-pkg-none]').waitFor({ timeout: 8000 });
    await page.click('[data-pkg-action="new"]');
    await page.locator('form[data-pkg-form="new"]').waitFor({ timeout: 8000 });
    await page.fill('#pkg-title', '   ');
    await page.click('form[data-pkg-form] button[type="submit"]');
    await page.locator('.pkg-message').waitFor({ timeout: 8000 });
    check('PK new: a blank title is explained, nothing is sent', (await page.textContent('.pkg-message')).includes('название')
      && !(await calls(page)).some(([k]) => k === 'rpc.create_client_package'));
    await page.fill('#pkg-title', 'Пакет 12');
    await page.fill('#pkg-total', '12');
    await page.fill('#pkg-end', day(60));
    await page.check('#pkg-paid');
    await page.evaluate(() => render()); // a background reload redraws the screen while the form is open
    check('PK new: a redraw keeps what the trainer typed', await page.inputValue('#pkg-title') === 'Пакет 12' && await page.inputValue('#pkg-total') === '12'
      && await page.inputValue('#pkg-end') === day(60) && await page.isChecked('#pkg-paid'));
    await page.click('form[data-pkg-form] button[type="submit"]');
    const args = await page.waitForFunction(() => window.__stub.calls.find(([k]) => k === 'rpc.create_client_package')?.[1], null, { timeout: 8000 }).then((h) => h.jsonValue());
    check('PK new: «Создать пакет» sends client, title, 12 sessions, end date, paid', args.p_client_id === 'ck1' && args.p_title === 'Пакет 12'
      && args.p_sessions_total === 12 && args.p_ends_on === day(60) && args.p_paid === true && args.p_starts_on === day(0), JSON.stringify(args));
    check('PK new: no page errors', errors.length === 0, errors.join('; '));
    await ctx.close();
  }
  {
    // the client: «Мой пакет», read only; the time on the workout
    const cuser = { id: 'ck1', email: 'ck1@example.com', user_metadata: { account_role: 'client' } };
    const at = (() => { const [y, m, d] = session.scheduled_on.split('-').map(Number); return new Date(y, m - 1, d, 7, 15).toISOString(); })();
    const { page, ctx, errors } = await open(BASE + '#/client', { hashValid: true, user: cuser, storedSession: true,
      profile: { id: 'ck1', account_role: 'client', full_name: 'Анна', timezone: 'UTC' },
      sessions: { sk1: { ...structuredClone(session), scheduled_at: at } },
      tables: { trainer_clients: [{ id: 'lk1', started_at: '2026-12-14T10:00:00Z', trainer: { id: 'tk1', full_name: 'Тренер К', avatar_url: null } }],
        client_packages: [{ ...pkg, paid_at: '2026-12-02T10:00:00Z', sessions_used: 8 }] },
      rpc: { get_trainee_progress: progress, get_last_exercise_fact: { data: null, error: null } } });
    await page.locator('[data-pkg-block]').waitFor({ timeout: 8000 });
    const mine = await page.textContent('[data-pkg-block]');
    check('PK client: «Мой пакет» — закончился, paid, no trainer actions', mine.includes('Мой пакет') && await page.locator('[data-pkg-warning="over"]').count() === 1
      && await page.locator('[data-pkg-action]').count() === 0, mine.slice(0, 160));
    const tz = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
    if (tz !== 'UTC') {
      await page.waitForFunction(() => window.__stub.calls.some(([k, a]) => k === 'profiles.update' && a.timezone), null, { timeout: 8000 });
      check('PK client: the browser time zone is saved to the profile', true);
    }
    await page.goto(BASE + '#/client/sessions/sk1');
    await page.locator('[data-session-time]').waitFor({ timeout: 8000 });
    check('PK client: the workout shows «Начало в 07:15», no time form', (await page.textContent('[data-session-time]')).includes('07:15')
      && await page.locator('form[data-session-time-form]').count() === 0);
    check('PK client: no page errors', errors.length === 0, errors.join('; '));
    await ctx.close();
  }
  {
    // flags off: no package UI, no reminder card, no time form
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('https://esm.sh/**', (r) => r.fulfill({ contentType: 'text/javascript', body: stub }));
    await page.route('**/js/features.js', (r) => r.fulfill({ contentType: 'text/javascript', body: 'window.DBA_FEATURES = Object.freeze({ foodCatalogue: false, avatarUpload: true, progressPhotos: true, trainerVerification: true, inviteHardening: true, payments: false, reminders: false });' }));
    await page.addInitScript((st) => { window.__stub = st; }, { hashValid: true, user, storedSession: true, profile: trainerProfile,
      sessions: { sk1: structuredClone(session) }, tables: { trainer_clients: links, client_packages: [pkg] }, rpc: { get_trainee_progress: progress } });
    await page.goto(BASE + '#/trainees/ck1');
    await page.getByRole('heading', { name: /Карточка клиента/ }).waitFor({ timeout: 8000 });
    await page.waitForTimeout(500);
    check('PK flags off: no «Пакет» block', await page.locator('[data-pkg-block]').count() === 0);
    await page.goto(BASE + '#/trainees/ck1/sessions/sk1');
    await page.waitForSelector('.session-detail', { timeout: 8000 });
    check('PK flags off: no time form', await page.locator('form[data-session-time-form]').count() === 0);
    await page.goto(BASE + '#/trainer');
    await page.waitForTimeout(500);
    check('PK flags off: no reminder card', await page.locator('[data-reminder-card]').count() === 0);
    check('PK flags off: no page errors', errors.length === 0, errors.join('; '));
    await ctx.close();
  }
}

// RP. Раунд 3, этап 3 — M18 «Отчёт о прогрессе» (флаг progressReports): экран, разделы, печать, журнал.
{
  const user = { id: 'tr1', email: 'tr1@example.com', user_metadata: {} };
  const trainerProfile = { id: 'tr1', account_role: 'trainer', full_name: 'Тренер Р', trainer_verified_at: '2026-12-01T00:00:00Z' };
  const links = [{ id: 'lr1', status: 'active', started_at: '2026-11-01T10:00:00Z', client: { id: 'cr1', full_name: 'Анна' } }];
  const progress = { data: { client_id: 'cr1', upcoming: [], recent: [], weight: [], weeks: [], streak_weeks: 0 }, error: null };
  const report = { client: { id: 'cr1', full_name: 'Анна' }, trainer: { id: 'tr1', full_name: 'Тренер Р' },
    period: { from: '2026-11-24', to: '2026-12-21' }, generated_at: '2026-12-21T10:00:00Z',
    summary: { planned: 3, completed: 2, skipped: 1, adherence_pct: 67, tonnage_kg: 2350, weight_start: 70, weight_end: 67.5, weight_delta: -2.5 },
    weight: [{ measured_at: '2026-11-25T08:00:00Z', weight_kg: 70 }, { measured_at: '2026-12-20T08:00:00Z', weight_kg: 67.5 }],
    exercises: [{ name: 'Присед', times: 2, first: { on: '2026-11-26', sets: 3, top_weight: 50, top_reps: 8, plan_weight: 50 },
      last: { on: '2026-12-19', sets: 3, top_weight: 62.5, top_reps: 6, plan_weight: 60 }, best: { on: '2026-12-19', weight: 62.5, reps: 6 } }],
    weeks: [{ week_start: '2026-11-23', planned: 1, completed: 1, tonnage_kg: 1000 }, { week_start: '2026-12-14', planned: 2, completed: 1, tonnage_kg: 1350 }],
    photos: { count: 2, first: { id: 'ph1', taken_on: '2026-11-25', angle: 'front', storage_path: 'cr1/a.jpg' }, last: { id: 'ph2', taken_on: '2026-12-20', angle: 'front', storage_path: 'cr1/b.jpg' } },
    photos_hidden: false, package: null };
  const printSpy = () => { window.__printed = 0; window.print = () => { window.__printed++; }; };
  for (const width of [1280, 390]) {
    const { page, ctx, errors } = await open(BASE + '#/trainees/cr1', { hashValid: true, user, storedSession: true, profile: trainerProfile,
      tables: { trainer_clients: links, client_packages: [] },
      rpc: { get_trainee_progress: progress, get_progress_report: { data: report, error: null }, log_report_export: { data: 'ex1', error: null } } });
    await page.addInitScript(printSpy);
    await page.setViewportSize({ width, height: 900 });
    await page.locator('[data-report-link]').waitFor({ timeout: 8000 });
    check(`RP ${width}px card: «Отчёт о прогрессе» link`, await page.getAttribute('[data-report-link]', 'href') === '#/trainees/cr1/report');
    await page.click('[data-report-link]');
    await page.locator('[data-report-sheet]').waitFor({ timeout: 8000 });
    await page.evaluate(printSpy);
    const first = (await calls(page)).find(([k]) => k === 'rpc.get_progress_report')?.[1] || {};
    check(`RP ${width}px: default request — 4 weeks, no photos, no package`, first.p_client_id === 'cr1' && first.p_photos === false && first.p_package === false
      && (Date.parse(first.p_to) - Date.parse(first.p_from)) / 864e5 === 27, JSON.stringify(first));
    check(`RP ${width}px sheet: client, done 2 of 3, weight −2,5 кг`, (await page.textContent('[data-report-client]')) === 'Анна'
      && (await page.textContent('[data-report-done]')) === '2' && (await page.textContent('[data-report-delta]')).includes('−2,5'));
    check(`RP ${width}px sheet: default sections, no photos / package`, await page.locator('[data-report-sec="exercises"] [data-report-exercise]').count() === 1
      && await page.locator('[data-report-sec="weeks"]').count() === 1 && await page.locator('[data-report-sec="photos"]').count() === 0
      && await page.locator('[data-report-sec="package"]').count() === 0 && !(await page.isChecked('input[name="sec-photos"]')));
    check(`RP ${width}px: no horizontal overflow`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, `report-${width}.png`), fullPage: true });
    // unticking a section hides it at once; ticking photos asks the server again with p_photos
    await page.uncheck('input[name="sec-weeks"]');
    await page.locator('[data-report-sec="weeks"]').waitFor({ state: 'detached', timeout: 8000 });
    check(`RP ${width}px: «Недели» unticked → hidden`, true);
    await page.check('input[name="sec-photos"]');
    await page.waitForFunction(() => window.__stub.calls.some(([k, a]) => k === 'rpc.get_progress_report' && a.p_photos === true), null, { timeout: 8000 });
    await page.locator('[data-report-photo="ph1"]').waitFor({ timeout: 8000 });
    check(`RP ${width}px: photos ticked → p_photos=true, «до / после» shown`, await page.locator('[data-report-photo]').count() === 2 && await page.isChecked('input[name="sec-photos"]'));
    await page.evaluate(() => render());
    check(`RP ${width}px: a redraw keeps the ticks`, await page.isChecked('input[name="sec-photos"]') && !(await page.isChecked('input[name="sec-weeks"]')));
    // print: journal first, then window.print
    await page.click('[data-report-print]');
    const logged = await page.waitForFunction(() => window.__stub.calls.find(([k]) => k === 'rpc.log_report_export')?.[1], null, { timeout: 8000 }).then((h) => h.jsonValue());
    check(`RP ${width}px: «Печать» logs client, period and the shown sections`, logged.p_client_id === 'cr1' && logged.p_from === '2026-11-24' && logged.p_to === '2026-12-21'
      && JSON.stringify(logged.p_sections) === JSON.stringify(['summary', 'weight', 'exercises', 'photos']), JSON.stringify(logged));
    await page.waitForFunction(() => window.__printed === 1, null, { timeout: 8000 });
    check(`RP ${width}px: then window.print(), the journal message`, (await page.textContent('.report-message')).includes('журнал'));
    // «Скачать PDF»: a real file built in the browser (vendored pdf-lib + PT Sans), journal entry
    const [download] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.click('[data-report-download]')]);
    const file = await readFile(await download.path());
    check(`RP ${width}px: «Скачать PDF» saves «${download.suggestedFilename()}», a real PDF`, file.subarray(0, 5).toString() === '%PDF-' && file.length > 10000
      && download.suggestedFilename() === 'DBA-otchet-Anna-2026-11-24-2026-12-21.pdf', `${file.length} bytes`);
    await page.waitForFunction(() => window.__stub.calls.filter(([k]) => k === 'rpc.log_report_export').length === 2, null, { timeout: 8000 });
    check(`RP ${width}px: the download is in the journal too, «PDF скачан»`, (await page.textContent('.report-message')).includes('PDF скачан'));
    if (width === 1280 && process.env.SHOT_DIR) await import('node:fs/promises').then((fs) => fs.writeFile(path.join(process.env.SHOT_DIR, 'report-stub.pdf'), file));
    // print layout: only the sheet
    await page.emulateMedia({ media: 'print' });
    check(`RP ${width}px print: only the sheet is visible`, await page.isVisible('[data-report-sheet]') && !(await page.isVisible('form[data-report-form]'))
      && !(await page.isVisible('#dba-drawer')) && !(await page.isVisible('.report-back')));
    await page.emulateMedia({ media: 'screen' });
    // custom dates: a wrong period is explained, nothing is sent
    const before = (await calls(page)).filter(([k]) => k === 'rpc.get_progress_report').length;
    await page.selectOption('#report-preset', 'custom');
    await page.locator('#report-from').waitFor({ timeout: 8000 });
    await page.fill('#report-from', '2026-12-21');
    await page.fill('#report-to', '2026-12-01');
    await page.click('form[data-report-form] button[type="submit"]');
    await page.locator('.report-message').waitFor({ timeout: 8000 });
    check(`RP ${width}px: end before start is explained, nothing sent`, (await page.textContent('.report-message')).includes('раньше')
      && (await calls(page)).filter(([k]) => k === 'rpc.get_progress_report').length === before);
    check(`RP ${width}px trainer: no page errors`, errors.length === 0, errors.join('; '));
    await ctx.close();
  }
  {
    // the client: own report from «Мои тренировки»; a refused report shows the reason
    const cuser = { id: 'cr1', email: 'cr1@example.com', user_metadata: { account_role: 'client' } };
    const { page, ctx, errors } = await open(BASE + '#/client', { hashValid: true, user: cuser, storedSession: true,
      profile: { id: 'cr1', account_role: 'client', full_name: 'Анна', timezone: 'UTC' },
      tables: { trainer_clients: [{ id: 'lr1', started_at: '2026-11-01T10:00:00Z', trainer: { id: 'tr1', full_name: 'Тренер Р', avatar_url: null } }], client_packages: [],
        report_exports: [{ id: 'ex1', generated_by: 'tr1', generated_by_name: 'Тренер Р', period_from: '2026-11-24', period_to: '2026-12-21', sections: ['summary', 'photos'], created_at: '2026-12-21T09:00:00Z' }] },
      rpc: { get_trainee_progress: { data: { ...progress.data, client_id: 'cr1', weight: [{ measured_at: '2026-12-20T08:00:00Z', weight_kg: 67.5 }] }, error: null },
        get_progress_report: { data: report, error: null } } });
    await page.locator('[data-report-link]').waitFor({ timeout: 8000 });
    await page.click('[data-report-link]');
    await page.locator('[data-report-sheet]').waitFor({ timeout: 8000 });
    const args = (await calls(page)).find(([k]) => k === 'rpc.get_progress_report')?.[1] || {};
    check('RP client: «Мой отчёт о прогрессе» for themself', args.p_client_id === 'cr1' && (await page.textContent('h1')).includes('Мой отчёт'));
    await page.locator('[data-report-journal] [data-report-exports]').waitFor({ timeout: 8000 });
    check('RP client: «Кто выгружал мои отчёты» — the trainer, the period, «Фото»', (await page.textContent('[data-report-journal]')).includes('Тренер Р')
      && (await page.textContent('[data-report-journal]')).includes('Фото «до / после»'));
    await page.emulateMedia({ media: 'print' });
    check('RP client print: the journal is not printed', !(await page.isVisible('[data-report-journal]')) && await page.isVisible('[data-report-sheet]'));
    await page.emulateMedia({ media: 'screen' });
    await page.evaluate(() => { window.__stub.rpc.get_progress_report = { data: null, error: { code: '42501', message: 'only the client or their active trainer' } }; });
    await page.click('form[data-report-form] button[type="submit"]');
    await page.locator('[data-report-error]').waitFor({ timeout: 8000 });
    check('RP client: a refusal is explained', (await page.textContent('[data-report-error]')).includes('активному тренеру'));
    check('RP client: no page errors', errors.length === 0, errors.join('; '));
    await ctx.close();
  }
  {
    // flag off: no link, the route says the section is unavailable, nothing is asked
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const features = (await readFile(path.join(root, 'js/features.js'), 'utf8')).replace('progressReports: true', 'progressReports: false');
    await page.route('https://esm.sh/**', (r) => r.fulfill({ contentType: 'text/javascript', body: stub }));
    await page.route('**/js/features.js', (r) => r.fulfill({ contentType: 'text/javascript', body: features }));
    await page.addInitScript((st) => { window.__stub = st; }, { hashValid: true, user, storedSession: true, profile: trainerProfile,
      tables: { trainer_clients: links, client_packages: [] }, rpc: { get_trainee_progress: progress, get_progress_report: { data: report, error: null } } });
    await page.goto(BASE + '#/trainees/cr1');
    await page.getByRole('heading', { name: /Карточка клиента/ }).waitFor({ timeout: 8000 });
    await page.waitForTimeout(500);
    check('RP flag off: no «Отчёт о прогрессе» link', await page.locator('[data-report-link]').count() === 0);
    await page.goto(BASE + '#/trainees/cr1/report');
    await page.waitForTimeout(500);
    check('RP flag off: the route shows «недоступен», no request', (await page.textContent('#app')).includes('недоступен')
      && !(await calls(page)).some(([k]) => k === 'rpc.get_progress_report'));
    check('RP flag off: no page errors', errors.length === 0, errors.join('; '));
    await ctx.close();
  }
}
// SV. Раунд 3, этап 1 (security review 2026-12-20): a new (v2) invitation opened without a session
// asks for e-mail + name (password only for an existing account) and answers «Проверьте почту»;
// an unverified trainer sees «Аккаунт тренера на проверке» instead of «Пригласить клиента»;
// a platform admin gets «Проверка тренеров» and approves a trainer.
{
  for (const width of [1280, 390]) {
    const { page, ctx, errors } = await open(`${BASE}?invite=${TOKEN}`, { hashValid: true, user: null, profile: null,
      functions: { token: { data: { status: 'check_email', email_sent: true, throttled: false }, error: null } } });
    await page.setViewportSize({ width, height: 900 });
    await page.getByRole('heading', { name: 'Приглашение от тренера' }).waitFor({ timeout: 8000 });
    const pwRequired = await page.$eval('#invite-password', (i) => i.required);
    check(`SV ${width}px: no-account form — e-mail, name, password not required`,
      await page.locator('#invite-email').isVisible() && await page.locator('#invite-name').isVisible() && !pwRequired);
    await page.fill('#invite-email', 'anna@example.com');
    await page.fill('#invite-name', 'Анна');
    await page.click('#invite-accept');
    await page.locator('[data-invite-check-email="sent"]').waitFor({ timeout: 8000 });
    const body = (await calls(page)).find(([k, n]) => k === 'invoke' && n === 'accept-invite')?.[2] || {};
    check(`SV ${width}px: «Проверьте почту» with the address, nothing accepted yet`,
      (await page.textContent('[data-invite-check-email]')).includes('anna@example.com') && body.token === TOKEN && !body.password
      && page.url().includes('?invite=' + TOKEN));
    check(`SV ${width}px: no horizontal overflow`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    check(`SV ${width}px invite: no page errors`, errors.length === 0, errors.join('; '));
    await ctx.close();
  }
  {
    const user = { id: 'tv1', email: 'new-trainer@example.com', email_confirmed_at: '2026-12-20T10:00:00Z', user_metadata: { account_role: 'trainer', registration_completed_at: 'x' } };
    const { page, ctx, errors } = await open(BASE + '#/trainees', { hashValid: true, user, storedSession: true,
      profile: { id: 'tv1', account_role: 'trainer', full_name: 'Новый Тренер', trainer_verified_at: null } });
    await page.locator('[data-trainer-pending]').waitFor({ timeout: 8000 });
    check('SV unverified trainer: «Аккаунт тренера на проверке», no invite form', await page.locator('#ci-submit').count() === 0
      && (await page.textContent('[data-trainer-pending]')).includes('на проверке'));
    check('SV unverified trainer: no «Проверка тренеров» in the menu', !(await page.$$eval('#nav a', (a) => a.some((x) => x.getAttribute('href') === '#/admin/trainers'))));
    check('SV unverified trainer: no page errors', errors.length === 0, errors.join('; '));
    await ctx.close();
  }
  {
    const user = { id: 'ta1', email: 'admin@example.com', email_confirmed_at: '2026-12-20T10:00:00Z', user_metadata: { account_role: 'trainer', registration_completed_at: 'x' } };
    const rows = [
      { trainer_id: 'tp1', full_name: 'Ожидающий Тренер', email: 'wait@example.com', created_at: '2026-12-20T09:00:00Z', verified_at: null },
      { trainer_id: 'tok', full_name: 'Давний Тренер', email: 'old@example.com', created_at: '2026-12-01T09:00:00Z', verified_at: '2026-12-02T09:00:00Z' },
    ];
    const { page, ctx, errors } = await open(BASE + '#/trainees', { hashValid: true, user, storedSession: true,
      profile: { id: 'ta1', account_role: 'trainer', full_name: 'Админ', trainer_verified_at: '2026-12-01T00:00:00Z' },
      rpc: { is_platform_admin: { data: true, error: null }, list_trainer_verifications: { data: rows, error: null }, set_trainer_verified: { data: '2026-12-20T12:00:00Z', error: null } } });
    await page.locator('#ci-submit').waitFor({ timeout: 8000 });
    check('SV verified trainer: the invite form is there', true);
    await page.waitForFunction(() => [...document.querySelectorAll('#nav a')].some((a) => a.getAttribute('href') === '#/admin/trainers'), null, { timeout: 8000 });
    check('SV platform admin: «Проверка тренеров» in the menu', true);
    await page.goto(BASE + '#/admin/trainers');
    await page.locator('[data-verify-row="tp1"]').waitFor({ timeout: 8000 });
    check('SV admin page: one pending (name + e-mail), one verified', (await page.textContent('[data-verify-pending-count]')).trim() === '1'
      && (await page.textContent('[data-verify-row="tp1"]')).includes('wait@example.com'));
    await page.click('[data-verify-trainer="tp1"]');
    await page.waitForFunction(() => window.__stub.calls.some(([k, a]) => k === 'rpc.set_trainer_verified' && a.p_trainer_id === 'tp1' && a.p_verified === true), null, { timeout: 8000 });
    check('SV admin: «Подтвердить» calls set_trainer_verified(tp1, true)', true);
    check('SV admin: no page errors', errors.length === 0, errors.join('; '));
    await ctx.close();
  }
  // CV. DBA-M19-1: the platform admin verifies clubs (flag clubMode); tabs between the two admin pages.
  const cvUser = { id: 'ta1', email: 'admin@example.com', email_confirmed_at: '2026-12-20T10:00:00Z', user_metadata: { account_role: 'trainer', registration_completed_at: 'x' } };
  const cvState = { hashValid: true, user: cvUser, storedSession: true,
    profile: { id: 'ta1', account_role: 'trainer', full_name: 'Админ', trainer_verified_at: '2026-12-01T00:00:00Z' },
    rpc: { is_platform_admin: { data: true, error: null }, list_trainer_verifications: { data: [], error: null },
      list_club_verifications: { data: [
        { club_id: 'cp1', name: 'Новый <Клуб>', city: 'Казань', owner_id: 'o1', owner_name: 'Ольга Клубная', owner_email: 'club@example.com', created_at: '2026-12-20T09:00:00Z', verified_at: null, is_active: true },
        { club_id: 'cok', name: 'Давний Клуб', city: null, owner_id: 'o2', owner_name: 'Олег', owner_email: 'old-club@example.com', created_at: '2026-12-01T09:00:00Z', verified_at: '2026-12-02T09:00:00Z', is_active: true },
      ], error: null },
      set_club_verified: { data: '2026-12-21T12:00:00Z', error: null } } };
  {
    const { page, ctx, errors } = await open(BASE + '#/trainees', cvState);
    await page.waitForFunction(() => [...document.querySelectorAll('#nav a')].some((a) => a.getAttribute('href') === '#/admin/clubs'), null, { timeout: 8000 });
    check('CV platform admin: «Проверка клубов» in the menu', true);
    await page.goto(BASE + '#/admin/trainers');
    await page.locator('.admin-tabs').waitFor({ timeout: 8000 });
    check('CV trainers page: tabs, «Тренеры» current', (await page.getAttribute('.admin-tabs a[aria-current="page"]', 'href')) === '#/admin/trainers');
    await page.click('.admin-tabs a[href="#/admin/clubs"]');
    await page.locator('[data-verify-club-row="cp1"]').waitFor({ timeout: 8000 });
    check('CV clubs page: heading and one pending club', (await page.textContent('#app h1')).trim() === 'Проверка клубов'
      && (await page.textContent('[data-verify-club-pending-count]')).trim() === '1');
    const row = await page.textContent('[data-verify-club-row="cp1"]');
    check('CV clubs page: name escaped, city, owner name + e-mail', row.includes('Новый <Клуб>') && row.includes('Казань') && row.includes('Ольга Клубная') && row.includes('club@example.com'));
    check('CV clubs page: the verified club offers «Отозвать»', (await page.textContent('[data-verify-club="cok"]')).trim() === 'Отозвать');
    await page.click('[data-verify-club="cp1"]');
    await page.waitForFunction(() => window.__stub.calls.some(([k, a]) => k === 'rpc.set_club_verified' && a.p_club_id === 'cp1' && a.p_verified === true), null, { timeout: 8000 });
    check('CV admin: «Подтвердить» calls set_club_verified(cp1, true)', true);
    await page.waitForFunction(() => window.__stub.calls.filter(([k]) => k === 'rpc.list_club_verifications').length >= 2, null, { timeout: 8000 });
    check('CV admin: the list is reloaded after the change', true);
    check('CV admin: no page errors', errors.length === 0, errors.join('; '));
    await ctx.close();
  }
  {
    // not a platform admin: no menu item, the page says so, the list is not asked for
    const { page, ctx, errors } = await open(BASE + '#/admin/clubs', { ...cvState, rpc: { ...cvState.rpc, is_platform_admin: { data: false, error: null } } });
    await page.getByText('Раздел доступен администратору платформы').waitFor({ timeout: 8000 });
    check('CV non-admin: the page refuses', true);
    check('CV non-admin: no menu item, no list call', !(await page.$$eval('#nav a', (a) => a.some((x) => x.getAttribute('href') === '#/admin/clubs')))
      && !(await calls(page)).some(([k]) => k === 'rpc.list_club_verifications'));
    check('CV non-admin: no page errors', errors.length === 0, errors.join('; '));
    await ctx.close();
  }
  {
    // flag clubMode off: no menu item, no tabs on the trainers page, the route is «not found», nothing is asked
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const features = (await readFile(path.join(root, 'js/features.js'), 'utf8')).replace('clubMode: true', 'clubMode: false');
    await page.route('https://esm.sh/**', (r) => r.fulfill({ contentType: 'text/javascript', body: stub }));
    await page.route('**/js/features.js', (r) => r.fulfill({ contentType: 'text/javascript', body: features }));
    await page.addInitScript((st) => { window.__stub = st; }, cvState);
    await page.goto(BASE + '#/admin/trainers');
    await page.getByRole('heading', { name: 'Проверка тренеров' }).waitFor({ timeout: 8000 });
    await page.waitForFunction(() => [...document.querySelectorAll('#nav a')].some((a) => a.getAttribute('href') === '#/admin/trainers'), null, { timeout: 8000 });
    check('CV flag off: no tabs, no «Проверка клубов» in the menu', await page.locator('.admin-tabs').count() === 0
      && !(await page.$$eval('#nav a', (a) => a.some((x) => x.getAttribute('href') === '#/admin/clubs'))));
    await page.goto(BASE + '#/admin/clubs');
    await page.getByRole('heading', { name: 'Страница не найдена' }).waitFor({ timeout: 8000 });
    check('CV flag off: #/admin/clubs is not found, the list is not asked for', !(await page.evaluate(() => window.__stub.calls)).some(([k]) => k === 'rpc.list_club_verifications'));
    check('CV flag off: no page errors', errors.length === 0, errors.join('; '));
    await ctx.close();
  }
  {
    // The flag off: the old form (password required); a non-admin opening the page is told so.
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('https://esm.sh/**', (r) => r.fulfill({ contentType: 'text/javascript', body: stub }));
    await page.route('**/js/features.js', (r) => r.fulfill({ contentType: 'text/javascript', body: 'window.DBA_FEATURES = Object.freeze({ foodCatalogue: false, avatarUpload: true, progressPhotos: true, trainerVerification: true, inviteHardening: false });' }));
    await page.addInitScript((st) => { window.__stub = st; }, { hashValid: true, user: null, profile: null });
    await page.goto(`${BASE}?invite=${TOKEN}`);
    await page.getByRole('heading', { name: 'Приглашение от тренера' }).waitFor({ timeout: 8000 });
    check('SV flag inviteHardening=false: the old form (password required)', await page.$eval('#invite-password', (i) => i.required));
    check('SV flag off: no page errors', errors.length === 0, errors.join('; '));
    await ctx.close();
  }
}
// CL. Раунд 3, этап 3 — DBA-M19-2 «Клубный режим» (флаг clubMode): «Мой клуб» на Supabase, клубы тренера,
// предложение «вести клиента в клубе», согласие клиента, каталог подтверждённых клубов, флаг выключен.
{
  const V = '2026-12-01T00:00:00Z';
  const ownerUser = { id: 'co9', email: 'co9@example.com', user_metadata: { account_role: 'club' } };
  const ownerProfile = { id: 'co9', account_role: 'club', full_name: 'Владелец Студии' };
  const overview = {
    club: { id: 'c1', name: 'Студия', city: 'Казань', verified_at: V, is_active: true }, my_role: 'owner',
    members: [
      { membership_id: 'own', user_id: 'co9', full_name: 'Владелец Студии', role: 'owner', status: 'active', joined_at: V },
      { membership_id: 'm1', user_id: 't1', full_name: 'Тренер Активный', role: 'trainer', status: 'active', joined_at: '2026-12-10T00:00:00Z' },
      { membership_id: 'm2', user_id: 't2', full_name: 'Тренер Просится', role: 'trainer', status: 'requested' },
      { membership_id: 'm3', user_id: 't3', full_name: 'Тренер Приглашён', role: 'trainer', status: 'invited' },
    ],
    clients: [{ link_id: 'l1', client_id: 'k1', client_name: 'Клиент Клуба', trainer_id: 't1', trainer_name: 'Тренер Активный', status: 'active', started_at: '2026-12-12T00:00:00Z' }],
    pending_proposals: 1,
  };
  const ownerState = { hashValid: true, user: ownerUser, storedSession: true, profile: ownerProfile,
    tables: { club_memberships: [{ id: 'own', club_id: 'c1', role: 'owner', status: 'active', club: { id: 'c1', name: 'Студия', city: 'Казань', verified_at: V } }] },
    trainerSearch: [{ id: 't1', full_name: 'Тренер Активный' }, { id: 't9', full_name: 'Антон Новый' }],
    rpc: { get_club_overview: { data: overview, error: null }, invite_club_member: { data: { id: 'mx', status: 'invited' }, error: null },
      respond_club_membership: { data: {}, error: null }, end_club_membership: { data: {}, error: null }, detach_link_from_club: { data: {}, error: null } } };
  const rpcCall = (page, fn) => page.waitForFunction((f) => window.__stub.calls.find(([k]) => k === 'rpc.' + f)?.[1], fn, { timeout: 8000 }).then((h) => h.jsonValue());
  for (const width of [1280, 390]) {
    const { page, ctx, errors } = await open(BASE + '#/club', ownerState);
    await page.setViewportSize({ width, height: 900 });
    await page.locator('[data-club-trainers]').waitFor({ timeout: 8000 });
    check(`CL ${width}px owner: «Клуб · Студия», verified, my role`, (await page.textContent('#app h1')).trim() === 'Клуб · Студия'
      && await page.locator('[data-club-verified]').count() === 1 && (await page.textContent('#app')).includes('вы владелец'));
    check(`CL ${width}px owner: trainers — active, asking, invited; clients; proposals count`, await page.locator('[data-club-member="m1"]').count() === 1
      && await page.locator('[data-club-answer="m2"]').count() === 2 && await page.locator('[data-club-remove="m3"]').count() === 1
      && await page.locator('[data-club-client="l1"]').count() === 1 && (await page.textContent('[data-club-proposals]')).includes('1'));
    check(`CL ${width}px owner: no client e-mail, the privacy note`, !(await page.textContent('[data-club-clients]')).includes('@')
      && (await page.textContent('[data-club-clients]')).includes('Анкету, вес, замеры и фото клуб не видит'));
    check(`CL ${width}px: no horizontal overflow`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, `club-cabinet-${width}.png`), fullPage: true });
    if (width === 390) { check('CL 390px owner: no page errors', errors.length === 0, errors.join('; ')); await ctx.close(); continue; }
    await page.click('[data-club-answer="m2"][data-club-accept="true"]');
    const answered = await rpcCall(page, 'respond_club_membership');
    check('CL owner: «Принять» a request → respond_club_membership(m2, true)', answered.p_membership_id === 'm2' && answered.p_accept === true);
    await page.waitForFunction(() => window.__stub.calls.filter(([k]) => k === 'rpc.get_club_overview').length >= 2, null, { timeout: 8000 });
    check('CL owner: the screen reloads after the answer', true);
    await page.locator('#club-trainer-q').waitFor({ timeout: 8000 });
    await page.click('#club-trainer-q');
    await page.keyboard.type('Ан');
    await page.locator('[data-club-invite-trainer="t9"]').waitFor({ timeout: 8000 });
    check('CL owner: the search lists verified trainers, members not offered, focus kept',
      await page.locator('[data-club-invite-trainer="t1"]').count() === 0 && await page.evaluate(() => document.activeElement?.id === 'club-trainer-q'));
    await page.click('[data-club-invite-trainer="t9"]');
    const inv = await rpcCall(page, 'invite_club_member');
    check('CL owner: «Пригласить» → invite_club_member(c1, trainer, t9)', inv.p_club_id === 'c1' && inv.p_role === 'trainer' && inv.p_user_id === 't9', JSON.stringify(inv));
    await page.locator('#club-admin-email').waitFor({ timeout: 8000 });
    await page.fill('#club-admin-email', 'reception@example.com');
    await page.click('[data-club-invite-admin]');
    await page.waitForFunction(() => window.__stub.calls.some(([k, a]) => k === 'rpc.invite_club_member' && a.p_role === 'admin'), null, { timeout: 8000 });
    const adm = (await calls(page)).find(([k, a]) => k === 'rpc.invite_club_member' && a.p_role === 'admin')[1];
    check('CL owner: invite an admin by e-mail', adm.p_email === 'reception@example.com' && adm.p_user_id === null);
    await page.locator('[data-club-detach="l1"]').waitFor({ timeout: 8000 });
    await page.click('[data-club-detach="l1"]');
    check('CL owner: «Убрать из клуба» → detach_link_from_club(l1)', (await rpcCall(page, 'detach_link_from_club')).p_link_id === 'l1');
    check('CL 1280px owner: no page errors', errors.length === 0, errors.join('; '));
    await ctx.close();
  }
  {
    // a club account without a club registers one
    const { page, ctx, errors } = await open(BASE + '#/club', { ...ownerState, tables: { club_memberships: [], clubs: [] } });
    await page.locator('[data-club-register]').waitFor({ timeout: 8000 });
    await page.fill('#club-name', 'Новая студия');
    await page.fill('#club-city', 'Тула');
    await page.click('[data-club-register-submit]');
    await page.waitForFunction(() => window.__stub.calls.some(([k]) => k === 'clubs.insert'), null, { timeout: 8000 });
    const row = (await calls(page)).find(([k]) => k === 'clubs.insert')[1];
    check('CL registration: clubs.insert with name and city only', row.name === 'Новая студия' && row.city === 'Тула' && !('district' in row), JSON.stringify(row));
    check('CL registration: no page errors', errors.length === 0, errors.join('; '));
    await ctx.close();
  }
  const trainerUser = { id: 'tc9', email: 'tc9@example.com', user_metadata: { account_role: 'trainer' } };
  const trainerState = { hashValid: true, user: trainerUser, storedSession: true,
    profile: { id: 'tc9', account_role: 'trainer', full_name: 'Тренер Клуба', trainer_verified_at: V },
    tables: {
      trainer_clients: [{ id: 'lc1', trainer_id: 'tc9', client_id: 'cc1', status: 'active', started_at: '2026-12-01T10:00:00Z', club_id: null, club_proposed_id: null, client: { id: 'cc1', full_name: 'Клиентка Анна' } }],
      club_memberships: [
        { id: 'mi', club_id: 'c2', role: 'trainer', status: 'invited', club: { id: 'c2', name: 'Зал', city: 'Омск', verified_at: V } },
        { id: 'ma', club_id: 'c1', role: 'trainer', status: 'active', club: { id: 'c1', name: 'Студия', city: 'Казань', verified_at: V } },
      ],
      clubs: [{ id: 'c1', name: 'Студия', city: 'Казань' }, { id: 'c2', name: 'Зал', city: 'Омск' }, { id: 'c3', name: 'Арена', city: 'Тула' }],
      client_packages: [],
    },
    rpc: { get_trainee_progress: { data: { client_id: 'cc1', upcoming: [], recent: [], weight: [], weeks: [], streak_weeks: 0 }, error: null },
      respond_club_membership: { data: {}, error: null }, attach_link_to_club: { data: {}, error: null }, request_to_join_club: { data: {}, error: null } } };
  {
    const { page, ctx, errors } = await open(BASE + '#/trainees', trainerState);
    await page.locator('[data-my-clubs]').waitFor({ timeout: 8000 });
    const card = await page.textContent('[data-my-clubs]');
    check('CL trainer: «Клубы» — the invitation from «Зал» and «Студия» as own club', card.includes('Зал') && card.includes('приглашает вас тренером') && card.includes('Студия'));
    await page.click('[data-club-answer="mi"][data-club-accept="true"]');
    check('CL trainer: «Принять» the invitation', (await rpcCall(page, 'respond_club_membership')).p_membership_id === 'mi');
    await page.goto(BASE + '#/trainees/cc1');
    await page.locator('[data-link-club]').waitFor({ timeout: 8000 });
    check('CL trainer card: «Клуб» offers the trainer\'s active club', (await page.$$eval('[data-link-club-select] option', (o) => o.map((x) => x.value))).join() === 'c1'
      && (await page.textContent('[data-link-club]')).includes('только после согласия клиента'));
    await page.click('[data-link-club-propose="lc1"]');
    const prop = await rpcCall(page, 'attach_link_to_club');
    check('CL trainer card: «Предложить вести в клубе» → attach_link_to_club(lc1, c1)', prop.p_link_id === 'lc1' && prop.p_club_id === 'c1');
    await page.goto(BASE + '#/clubs');
    await page.locator('[data-club-card="c3"]').waitFor({ timeout: 8000 });
    check('CL directory: real clubs, own state shown', (await page.textContent('[data-club-card="c1"]')).includes('вы в клубе')
      && (await page.textContent('[data-club-card="c2"]')).includes('вас пригласили'));
    await page.click('#club-q');
    await page.keyboard.type('тул');
    await page.waitForFunction(() => document.querySelectorAll('[data-club-card]').length === 1, null, { timeout: 8000 });
    check('CL directory: search filters, focus kept', await page.evaluate(() => document.activeElement?.id === 'club-q'));
    await page.click('[data-club-ask="c3"]');
    check('CL directory: «Попроситься тренером» → request_to_join_club(c3)', (await rpcCall(page, 'request_to_join_club')).p_club_id === 'c3');
    check('CL trainer: no page errors', errors.length === 0, errors.join('; '));
    await ctx.close();
  }
  {
    // the client agrees to train in the club
    const { page, ctx, errors } = await open(BASE + '#/client', { hashValid: true, user: { id: 'cc1', email: 'cc1@example.com', user_metadata: { account_role: 'client' } }, storedSession: true,
      profile: { id: 'cc1', account_role: 'client', full_name: 'Клиентка Анна', timezone: 'UTC' },
      tables: { trainer_clients: [{ id: 'lc1', status: 'active', started_at: '2026-12-01T10:00:00Z', club_id: null, club_proposed_id: 'c1', trainer: { id: 'tc9', full_name: 'Тренер Клуба', avatar_url: null } }],
        clubs: [{ id: 'c1', name: 'Студия' }], client_packages: [] },
      rpc: { get_trainee_progress: { data: { client_id: 'cc1', upcoming: [], recent: [], weight: [], weeks: [], streak_weeks: 0 }, error: null }, respond_club_link: { data: {}, error: null } } });
    await page.locator('[data-client-club="lc1"]').waitFor({ timeout: 8000 });
    const note = await page.textContent('[data-client-club="lc1"]');
    check('CL client: the proposal names the trainer, the club and what the club does not see', note.includes('Тренер Клуба') && note.includes('Студия')
      && note.includes('Анкету, вес, замеры и фото прогресса клуб не видит'));
    await page.click('[data-client-club-answer="lc1"][data-club-accept="true"]');
    const ans = await rpcCall(page, 'respond_club_link');
    check('CL client: «Согласиться» → respond_club_link(lc1, true)', ans.p_link_id === 'lc1' && ans.p_accept === true);
    check('CL client: no page errors', errors.length === 0, errors.join('; '));
    await ctx.close();
  }
  {
    // flag clubMode off: the old prototype screens, nothing is asked
    const features = (await readFile(path.join(root, 'js/features.js'), 'utf8')).replace('clubMode: true', 'clubMode: false');
    for (const [hash, state] of [['#/club', ownerState], ['#/clubs', trainerState]]) {
      const ctx = await browser.newContext();
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.route('https://esm.sh/**', (r) => r.fulfill({ contentType: 'text/javascript', body: stub }));
      await page.route('**/js/features.js', (r) => r.fulfill({ contentType: 'text/javascript', body: features }));
      await page.addInitScript((st) => { window.__stub = st; }, state);
      await page.goto(BASE + hash);
      await page.locator('#app h1').waitFor({ timeout: 8000 });
      await page.waitForTimeout(600);
      const asked = (await page.evaluate(() => window.__stub.calls)).some(([k]) => /get_club_overview|club_memberships|^clubs\./.test(k));
      check(`CL flag off ${hash}: the old screen, no club data asked`, await page.locator('[data-club-register],[data-club-trainers],[data-club-q],[data-my-clubs]').count() === 0 && !asked);
      check(`CL flag off ${hash}: no page errors`, errors.length === 0, errors.join('; '));
      await ctx.close();
    }
  }
}
// CP. Раунд 3, этап 3 — DBA-M19-3: пакеты клиентов клуба, касса отмечает оплату (решение 4),
// напоминания клуба по умолчанию, заметка у тренера без своих настроек.
{
  const V = '2026-12-01T00:00:00Z';
  const overview = {
    club: { id: 'c1', name: 'Студия', city: 'Казань', verified_at: V, is_active: true }, my_role: 'admin',
    members: [{ membership_id: 'm1', user_id: 't1', full_name: 'Тренер Активный', role: 'trainer', status: 'active', joined_at: V }],
    clients: [{ link_id: 'l1', client_id: 'k1', client_name: 'Клиент Клуба', trainer_id: 't1', trainer_name: 'Тренер Активный', status: 'active', started_at: V }],
    pending_proposals: 0,
    packages: [
      { id: 'p1', client_id: 'k1', client_name: 'Клиент Клуба', trainer_name: 'Тренер Активный', title: 'Пакет 8', sessions_total: 8, sessions_used: 3, ends_on: '2027-01-20', paid_at: null },
      { id: 'p2', client_id: 'k2', client_name: 'Вторая Клиентка', trainer_name: 'Тренер Активный', title: 'Пакет 4', sessions_total: 4, sessions_used: 1, paid_at: '2026-12-20T10:00:00Z', paid_by_name: 'Тренер Активный' },
    ],
    reminder_defaults: null,
  };
  const adminState = { hashValid: true, user: { id: 'ca9', email: 'ca9@example.com', user_metadata: { account_role: 'club' } }, storedSession: true,
    profile: { id: 'ca9', account_role: 'club', full_name: 'Касса Студии' },
    tables: { club_memberships: [{ id: 'ad', club_id: 'c1', role: 'admin', status: 'active', club: { id: 'c1', name: 'Студия', city: 'Казань', verified_at: V } }] },
    rpc: { get_club_overview: { data: overview, error: null }, set_package_paid: { data: {}, error: null }, set_club_reminder_defaults: { data: {}, error: null } } };
  const rpcCall = (page, fn) => page.waitForFunction((f) => window.__stub.calls.find(([k]) => k === 'rpc.' + f)?.[1], fn, { timeout: 8000 }).then((h) => h.jsonValue());
  for (const width of [1280, 390]) {
    const { page, ctx, errors } = await open(BASE + '#/club', adminState);
    await page.setViewportSize({ width, height: 900 });
    await page.locator('[data-club-packages]').waitFor({ timeout: 8000 });
    const box = await page.textContent('[data-club-packages]');
    check(`CP ${width}px admin: packages — unpaid count, who marked the paid one`, (await page.textContent('[data-club-unpaid-count]')).includes('1')
      && box.includes('Пакет 8') && box.includes('осталось 5 из 8') && box.includes('Вторая Клиентка') && !box.includes('@'));
    check(`CP ${width}px admin: reminder defaults shown as off`, (await page.textContent('[data-club-reminders]')).includes('Сейчас: выключены'));
    check(`CP ${width}px: no horizontal overflow`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, `club-packages-${width}.png`), fullPage: true });
    if (width === 390) { check('CP 390px admin: no page errors', errors.length === 0, errors.join('; ')); await ctx.close(); continue; }
    await page.click('[data-club-paid="p1"]');
    const paid = await rpcCall(page, 'set_package_paid');
    check('CP admin: «Отметить оплату» → set_package_paid(p1, true)', paid.p_id === 'p1' && paid.p_paid === true, JSON.stringify(paid));
    await page.waitForFunction(() => window.__stub.calls.filter(([k]) => k === 'rpc.get_club_overview').length >= 2, null, { timeout: 8000 });
    await page.locator('[data-club-paid="p1"]:not([disabled])').waitFor({ timeout: 8000 });
    await page.waitForTimeout(300);
    check('CP admin: no defaults yet → the form suggests all three', await page.isChecked('[data-club-rem="day"]') && await page.isChecked('[data-club-rem="hour"]') && await page.isChecked('[data-club-rem="email"]'));
    await page.uncheck('[data-club-rem="hour"]');
    await page.click('[data-club-rem-save]');
    const rem = await rpcCall(page, 'set_club_reminder_defaults');
    check('CP admin: save defaults → set_club_reminder_defaults(c1, day, no hour, e-mail)', rem.p_club_id === 'c1' && rem.p_day_before === true && rem.p_hour_before === false && rem.p_email === true, JSON.stringify(rem));
    check('CP 1280px admin: no page errors', errors.length === 0, errors.join('; '));
    await ctx.close();
  }
  for (const own of [false, true]) {
    // the trainer's «Напоминания»: the club's defaults note only while the trainer has no own settings
    const tables = { club_memberships: [{ id: 'ma', club_id: 'c1', role: 'trainer', status: 'active', club: { id: 'c1', name: 'Студия', city: 'Казань', verified_at: V } }],
      club_reminder_defaults: [{ club_id: 'c1', day_before: true, hour_before: false, email: true }] };
    if (own) tables.trainer_reminder_settings = { day_before: false, hour_before: true, email: false };
    const { page, ctx, errors } = await open(BASE + '#/trainer', { hashValid: true, user: { id: 'tc9', email: 'tc9@example.com', user_metadata: { account_role: 'trainer' } }, storedSession: true,
      profile: { id: 'tc9', account_role: 'trainer', full_name: 'Тренер Клуба', trainer_verified_at: V }, tables });
    await page.locator('#app h1').waitFor({ timeout: 8000 });
    if (!own) {
      await page.locator('[data-club-defaults-note]').waitFor({ timeout: 8000 });
      check('CP trainer without own settings: the note names the club and its defaults', (await page.textContent('[data-club-defaults-note]')).includes('Студия')
        && (await page.textContent('[data-club-defaults-note]')).includes('за день, в приложении и по e-mail'));
    } else {
      await page.waitForTimeout(800);
      check('CP trainer with own settings: no club note', await page.locator('[data-club-defaults-note]').count() === 0);
    }
    check(`CP trainer (own=${own}): no page errors`, errors.length === 0, errors.join('; '));
    await ctx.close();
  }
}
// CC. Раунд 3, этап 3 — DBA-M19-4: дашборд клуба, журнал, согласие клиента («Мой клуб видит мой
// прогресс»), отчёт клуба по клиенту с согласием — без фото.
{
  const V = '2026-12-01T00:00:00Z';
  const overview = {
    club: { id: 'c1', name: 'Студия', city: 'Казань', verified_at: V, is_active: true }, my_role: 'owner',
    members: [{ membership_id: 'm1', user_id: 't1', full_name: 'Тренер Активный', role: 'trainer', status: 'active', joined_at: V }],
    clients: [
      { link_id: 'l1', client_id: 'k1', client_name: 'Открытая Клиентка', trainer_id: 't1', trainer_name: 'Тренер Активный', status: 'active', started_at: V },
      { link_id: 'l2', client_id: 'k2', client_name: 'Закрытый Клиент', trainer_id: 't1', trainer_name: 'Тренер Активный', status: 'active', started_at: V },
    ],
    pending_proposals: 0, packages: [], reminder_defaults: null,
  };
  const dashboard = { period: { from: '2026-11-22', to: '2026-12-21' },
    totals: { trainers: 1, clients: 2, planned: 12, completed: 9, adherence_pct: 75, retained_4w: 1, retention_pct: 50 },
    packages: { active: 2, unpaid: 1, ending: 1 },
    trainers: [{ trainer_id: 't1', full_name: 'Тренер Активный', clients: 2, planned: 12, completed: 9 }] };
  const audit = [{ id: 2, created_at: '2026-12-21T09:00:00Z', action: 'consent_granted', actor_name: 'Открытая Клиентка', target_name: 'Открытая Клиентка' },
    { id: 1, created_at: '2026-12-20T09:00:00Z', action: 'package_paid', actor_name: 'Владелец Студии', target_name: 'Пакет 8' }];
  const report = { client: { id: 'k1', full_name: 'Открытая Клиентка' }, trainer: { id: 't1', full_name: 'Тренер Активный' },
    period: { from: '2026-11-24', to: '2026-12-21' }, generated_at: '2026-12-21T10:00:00Z', viewer: 'club',
    summary: { planned: 3, completed: 2, skipped: 1, adherence_pct: 67, tonnage_kg: 1200, weight_start: 70, weight_end: 69, weight_delta: -1 },
    weight: [{ measured_at: '2026-11-25T08:00:00Z', weight_kg: 70 }, { measured_at: '2026-12-20T08:00:00Z', weight_kg: 69 }],
    exercises: [], weeks: [], photos: null, photos_hidden: true, package: null };
  const ownerState = { hashValid: true, user: { id: 'co9', email: 'co9@example.com', user_metadata: { account_role: 'club' } }, storedSession: true,
    profile: { id: 'co9', account_role: 'club', full_name: 'Владелец Студии' },
    tables: { club_memberships: [{ id: 'own', club_id: 'c1', role: 'owner', status: 'active', club: { id: 'c1', name: 'Студия', city: 'Казань', verified_at: V } }],
      club_client_consents: [{ client_id: 'k1', granted_at: V }] },
    rpc: { get_club_overview: { data: overview, error: null }, get_club_dashboard: { data: dashboard, error: null }, list_club_audit: { data: audit, error: null },
      get_progress_report: { data: report, error: null }, log_report_export: { data: 'ex1', error: null } } };
  for (const width of [1280, 390]) {
    const { page, ctx, errors } = await open(BASE + '#/club', ownerState);
    await page.setViewportSize({ width, height: 900 });
    await page.locator('[data-club-dashboard] [data-club-tile]').first().waitFor({ timeout: 8000 });
    const dash = await page.textContent('[data-club-dashboard]');
    check(`CC ${width}px owner: the dashboard — clients, workouts, retention, unpaid; no client name`, (await page.textContent('[data-club-tile="clients"] b')).trim() === '2'
      && dash.includes('9 из 12') && dash.includes('выполнение 75%') && (await page.textContent('[data-club-tile="retention"] b')).trim() === '50%'
      && (await page.textContent('[data-club-tile="unpaid"] b')).trim() === '1' && !dash.includes('Открытая') && !dash.includes('Закрытый'));
    check(`CC ${width}px owner: «Отчёт о прогрессе» only for the client who opened it`, await page.locator('[data-club-report="k1"]').count() === 1
      && await page.locator('[data-club-report="k2"]').count() === 0);
    check(`CC ${width}px owner: the journal with labels`, (await page.textContent('[data-club-audit]')).includes('клиент открыл прогресс клубу')
      && (await page.textContent('[data-club-audit]')).includes('оплата отмечена'));
    check(`CC ${width}px: no horizontal overflow`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, `club-dashboard-${width}.png`), fullPage: true });
    if (width === 1280) {
      const before = (await calls(page)).filter(([k]) => k === 'rpc.get_club_dashboard').length;
      await page.selectOption('[data-club-period]', '7');
      await page.waitForFunction((n) => window.__stub.calls.filter(([k]) => k === 'rpc.get_club_dashboard').length > n, before, { timeout: 8000 });
      const last = (await calls(page)).filter(([k]) => k === 'rpc.get_club_dashboard').pop()[1];
      const days = (Date.parse(last.p_to) - Date.parse(last.p_from)) / 864e5;
      check('CC owner: «7 дней» → get_club_dashboard(c1, last 7 days)', last.p_club_id === 'c1' && days === 6, JSON.stringify(last));
      await page.click('[data-club-report="k1"]');
      await page.waitForFunction(() => window.__stub.calls.some(([k]) => k === 'rpc.get_progress_report'), null, { timeout: 8000 });
      await page.locator('form[data-report-form]').waitFor({ timeout: 8000 });
      const rq = (await calls(page)).find(([k]) => k === 'rpc.get_progress_report')[1];
      check('CC club report: for the client, photos not asked, no photo box', rq.p_client_id === 'k1' && rq.p_photos === false
        && await page.locator('input[name="sec-photos"]').count() === 0, JSON.stringify(rq));
      check('CC club report: title names the client, the club note, back to «Мой клуб»', (await page.textContent('.report-title')).includes('Открытая Клиентка')
        && (await page.textContent('form[data-report-form]')).includes('Отчёт для клуба') && await page.locator('a[href="#/club"]').count() >= 1);
    }
    check(`CC ${width}px owner: no page errors`, errors.length === 0, errors.join('; '));
    await ctx.close();
  }
  for (const on of [false, true]) {
    // the client's switch «Мой клуб видит мой прогресс»
    const { page, ctx, errors } = await open(BASE + '#/client', { hashValid: true, user: { id: 'k1', email: 'k1@example.com', user_metadata: { account_role: 'client' } }, storedSession: true,
      profile: { id: 'k1', account_role: 'client', full_name: 'Открытая Клиентка', timezone: 'UTC' },
      tables: { trainer_clients: [{ id: 'l1', status: 'active', started_at: V, club_id: 'c1', club_proposed_id: null, trainer: { id: 't1', full_name: 'Тренер Активный', avatar_url: null } }],
        clubs: [{ id: 'c1', name: 'Студия' }], client_packages: [], club_client_consents: on ? [{ club_id: 'c1', scope: 'progress', granted_at: V, revoked_at: null }] : [] },
      rpc: { get_trainee_progress: { data: { client_id: 'k1', upcoming: [], recent: [], weight: [], weeks: [], streak_weeks: 0 }, error: null },
        grant_club_consent: { data: {}, error: null }, revoke_club_consent: { data: {}, error: null } } });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('[data-client-consent="c1"]').waitFor({ timeout: 8000 });
    const box = await page.textContent('[data-client-consent-box="c1"]');
    check(`CC 390px client (${on ? 'on' : 'off'}): the switch shows the state and what the club never sees`, box.includes(on ? 'включено' : 'выключено')
      && box.includes('Анкету, медицинские данные, фото и переписку клуб не видит никогда'));
    await page.click('[data-client-consent="c1"]');
    const fn = on ? 'revoke_club_consent' : 'grant_club_consent';
    const a = await page.waitForFunction((f) => window.__stub.calls.find(([k]) => k === 'rpc.' + f)?.[1], fn, { timeout: 8000 }).then((h) => h.jsonValue());
    check(`CC client: «${on ? 'Закрыть' : 'Открыть'}» → ${fn}(c1, progress)`, a.p_club_id === 'c1' && a.p_scope === 'progress', JSON.stringify(a));
    check(`CC 390px client (${on ? 'on' : 'off'}): no horizontal overflow, no page errors`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1) && errors.length === 0, errors.join('; '));
    await ctx.close();
  }
}
// TA. Раунд 4, этап 1 (пункт 5, владелец 2026-12-21): «Мои подопечные» — most recently active first,
// «Активность: …» under every client, «Неактивен N дн.» after 7 days, clients without activity last;
// the list keeps working (old order) when the activity call fails.
{
  const iso = (days) => new Date(Date.now() - days * 864e5).toISOString();
  const links = [
    { id: 'l-old', status: 'active', started_at: iso(60), client: { id: 'c-old', full_name: 'Олег Давно', avatar_url: null } },
    { id: 'l-new', status: 'active', started_at: iso(2), client: { id: 'c-new', full_name: 'Нина Новая', avatar_url: null } },
    { id: 'l-fresh', status: 'active', started_at: iso(40), client: { id: 'c-fresh', full_name: 'Фёдор Сегодня', avatar_url: null } },
    { id: 'l-idle', status: 'active', started_at: iso(30), client: { id: 'c-idle', full_name: 'Ирина Молчит', avatar_url: null } },
  ];
  const activity = [{ client_id: 'c-old', last_activity_at: iso(12) }, { client_id: 'c-fresh', last_activity_at: iso(0.1) },
    { client_id: 'c-new', last_activity_at: null }, { client_id: 'c-idle', last_activity_at: null }];
  const trainer = { id: 'tav', email: 'tav@example.com', user_metadata: { account_role: 'trainer' } };
  for (const width of [1280, 390]) {
    const { page, ctx, errors } = await open(BASE + '#/trainees', { hashValid: true, user: trainer, storedSession: true,
      profile: { id: 'tav', account_role: 'trainer', full_name: 'Тренер AV', trainer_verified_at: '2026-12-01T00:00:00Z' },
      tables: { trainer_clients: structuredClone(links), client_invitations: [] }, rpc: { list_my_clients_activity: { data: activity, error: null } } });
    await page.setViewportSize({ width, height: 900 });
    await page.waitForSelector('[data-trainee-row] [data-activity]', { timeout: 8000 });
    const order = await page.$$eval('[data-trainee-row]', (els) => els.map((e) => e.getAttribute('data-trainee-row')));
    check(`TA ${width}px: sorted by activity — today, 12 days ago, then no activity (newest link first)`,
      order.join(',') === 'c-fresh,c-old,c-new,c-idle', order.join(','));
    const text = async (id) => (await page.textContent(`[data-trainee-row="${id}"]`)).replace(/\s+/g, ' ');
    check(`TA ${width}px: «Активность: сегодня», no mark for the active client`, (await text('c-fresh')).includes('Активность: сегодня')
      && !(await page.locator('[data-trainee-row="c-fresh"] [data-inactive-tag]').count()));
    check(`TA ${width}px: «Неактивен 12 дн.» (red) for 12 days without activity`, (await text('c-old')).includes('Неактивен 12 дн.')
      && await page.getAttribute('[data-trainee-row="c-old"]', 'data-inactive') === 'true');
    check(`TA ${width}px: a link of 30 days without workouts = «Нет активности»; a new client (2 days) is not marked`,
      (await text('c-idle')).includes('Нет активности') && (await text('c-new')).includes('Тренировок ещё не было')
      && !(await page.locator('[data-trainee-row="c-new"] [data-inactive-tag]').count()));
    check(`TA ${width}px: summary «Неактивны больше 7 дней: 2»`, (await page.textContent('[data-inactive-summary]')).replace(/\s+/g, ' ').includes('Неактивны больше 7 дней: 2'));
    check(`TA ${width}px: one activity call`, (await calls(page)).filter(([k]) => k === 'rpc.list_my_clients_activity').length >= 1);
    if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, `trainees-activity-${width}.png`), fullPage: true });
    check(`TA ${width}px: no horizontal overflow, no page errors`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1) && errors.length === 0, errors.join('; '));
    await ctx.close();
  }
  // The activity call fails: the list still shows every client (old order), no activity lines.
  const { page, ctx, errors } = await open(BASE + '#/trainees', { hashValid: true, user: trainer, storedSession: true,
    profile: { id: 'tav', account_role: 'trainer', full_name: 'Тренер AV', trainer_verified_at: '2026-12-01T00:00:00Z' },
    tables: { trainer_clients: structuredClone(links), client_invitations: [] },
    rpc: { list_my_clients_activity: { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } } } });
  await page.waitForSelector('[data-trainee-row]', { timeout: 8000 });
  check('TA: without the activity function the list stays (4 clients, no activity lines, no errors)', await page.locator('[data-trainee-row]').count() === 4
    && !(await page.locator('[data-activity]').count()) && errors.length === 0, errors.join('; '));
  await ctx.close();
}
// RQ. Раунд 4, этап 2 (пункт 2, владелец 2026-12-21), DBA-M20: «Ждут разбора (N)» in the trainer's
// menu, the queue (oldest first, summary, filter by client), «Разобрано» on a card and in the opened workout.
{
  const iso = (h) => new Date(Date.now() - h * 36e5).toISOString();
  const queue = [
    { kind: 'workout', id: 'rq-s5', client_id: 'rq-b', client_name: 'Борис Долгий', client_avatar_url: null, submitted_at: iso(30), title: 'Спина', scheduled_on: null,
      summary: { sets_done: 6, sets_planned: 6, effort: 7, energy: 3, fatigue: 4, next_load: 'same', comment: null, progress: [] } },
    { kind: 'workout', id: 'rq-s1', client_id: 'rq-a', client_name: 'Анна Свежая', client_avatar_url: null, submitted_at: iso(2), title: 'Ноги', scheduled_on: null,
      summary: { sets_done: 5, sets_planned: 6, effort: 8, energy: 4, fatigue: 3, next_load: 'harder', comment: 'Колено ок', progress: [{ name: 'Присед', was: 60, now: 62.5 }] } },
  ];
  const links = [
    { id: 'l-a', status: 'active', started_at: iso(500), client: { id: 'rq-a', full_name: 'Анна Свежая', avatar_url: null } },
    { id: 'l-b', status: 'active', started_at: iso(500), client: { id: 'rq-b', full_name: 'Борис Долгий', avatar_url: null } },
  ];
  const session = { id: 'rq-s5', title: 'Спина', scheduled_on: '2026-12-20', scheduled_at: null, status: 'completed', client_id: 'rq-b', trainer_id: 'trq', source: 'trainer',
    completed_at: iso(30), energy_level: 3, fatigue_level: 4, next_load: 'same', client_notes: null, perceived_effort: 7, reviewed_at: null,
    session_exercises: [{ id: 'rq-se1', exercise_id: 'e1', name: 'Тяга', position: 1, notes: null, recommendation: null,
      session_sets: [{ id: 'rq-st1', set_number: 1, target_reps: 10, target_weight_kg: 40, reps: 10, weight_kg: 40, rpe: 7, is_completed: true }] }] };
  const trainer = { id: 'trq', email: 'trq@example.com', user_metadata: { account_role: 'trainer' } };
  for (const width of [1280, 390]) {
    const { page, ctx, errors } = await open(BASE + '#/review', { hashValid: true, user: trainer, storedSession: true,
      profile: { id: 'trq', account_role: 'trainer', full_name: 'Тренер RQ', trainer_verified_at: '2026-12-01T00:00:00Z' },
      tables: { trainer_clients: structuredClone(links), client_invitations: [] }, reviewQueue: structuredClone(queue), sessions: { 'rq-s5': structuredClone(session) } });
    await page.setViewportSize({ width, height: 900 });
    await page.waitForSelector('[data-review-item]', { timeout: 8000 });
    const order = await page.$$eval('[data-review-item]', (els) => els.map((e) => e.getAttribute('data-review-item')));
    check(`RQ ${width}px: the queue — the one waiting longer (30 h) first`, order.join(',') === 'rq-s5,rq-s1', order.join(','));
    const navItems = await page.$$eval('#nav a', (els) => els.map((e) => e.textContent.replace(/\s+/g, ' ').trim()));
    const ri = navItems.indexOf('Ждут разбора 2');
    check(`RQ ${width}px: menu «Ждут разбора 2» right after «Мои подопечные»`, ri > 0 && navItems[ri - 1] === 'Мои подопечные', navItems.join(' | '));
    const card = (await page.textContent('[data-review-item="rq-s1"]')).replace(/\s+/g, ' ');
    check(`RQ ${width}px: the card — client, title, sets of plan, RPE, «было → стало», comment, waiting time`, card.includes('Анна Свежая') && card.includes('«Ноги»')
      && card.includes('Подходов 5 из 6 · RPE 8') && card.includes('Присед: было 60 → стало 62,5 кг') && card.includes('«Колено ок»') && card.includes('ждёт 2 ч'), card);
    if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, `review-queue-${width}.png`), fullPage: true });
    check(`RQ ${width}px: no horizontal overflow`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    if (width === 1280) {
      await page.selectOption('[data-review-filter-client]', 'rq-a');
      check('RQ: the client filter shows only Анна', (await page.$$eval('[data-review-item]', (els) => els.map((e) => e.getAttribute('data-review-item')))).join(',') === 'rq-s1');
      await page.selectOption('[data-review-filter-client]', '');
      await page.click('[data-review-item="rq-s1"] [data-review-done]');
      await page.waitForFunction(() => !document.querySelector('[data-review-item="rq-s1"]'), null, { timeout: 8000 });
      const mark = (await calls(page)).find(([k]) => k === 'rpc.mark_reviewed')?.[1];
      check('RQ: «Разобрано» → mark_reviewed(workout, rq-s1), the card leaves, the badge shows 1', mark?.p_kind === 'workout' && mark?.p_id === 'rq-s1'
        && await page.locator('[data-review-item]').count() === 1 && (await page.textContent('#review-nav-badge')).trim() === '1', JSON.stringify(mark));
      // the opened workout: «Разобрано» there too
      await page.click('[data-review-item="rq-s5"] a.btnlink');
      await page.waitForSelector('[data-session-review-done]', { timeout: 8000 });
      await page.click('[data-session-review-done]');
      await page.waitForSelector('[data-session-reviewed]', { timeout: 8000 });
      check('RQ: in the opened workout «Разобрано» → «✓ Разобрано <дата>», the badge disappears', (await page.textContent('[data-session-reviewed]')).includes('✓ Разобрано')
        && await page.locator('#review-nav-badge[hidden]').count() === 1);
      await page.goto(BASE + '#/review');
      await page.waitForSelector('[data-review-empty]', { timeout: 8000 });
      check('RQ: an empty queue says «Всё разобрано»', (await page.textContent('[data-review-empty]')).includes('Всё разобрано'));
    }
    check(`RQ ${width}px: no page errors`, errors.length === 0, errors.join('; '));
    await ctx.close();
  }
  // A client gets no menu item and the screen says it is for trainers.
  const { page, ctx, errors } = await open(BASE + '#/review', { hashValid: true, user: { id: 'k-rq', email: 'k@example.com', user_metadata: { account_role: 'client' } }, storedSession: true,
    profile: { id: 'k-rq', account_role: 'client', full_name: 'Клиент RQ' }, tables: { trainer_clients: [] }, reviewQueue: [] });
  await page.waitForSelector('#app h1', { timeout: 8000 });
  check('RQ client: no «Ждут разбора» in the menu, the screen is for trainers', !(await page.textContent('#nav')).includes('Ждут разбора')
    && (await page.textContent('#app')).includes('Раздел доступен тренеру') && !(await calls(page)).some(([k]) => k === 'rpc.list_review_queue') && errors.length === 0, errors.join('; '));
  await ctx.close();
}
// RL. Раунд 4, этап 2, пункт 6 (DBA-M18, флаг reportLinks): «Ссылка на отчёт» у клиента и report.html без входа.
{
  const report = { client: { id: 'k-rl', full_name: 'Анна' }, trainer: { id: 'tr1', full_name: 'Тренер Р' },
    period: { from: '2026-11-24', to: '2026-12-21' }, generated_at: '2026-12-21T10:00:00Z',
    summary: { planned: 3, completed: 2, skipped: 1, adherence_pct: 67, tonnage_kg: 2350, weight_start: 70, weight_end: 67.5, weight_delta: -2.5 },
    weight: [{ measured_at: '2026-11-25T08:00:00Z', weight_kg: 70 }, { measured_at: '2026-12-20T08:00:00Z', weight_kg: 67.5 }],
    exercises: [{ name: 'Присед', times: 2, first: { on: '2026-11-26', sets: 3, top_weight: 50, top_reps: 8, plan_weight: 50 },
      last: { on: '2026-12-19', sets: 3, top_weight: 62.5, top_reps: 6, plan_weight: 60 }, best: { on: '2026-12-19', weight: 62.5, reps: 6 } }],
    weeks: [{ week_start: '2026-11-23', planned: 1, completed: 1, tonnage_kg: 1000 }, { week_start: '2026-12-14', planned: 2, completed: 1, tonnage_kg: 1350 }],
    photos: null, photos_hidden: false, package: null };
  const future = new Date(Date.now() + 10 * 864e5).toISOString();
  const past = new Date(Date.now() - 2 * 864e5).toISOString();
  const rows = () => [
    { id: 'rl1', client_id: 'k-rl', created_by: 'k-rl', period_from: '2026-11-01', period_to: '2026-11-28', sections: ['summary', 'weight'], expires_at: future,
      revoked_at: null, view_count: 3, last_viewed_at: '2026-12-20T10:00:00Z', created_at: '2026-12-01T10:00:00Z' },
    { id: 'rl2', client_id: 'k-rl', created_by: 'k-rl', period_from: '2026-10-01', period_to: '2026-10-28', sections: ['summary'], expires_at: past,
      revoked_at: null, view_count: 0, last_viewed_at: null, created_at: '2026-11-01T10:00:00Z' },
  ];
  const clientState = () => ({ hashValid: true, user: { id: 'k-rl', email: 'k-rl@example.com', user_metadata: { account_role: 'client' } }, storedSession: true,
    profile: { id: 'k-rl', account_role: 'client', full_name: 'Анна' }, tables: { trainer_clients: [], report_links: rows(), report_exports: [] },
    rpc: { get_progress_report: { data: report, error: null }, log_report_export: { data: 'ex1', error: null } } });
  for (const width of [1280, 390]) {
    const { page, ctx, errors } = await open(BASE + '#/client/report', clientState());
    await page.setViewportSize({ width, height: 900 });
    await page.locator('[data-report-sheet]').waitFor({ timeout: 8000 });
    await page.locator('[data-report-links]').waitFor({ timeout: 8000 });
    check(`RL ${width}px: the «Ссылка на отчёт» block with 7/14/30 days, 14 chosen`, await page.locator('[data-report-link] h2').textContent() === 'Ссылка на отчёт'
      && JSON.stringify(await page.$$eval('[data-report-link-days] option', (o) => o.map((x) => x.value))) === '["7","14","30"]'
      && await page.inputValue('[data-report-link-days]') === '14');
    check(`RL ${width}px: the list — active with «Отозвать» and 3 openings, expired without`, await page.getAttribute('[data-report-link-row="rl1"]', 'data-state') === 'active'
      && (await page.textContent('[data-report-link-row="rl1"]')).includes('3 открытия') && await page.locator('[data-report-link-revoke="rl1"]').count() === 1
      && await page.getAttribute('[data-report-link-row="rl2"]', 'data-state') === 'expired' && await page.locator('[data-report-link-revoke="rl2"]').count() === 0,
    await page.textContent('[data-report-links]'));
    if (width === 1280) {
      // photos ticked → the note says they never go by link; the request carries no photos
      await page.check('input[name="sec-photos"]').catch(() => {});
      await page.waitForTimeout(300);
      await page.selectOption('[data-report-link-days]', '30');
      await page.locator('[data-report-sheet]').waitFor({ timeout: 8000 });
      await page.click('[data-report-link-create]');
      await page.locator('[data-report-link-url]').waitFor({ timeout: 8000 });
      const made = (await calls(page)).find(([k]) => k === 'rpc.create_report_link')?.[1] || {};
      check('RL: create_report_link(self, period of the report, 30 days, sections without photos)', made.p_client_id === 'k-rl' && made.p_days === 30
        && made.p_from === '2026-11-24' && made.p_to === '2026-12-21' && Array.isArray(made.p_sections) && made.p_sections[0] === 'summary' && !made.p_sections.includes('photos'),
      JSON.stringify(made));
      const url = await page.inputValue('[data-report-link-url]');
      check('RL: the address is <site>/report.html#t=<43 chars>', /^http:\/\/127\.0\.0\.1:\d+\/report\.html#t=[A-Za-z0-9_-]{43}$/.test(url), url);
      check('RL: the new link is first in the list', await page.getAttribute('[data-report-links] li:first-child', 'data-report-link-row') === 'rl-new-1');
      await ctx.grantPermissions(['clipboard-read', 'clipboard-write']);
      await page.click('[data-report-link-copy]');
      await page.waitForTimeout(300);
      check('RL: «Копировать» puts the address in the clipboard', await page.evaluate(() => navigator.clipboard.readText()).catch(() => '') === url);
      await page.click('[data-report-link-revoke="rl1"]');
      await page.waitForFunction(() => document.querySelector('[data-report-link-row="rl1"]')?.getAttribute('data-state') === 'revoked', null, { timeout: 8000 });
      const rv = (await calls(page)).find(([k]) => k === 'rpc.revoke_report_link')?.[1];
      check('RL: «Отозвать» → revoke_report_link(rl1), the row reads «отозвана» without the button', rv?.p_id === 'rl1'
        && (await page.textContent('[data-report-link-row="rl1"]')).includes('отозвана') && await page.locator('[data-report-link-revoke="rl1"]').count() === 0, JSON.stringify(rv));
    }
    check(`RL ${width}px: no horizontal overflow`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, `report-link-${width}.png`), fullPage: true });
    check(`RL ${width}px: no page errors`, errors.length === 0, errors.join('; '));
    await ctx.close();
  }
  // A trainer's report screen has no link block (only the client creates links).
  {
    const { page, ctx, errors } = await open(BASE + '#/trainees/cr1/report', { hashValid: true, user: { id: 'tr1', email: 'tr1@example.com', user_metadata: {} }, storedSession: true,
      profile: { id: 'tr1', account_role: 'trainer', full_name: 'Тренер Р', trainer_verified_at: '2026-12-01T00:00:00Z' },
      tables: { trainer_clients: [{ id: 'lr1', status: 'active', started_at: '2026-11-01T10:00:00Z', client: { id: 'cr1', full_name: 'Анна' } }], client_packages: [], report_links: rows() },
      rpc: { get_trainee_progress: { data: { client_id: 'cr1', upcoming: [], recent: [], weight: [], weeks: [], streak_weeks: 0 }, error: null }, get_progress_report: { data: report, error: null } } });
    await page.locator('[data-report-sheet]').waitFor({ timeout: 8000 });
    check('RL trainer: no «Ссылка на отчёт» block, no create calls', await page.locator('[data-report-link-create]').count() === 0
      && !(await calls(page)).some(([k]) => k === 'rpc.create_report_link') && errors.length === 0, errors.join('; '));
    await ctx.close();
  }
  // report.html: a valid token → the snapshot without signing in; a bad one → «Отчёт недоступен»; none → the same.
  const TOK = 'T'.repeat(21) + '_-' + 'k'.repeat(20);
  for (const width of [1280, 390]) {
    const { page, ctx, errors } = await open(BASE + 'report.html#t=' + TOK, { rpc: { get_shared_report: { data: { report, sections: ['summary', 'weight'], expires_at: future,
      created_at: '2026-12-21T10:00:00Z' }, error: null } } });
    await page.setViewportSize({ width, height: 900 });
    await page.locator('[data-report-sheet]').waitFor({ timeout: 8000 });
    const asked = (await calls(page)).find(([k]) => k === 'rpc.get_shared_report')?.[1];
    check(`RL report.html ${width}px: get_shared_report(token), only the shared sections`, asked?.p_token === TOK
      && await page.locator('[data-report-sec="summary"]').count() === 1 && await page.locator('[data-report-sec="weight"]').count() === 1
      && await page.locator('[data-report-sec="exercises"]').count() === 0 && await page.locator('[data-report-sec="weeks"]').count() === 0, JSON.stringify(asked));
    check(`RL report.html ${width}px: expiry note, «Скачать PDF» and «Печать», no sign-in calls`, (await page.textContent('[data-shared-expiry]')).includes('Ссылка действует до')
      && await page.locator('[data-shared-download]').count() === 1 && await page.locator('[data-shared-print]').count() === 1
      && !(await calls(page)).some(([k]) => k === 'signIn' || k.startsWith('profiles')));
    check(`RL report.html ${width}px: no horizontal overflow`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, `shared-report-${width}.png`), fullPage: true });
    if (width === 1280) {
      await page.click('[data-shared-download]');
      await page.waitForFunction(() => /PDF скачан|Не удалось/.test(document.querySelector('[data-shared-message]')?.textContent || ''), null, { timeout: 20000 });
      check('RL report.html: «Скачать PDF» builds the file', (await page.textContent('[data-shared-message]')).includes('PDF скачан'), await page.textContent('[data-shared-message]'));
    }
    check(`RL report.html ${width}px: no page errors`, errors.length === 0, errors.join('; '));
    await ctx.close();
  }
  {
    const { page, ctx, errors } = await open(BASE + 'report.html#t=' + TOK, { rpc: { get_shared_report: { data: null, error: { code: 'P0002', message: 'ссылка недействительна' } } } });
    await page.locator('[data-shared-error]').waitFor({ timeout: 8000 });
    check('RL report.html: a revoked/expired link → «Отчёт недоступен», no report', (await page.textContent('[data-shared-error]')).includes('Ссылка недействительна')
      && await page.locator('[data-report-sheet]').count() === 0 && errors.length === 0, errors.join('; '));
    await ctx.close();
  }
  {
    const { page, ctx, errors } = await open(BASE + 'report.html', {});
    await page.locator('[data-shared-error]').waitFor({ timeout: 8000 });
    check('RL report.html: no token → «Отчёт недоступен», the server is not asked', (await page.textContent('[data-shared-error]')).includes('нет ключа')
      && !(await calls(page)).some(([k]) => k === 'rpc.get_shared_report') && errors.length === 0, errors.join('; '));
    await ctx.close();
  }
}
// CI. Раунд 4, этап 2, пункт 4 (DBA-M21 v1.20.0, флаг checkins): тренер назначает чек-ин, клиент отвечает на сегодняшний.
{
  const ld = (n) => { const x = new Date(); x.setDate(x.getDate() + n); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
  const Q = [{ id: 'q1', type: 'scale5', label: 'Сон', required: true }, { id: 'q2', type: 'measure', measure: 'weight', label: 'Вес', required: false },
    { id: 'q3', type: 'text', label: 'Комментарий', required: false }];
  const trainer = { id: 'tc1', email: 'tc1@example.com', user_metadata: {} };
  const tProfile = { id: 'tc1', account_role: 'trainer', full_name: 'Тренер Ч', trainer_verified_at: '2026-12-01T00:00:00Z' };
  const links = [{ id: 'lc1', status: 'active', started_at: '2026-11-01T10:00:00Z', client: { id: 'cc1', full_name: 'Катя' } }];
  const progress = { data: { client_id: 'cc1', upcoming: [], recent: [], weight: [], weeks: [], streak_weeks: 0 }, error: null };
  for (const width of [1280, 390]) {
    const rows = [{ schedule_id: 'sch1', trainer_id: 'tc1', title: 'Утро', frequency: 'daily', due_on: ld(-1), status: 'done', response_id: 'r1',
      submitted_at: new Date().toISOString(), answers: { q1: 4, q2: 70.2, q3: 'Норм' }, questions: Q, reviewed_at: null }];
    const { page, ctx, errors } = await open(BASE + '#/trainees/cc1', { hashValid: true, user: trainer, storedSession: true, profile: tProfile,
      tables: { trainer_clients: links, client_packages: [], checkin_templates: [{ id: 'tpl1', title: 'Мой утренний', questions: Q, created_at: '2026-12-01T10:00:00Z' }],
        checkin_schedules: [{ id: 'sch1', client_id: 'cc1', trainer_id: 'tc1', template_id: null, title: 'Утро', questions_snapshot: Q, frequency: 'daily', weekdays: null,
          remind_at: '09:00', starts_on: ld(-10), ends_on: null, is_active: true, created_at: '2026-12-10T10:00:00Z' }] },
      checkinRows: rows, rpc: { get_trainee_progress: progress } });
    await page.setViewportSize({ width, height: 900 });
    await page.locator('[data-checkin-schedules]').waitFor({ timeout: 8000 });
    check(`CI ${width}px trainer: «Чек-ины» — the schedule «Утро · каждый день» with «Остановить», yesterday's answers`,
      (await page.textContent('[data-checkin-schedule="sch1"]')).includes('каждый день') && await page.locator('[data-checkin-stop="sch1"]').count() === 1
      && (await page.textContent('[data-checkin-response="r1"]')).includes('4 из 5') && (await page.textContent('[data-checkin-response="r1"]')).includes('70,2 кг'));
    if (width === 1280) {
      await page.click('[data-checkin-new]');
      await page.locator('[data-checkin-builder]').waitFor({ timeout: 8000 });
      await page.click('[data-checkin-create]');
      check('CI trainer: no title → a message, nothing sent', (await page.textContent('[data-checkin-builder] [role="alert"]')).includes('название')
        && !(await calls(page)).some(([k]) => k === 'rpc.create_checkin_schedule'));
      await page.fill('[data-checkin-title]', 'Неделя');
      await page.check('input[data-checkin-frequency][value="weekly"]');
      await page.locator('[data-checkin-weekday="4"]').waitFor({ timeout: 8000 });
      await page.check('[data-checkin-weekday="4"]');
      await page.fill('[data-checkin-q-label="0"]', 'Самочувствие');
      await page.click('[data-checkin-q-add]');
      await page.selectOption('[data-checkin-q-type="1"]', 'measure');
      await page.selectOption('[data-checkin-q-measure="1"]', 'waist');
      await page.click('[data-checkin-q-add]');
      await page.selectOption('[data-checkin-q-type="2"]', 'number');
      await page.fill('[data-checkin-q-label="2"]', 'Шаги');
      await page.fill('[data-checkin-q-unit="2"]', 'шагов');
      await page.uncheck('[data-checkin-q-required="2"]');
      await page.check('[data-checkin-save-template]');
      await page.click('[data-checkin-create]');
      await page.waitForFunction(() => window.__stub.calls.some(([k]) => k === 'rpc.create_checkin_schedule'), null, { timeout: 8000 });
      await page.locator('[data-checkin-schedule="sch-new-1"]').waitFor({ timeout: 8000 });
      const made = (await calls(page)).find(([k]) => k === 'rpc.create_checkin_schedule')[1];
      const tpl = (await calls(page)).find(([k]) => k === 'rpc.save_checkin_template')?.[1];
      check('CI trainer: create_checkin_schedule — weekly Mon + Thu, 3 questions (scale, waist, steps), the template saved too',
        made.p_client_id === 'cc1' && made.p_title === 'Неделя' && made.p_frequency === 'weekly' && JSON.stringify(made.p_weekdays) === '[1,4]'
        && JSON.stringify(made.p_questions) === JSON.stringify([{ id: 'q1', type: 'scale5', label: 'Самочувствие', required: true },
          { id: 'q2', type: 'measure', label: 'Талия', required: true, measure: 'waist' }, { id: 'q3', type: 'number', label: 'Шаги', required: false, unit: 'шагов' }])
        && tpl?.p_title === 'Неделя', JSON.stringify(made));
      check('CI trainer: the new schedule reads «по пн, чт»', (await page.textContent('[data-checkin-schedule="sch-new-1"]')).includes('по пн, чт'));
      await page.click('[data-checkin-stop="sch1"]');
      await page.waitForFunction(() => !document.querySelector('[data-checkin-schedule="sch1"]'), null, { timeout: 8000 });
      check('CI trainer: «Остановить» → stop_checkin_schedule(sch1), it leaves the list',
        (await calls(page)).find(([k]) => k === 'rpc.stop_checkin_schedule')?.[1]?.p_id === 'sch1');
    }
    check(`CI ${width}px trainer: no horizontal overflow`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, `checkin-trainer-${width}.png`), fullPage: true });
    check(`CI ${width}px trainer: no page errors`, errors.length === 0, errors.join('; '));
    await ctx.close();
  }
  // The client: «Чек-ин на сегодня» → the form → submit.
  for (const width of [390, 1280]) {
    const rows = [
      { schedule_id: 'sch1', trainer_id: 'tc1', title: 'Утро', frequency: 'daily', due_on: ld(0), status: 'due', response_id: null, submitted_at: null, answers: null, questions: Q, reviewed_at: null },
      { schedule_id: 'sch1', trainer_id: 'tc1', title: 'Утро', frequency: 'daily', due_on: ld(-1), status: 'missed', response_id: null, submitted_at: null, answers: null, questions: Q, reviewed_at: null },
      { schedule_id: 'sch1', trainer_id: 'tc1', title: 'Утро', frequency: 'daily', due_on: ld(-2), status: 'done', response_id: 'r0', submitted_at: null, answers: { q1: 3 }, questions: Q, reviewed_at: null },
      { schedule_id: 'sch1', trainer_id: 'tc1', title: 'Утро', frequency: 'daily', due_on: ld(1), status: 'upcoming', response_id: null, submitted_at: null, answers: null, questions: Q, reviewed_at: null }];
    const client = { id: 'cc1', email: 'cc1@example.com', user_metadata: { account_role: 'client' } };
    const { page, ctx, errors } = await open(BASE + '#/client', { hashValid: true, user: client, storedSession: true, sessions: {},
      profile: { id: 'cc1', account_role: 'client', full_name: 'Катя' }, tables: { trainer_clients: [{ id: 'lc1', started_at: '2026-12-01T10:00:00Z', trainer: { id: 'tc1', full_name: 'Тренер Ч', avatar_url: null } }] },
      checkinRows: rows, rpc: { get_trainee_progress: progress } });
    await page.setViewportSize({ width, height: 900 });
    await page.locator('[data-checkin-client]').waitFor({ timeout: 8000 });
    check(`CI ${width}px client: «Чек-ин на сегодня» — «Утро» with «Заполнить»; history: yesterday missed, the day before sent`,
      await page.getAttribute('[data-checkin-today="sch1"] a', 'href') === '#/checkin/sch1'
      && (await page.textContent(`[data-checkin-day="${ld(-1)}"]`)).includes('пропущен') && (await page.textContent(`[data-checkin-day="${ld(-2)}"]`)).includes('отправлен')
      && await page.locator(`[data-checkin-day="${ld(1)}"]`).count() === 0);
    await page.click('[data-checkin-today="sch1"] a');
    await page.locator('[data-checkin-form="sch1"]').waitFor({ timeout: 8000 });
    check(`CI ${width}px client: the form — 3 fields, scale 1–5, kg`, await page.locator('[data-checkin-field]').count() === 3
      && await page.locator('input[name="q1"]').count() === 5 && (await page.textContent('[data-checkin-field="q2"]')).includes('кг'));
    if (width === 390) {
      await page.click('[data-checkin-submit]');
      check('CI client: «Сон» is required — a message, nothing sent', (await page.textContent('[data-checkin-form] [role="alert"]')).includes('Сон')
        && !(await calls(page)).some(([k]) => k === 'rpc.submit_checkin'));
      await page.click('.checkin-scale-opt:has(input[value="4"])');
      await page.fill('[data-checkin-answer="q2"]', '69,6');
      await page.fill('[data-checkin-answer="q3"]', 'Выспалась');
      await page.click('[data-checkin-submit]');
      await page.waitForFunction(() => location.hash === '#/client', null, { timeout: 8000 });
      const sent = (await calls(page)).find(([k]) => k === 'rpc.submit_checkin')?.[1];
      check('CI client: submit_checkin(sch1, today, {q1: 4, q2: 69.6, q3}) → back to the card', sent?.p_schedule_id === 'sch1' && sent?.p_due_on === ld(0)
        && JSON.stringify(sent?.p_answers) === JSON.stringify({ q1: 4, q2: 69.6, q3: 'Выспалась' }), JSON.stringify(sent));
      await page.locator('[data-checkin-today="sch1"][data-status="done"]').waitFor({ timeout: 8000 });
      check('CI client: today reads «✓ Отправлен»', (await page.textContent('[data-checkin-today="sch1"]')).includes('Отправлен'));
      await page.goto(BASE + '#/checkin/sch1');
      await page.locator('[data-checkin-sent]').waitFor({ timeout: 8000 });
      check('CI client: reopening shows the sent answers', (await page.textContent('[data-checkin-sent]')).includes('69,6 кг'));
    }
    check(`CI ${width}px client: no horizontal overflow`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, `checkin-client-${width}.png`), fullPage: true });
    check(`CI ${width}px client: no page errors`, errors.length === 0, errors.join('; '));
    await ctx.close();
  }
}
// CJ. Раунд 4, этап 2, пункт 4 (DBA-M21 v1.21.0, флаг checkins): пропуски в «Мои подопечные», полоса 14 дней в карточке,
// чек-ин в «Ждут разбора», напоминание клиенту (тост).
{
  const ld = (n) => { const x = new Date(); x.setDate(x.getDate() + n); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
  const iso = (h) => new Date(Date.now() - h * 3600e3).toISOString();
  const Q = [{ id: 'q1', type: 'scale5', label: 'Сон', required: true }, { id: 'q2', type: 'measure', measure: 'weight', label: 'Вес', required: false }];
  const trainer = { id: 'tc1', email: 'tc1@example.com', user_metadata: { account_role: 'trainer' } };
  const tProfile = { id: 'tc1', account_role: 'trainer', full_name: 'Тренер Ч', trainer_verified_at: '2026-12-01T00:00:00Z' };
  const links = [{ id: 'lc1', status: 'active', started_at: '2026-11-01T10:00:00Z', client: { id: 'cc1', full_name: 'Катя', avatar_url: null } },
    { id: 'lc2', status: 'active', started_at: '2026-11-01T10:00:00Z', client: { id: 'cc2', full_name: 'Лена', avatar_url: null } }];
  const misses = { data: [{ client_id: 'cc1', missed: 3, done: 5, last_missed: ld(-1) }, { client_id: 'cc2', missed: 0, done: 7, last_missed: null }], error: null };
  for (const width of [1280, 390]) {
    const { page, ctx, errors } = await open(BASE + '#/trainees', { hashValid: true, user: trainer, storedSession: true, profile: tProfile,
      tables: { trainer_clients: structuredClone(links), client_invitations: [] }, rpc: { list_checkin_misses: misses } });
    await page.setViewportSize({ width, height: 900 });
    await page.locator('[data-trainee-row="cc1"] [data-checkin-misses]').waitFor({ timeout: 8000 });
    check(`CJ ${width}px trainer: «Пропущено чек-инов: 3» on Катя, nothing on Лена, list_checkin_misses(14)`,
      (await page.textContent('[data-trainee-row="cc1"] [data-checkin-misses]')).includes('Пропущено чек-инов: 3')
      && await page.locator('[data-trainee-row="cc2"] [data-checkin-misses]').count() === 0
      && (await calls(page)).find(([k]) => k === 'rpc.list_checkin_misses')?.[1]?.p_days === 14);
    check(`CJ ${width}px trainer list: no horizontal overflow`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    check(`CJ ${width}px trainer list: no page errors`, errors.length === 0, errors.join('; '));
    await ctx.close();
  }
  for (const width of [1280, 390]) {
    const rows = [
      { schedule_id: 'sch1', trainer_id: 'tc1', title: 'Утро', frequency: 'daily', due_on: ld(0), status: 'due', response_id: null, submitted_at: null, answers: null, questions: Q, reviewed_at: null },
      { schedule_id: 'sch1', trainer_id: 'tc1', title: 'Утро', frequency: 'daily', due_on: ld(-1), status: 'missed', response_id: null, submitted_at: null, answers: null, questions: Q, reviewed_at: null },
      { schedule_id: 'sch1', trainer_id: 'tc1', title: 'Утро', frequency: 'daily', due_on: ld(-2), status: 'done', response_id: 'r2', submitted_at: iso(40), answers: { q1: 4 }, questions: Q, reviewed_at: null }];
    const { page, ctx, errors } = await open(BASE + '#/trainees/cc1', { hashValid: true, user: trainer, storedSession: true, profile: tProfile,
      tables: { trainer_clients: structuredClone(links), client_packages: [], checkin_templates: [],
        checkin_schedules: [{ id: 'sch1', client_id: 'cc1', trainer_id: 'tc1', template_id: null, title: 'Утро', questions_snapshot: Q, frequency: 'daily', weekdays: null,
          remind_at: '09:00', starts_on: ld(-2), ends_on: null, is_active: true, created_at: '2026-12-10T10:00:00Z' }] },
      checkinRows: rows, rpc: { get_trainee_progress: { data: { client_id: 'cc1', upcoming: [], recent: [], weight: [], weeks: [], streak_weeks: 0 }, error: null } } });
    await page.setViewportSize({ width, height: 900 });
    await page.locator('[data-checkin-strip]').waitFor({ timeout: 8000 });
    const st = (d) => page.getAttribute(`[data-strip-day="${d}"]`, 'data-strip-status');
    check(`CJ ${width}px trainer card: the 14-day strip — today waits, yesterday missed, before done, earlier none`,
      await page.locator('[data-strip-day]').count() === 14 && await st(ld(0)) === 'due' && await st(ld(-1)) === 'missed'
      && await st(ld(-2)) === 'done' && await st(ld(-5)) === 'none' && (await page.textContent('.checkin-strip-note')).includes('отправлено 1, пропущено 1'));
    check(`CJ ${width}px trainer card: no horizontal overflow`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, `checkin-strip-${width}.png`), fullPage: true });
    check(`CJ ${width}px trainer card: no page errors`, errors.length === 0, errors.join('; '));
    await ctx.close();
  }
  {
    const queue = [
      { kind: 'checkin', id: 'resp-1', client_id: 'cc1', client_name: 'Катя', client_avatar_url: null, submitted_at: iso(20), title: 'Утро', scheduled_on: ld(-1),
        summary: { questions: Q, answers: { q1: 4, q2: 69.5 } } },
      { kind: 'workout', id: 'ws-1', client_id: 'cc2', client_name: 'Лена', client_avatar_url: null, submitted_at: iso(2), title: 'Ноги', scheduled_on: null,
        summary: { sets_done: 6, sets_planned: 6, effort: 7, energy: 3, fatigue: 3, next_load: 'same', comment: null, progress: [] } }];
    const { page, ctx, errors } = await open(BASE + '#/review', { hashValid: true, user: trainer, storedSession: true, profile: tProfile,
      tables: { trainer_clients: structuredClone(links), client_invitations: [] }, reviewQueue: structuredClone(queue) });
    await page.locator('[data-review-item="resp-1"]').waitFor({ timeout: 8000 });
    const text = await page.textContent('[data-review-item="resp-1"]');
    check('CJ review: the check-in item — «Чек-ин «Утро»», answers «Сон: 4 из 5», «Вес: 69,5 кг», opens the client card',
      text.includes('Чек-ин «Утро» за') && text.includes('Сон: 4 из 5') && text.includes('Вес: 69,5 кг')
      && await page.getAttribute('[data-review-item="resp-1"] a.btnlink', 'href') === '#/trainees/cc1'
      && await page.getAttribute('[data-review-item="resp-1"]', 'data-review-kind') === 'checkin');
    check('CJ review: the filter offers «Чек-ины»', (await page.$$eval('[data-review-filter-kind] option', (o) => o.map((x) => x.textContent))).includes('Чек-ины'));
    await page.selectOption('[data-review-filter-kind]', 'checkin');
    await page.waitForFunction(() => !document.querySelector('[data-review-item="ws-1"]'), null, { timeout: 8000 });
    check('CJ review: the «Чек-ины» filter leaves only the check-in', await page.locator('[data-review-item]').count() === 1);
    await page.click('[data-review-item="resp-1"] [data-review-done]');
    await page.waitForFunction(() => window.__stub.calls.some(([k]) => k === 'rpc.mark_reviewed'), null, { timeout: 8000 });
    const marked = (await calls(page)).find(([k]) => k === 'rpc.mark_reviewed')[1];
    check('CJ review: «Разобрано» → mark_reviewed(checkin, resp-1) and a toast', marked.p_kind === 'checkin' && marked.p_id === 'resp-1'
      && (await page.textContent('#toast')).includes('Чек-ин разобран'));
    check('CJ review: no page errors', errors.length === 0, errors.join('; '));
    await ctx.close();
  }
  {
    const rows = [{ schedule_id: 'sch1', trainer_id: 'tc1', title: 'Утро', frequency: 'daily', due_on: ld(0), status: 'due', response_id: null, submitted_at: null, answers: null, questions: Q, reviewed_at: null }];
    const client = { id: 'cc1', email: 'cc1@example.com', user_metadata: { account_role: 'client' } };
    const { page, ctx, errors } = await open(BASE + '#/client', { hashValid: true, user: client, storedSession: true, sessions: {},
      profile: { id: 'cc1', account_role: 'client', full_name: 'Катя' },
      tables: { trainer_clients: [{ id: 'lc1', started_at: '2026-12-01T10:00:00Z', trainer: { id: 'tc1', full_name: 'Тренер Ч', avatar_url: null } }],
        checkin_schedules: [{ id: 'sch1', title: 'Утро' }] },
      checkinRows: rows, rpc: { get_trainee_progress: { data: { client_id: 'cc1', upcoming: [], recent: [], weight: [], weeks: [], streak_weeks: 0 }, error: null } } });
    await page.locator('[data-checkin-today="sch1"]').waitFor({ timeout: 8000 });
    const before = (await calls(page)).filter(([k]) => k === 'rpc.list_checkins').length;
    await page.evaluate(() => window.__stub.realtime.filter((h) => h.table === 'notifications')
      .forEach((h) => h.cb({ new: { id: 'n1', kind: 'checkin_due', checkin_schedule_id: 'sch1', checkin_due_on: new Date().toISOString().slice(0, 10) } })));
    await page.waitForFunction(() => (document.getElementById('toast')?.textContent || '').includes('чек-ин'), null, { timeout: 8000 });
    check('CJ client: the reminder toast «Пора заполнить чек-ин «Утро»»', (await page.textContent('#toast')).includes('Пора заполнить чек-ин «Утро»'));
    await page.waitForFunction((n) => window.__stub.calls.filter(([k]) => k === 'rpc.list_checkins').length > n, before, { timeout: 8000 });
    check('CJ client: the reminder reloads «Чек-ин на сегодня»', true);
    check('CJ client: no page errors', errors.length === 0, errors.join('; '));
    await ctx.close();
  }
}
// V. Раунд 4, этап 2, пункт 3 (v1.22.0, флаг exerciseDemoVideo): «Видео-пример» — the trainer sets a link per
// exercise in the assigned workout; the client sees «▶ Как выполнять» (the workout link, else the catalogue
// link; other https links open in a new tab); the owner sets a link on an own catalogue exercise.
{
  const sets = (n, reps, w, p) => Array.from({ length: n }, (_, k) => ({ id: `${p}${k + 1}`, set_number: k + 1, target_reps: reps, target_weight_kg: w, reps: null, weight_kg: null, is_completed: false }));
  const exercise = (id, name, owner = null, video = null) => ({ id, name, name_en: '', owner_id: owner, muscle_group: 'Спина', muscle_groups: ['back'], is_archived: false, video_url: video });
  const session = () => ({ id: 'sv1', title: 'Спина V', scheduled_on: SOON, status: 'planned', client_id: 'cv1', trainer_id: 'tv1', source: 'trainer',
    session_exercises: [
      { id: 'sve1', exercise_id: 'va', name: 'Тяга штанги', position: 1, notes: null, recommendation: null, video_url: null, exercises: { video_url: null }, session_sets: sets(3, 8, '50.00', 'a') },
      { id: 'sve2', exercise_id: 'vb', name: 'Подтягивания', position: 2, notes: null, recommendation: null, video_url: null, exercises: { video_url: 'https://vimeo.com/76979871' }, session_sets: sets(3, 8, null, 'b') },
      { id: 'sve3', exercise_id: 'vc', name: 'Гиперэкстензия', position: 3, notes: null, recommendation: null, video_url: 'https://example.com/hyper.mp4', exercises: { video_url: null }, session_sets: sets(2, 15, null, 'c') },
    ] });
  const tables = { trainer_clients: [{ id: 'lv1', status: 'active', started_at: '2026-12-14T10:00:00Z', client: { id: 'cv1', full_name: 'Вера' } }],
    exercises: [exercise('va', 'Тяга штанги'), exercise('vb', 'Подтягивания'), exercise('vc', 'Гиперэкстензия')] };
  const progress = { data: { client_id: 'cv1', upcoming: [{ id: 'sv1', title: 'Спина V', scheduled_on: SOON, status: 'planned' }], recent: [], weight: [], weeks: [], streak_weeks: 0 }, error: null };
  for (const width of [1280, 390]) {
    const trainer = { id: 'tv1', email: 'tv1@example.com', user_metadata: { account_role: 'trainer' } };
    const { page, ctx, errors } = await open(BASE + '#/trainees/cv1/sessions/sv1', { hashValid: true, user: trainer, storedSession: true, sessions: { sv1: session() }, tables: structuredClone(tables),
      profile: { id: 'tv1', account_role: 'trainer', full_name: 'Тренер V', trainer_verified_at: '2026-12-01T00:00:00Z' }, rpc: { get_trainee_progress: progress } });
    await page.setViewportSize({ width, height: 900 });
    await page.getByRole('button', { name: 'Редактировать тренировку' }).click();
    await page.waitForSelector('.exBlock [data-ex-field="video"]', { timeout: 8000 });
    check(`V ${width}px trainer: «Видео-пример (ссылка)» under every exercise, the stored link filled in`, await page.locator('[data-ex-field="video"]').count() === 3
      && await page.inputValue('.exBlock >> nth=2 >> [data-ex-field="video"]') === 'https://example.com/hyper.mp4');
    await page.locator('.exBlock').nth(0).getByLabel('Видео-пример (ссылка)').fill('http://youtu.be/abcDEF12345');
    await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
    await page.waitForFunction(() => /https:\/\//.test(document.querySelector('#app')?.textContent || ''), null, { timeout: 8000 });
    check(`V ${width}px trainer: a non-https link — a message with the exercise, nothing sent`, (await page.textContent('#app')).includes('«Тяга штанги»')
      && !(await calls(page)).some(([k]) => k === 'rpc.update_assigned_session'));
    await page.locator('.exBlock').nth(0).getByLabel('Видео-пример (ссылка)').fill('https://youtu.be/abcDEF12345');
    await page.getByRole('button', { name: 'Сохранить', exact: true }).click();
    await page.waitForFunction(() => window.__stub.calls.some(([k]) => k === 'rpc.update_assigned_session'), null, { timeout: 8000 });
    const sent = (await calls(page)).find(([k]) => k === 'rpc.update_assigned_session')[1].p_exercises;
    check(`V ${width}px trainer: update_assigned_session — the new link on exercise 1, the kept link on 3, none on 2`,
      sent[0].video_url === 'https://youtu.be/abcDEF12345' && !('video_url' in sent[1]) && sent[2].video_url === 'https://example.com/hyper.mp4', JSON.stringify(sent.map((e) => e.video_url)));
    check(`V ${width}px trainer: no page errors`, errors.length === 0, errors.join('; '));
    await ctx.close();
  }
  for (const width of [390, 1280]) {
    const s = session();
    s.session_exercises[0].video_url = 'https://youtu.be/abcDEF12345';
    const client = { id: 'cv1', email: 'cv1@example.com', user_metadata: { account_role: 'client' } };
    const { page, ctx, errors } = await open(BASE + '#/client/sessions/sv1/exercises/sve1', { hashValid: true, user: client, storedSession: true, sessions: { sv1: s },
      profile: { id: 'cv1', account_role: 'client', full_name: 'Вера' },
      tables: { trainer_clients: [{ id: 'lv1', started_at: '2026-12-14T10:00:00Z', trainer: { id: 'tv1', full_name: 'Тренер V', avatar_url: null } }] },
      rpc: { get_trainee_progress: progress, get_last_exercise_fact: { data: null, error: null } } });
    await page.setViewportSize({ width, height: 900 });
    await page.waitForSelector('[data-session-exercise="sve1"] [data-ex-video-toggle]', { timeout: 8000 });
    const btn = page.locator('[data-ex-video-toggle="sve1"]');
    const bb = await btn.boundingBox();
    check(`V ${width}px client: «▶ Как выполнять» (closed, no player), ≥ 44 px`, (await btn.textContent()).includes('Как выполнять') && await btn.getAttribute('aria-expanded') === 'false'
      && await page.locator('.ex-video-frame iframe').count() === 0 && !!bb && bb.height >= 44);
    await btn.click();
    await page.waitForSelector('.ex-video-frame iframe', { timeout: 8000 });
    check(`V ${width}px client: the player opens in place — youtube-nocookie, sandboxed`,
      await page.getAttribute('.ex-video-frame iframe', 'src') === 'https://www.youtube-nocookie.com/embed/abcDEF12345?rel=0'
      && (await page.getAttribute('.ex-video-frame iframe', 'sandbox')).includes('allow-scripts') && await page.getAttribute('[data-ex-video-toggle="sve1"]', 'aria-expanded') === 'true');
    check(`V ${width}px client: the player fits the screen`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, `exercise-video-${width}.png`), fullPage: true });
    await page.click('[data-ex-video-toggle="sve1"]');
    await page.waitForFunction(() => !document.querySelector('.ex-video-frame'), null, { timeout: 8000 });
    check(`V ${width}px client: «✕ Скрыть видео» closes it`, true);
    await page.click('[data-ex-next]');
    await page.waitForSelector('[data-session-exercise="sve2"] [data-ex-video-toggle]', { timeout: 8000 });
    await page.click('[data-ex-video-toggle="sve2"]');
    await page.waitForSelector('.ex-video-frame iframe', { timeout: 8000 });
    check(`V ${width}px client: no workout link → the catalogue link (Vimeo)`, (await page.getAttribute('.ex-video-frame iframe', 'src')).startsWith('https://player.vimeo.com/video/76979871'));
    await page.click('[data-ex-next]');
    await page.waitForSelector('[data-session-exercise="sve3"]', { timeout: 8000 });
    check(`V ${width}px client: another https link opens in a new tab`, await page.getAttribute('[data-ex-video="link"] a', 'href') === 'https://example.com/hyper.mp4'
      && await page.getAttribute('[data-ex-video="link"] a', 'target') === '_blank' && (await page.getAttribute('[data-ex-video="link"] a', 'rel')).includes('noopener'));
    check(`V ${width}px client: no page errors`, errors.length === 0, errors.join('; '));
    await ctx.close();
  }
  for (const width of [1280, 390]) {
    const user = { id: 'tv2', email: 'tv2@example.com', user_metadata: {} };
    const { page, ctx, errors } = await open(BASE + '#/catalogue', { hashValid: true, user, storedSession: true,
      profile: { id: 'tv2', account_role: 'trainer', full_name: 'Тренер V2' },
      tables: { exercises: [exercise('vo1', 'Моя тяга', 'tv2'), exercise('vg1', 'Общая тяга', null, 'https://vimeo.com/76979871')], muscle_groups: [{ code: 'neck' }] } });
    await page.setViewportSize({ width, height: 900 });
    await page.waitForSelector('#dba-exercise-cards .dba-card[data-id="vo1"] [data-own-video]', { timeout: 10000 });
    check(`V ${width}px catalogue: a card with a link shows «▶ Видео-пример»; own card — «Добавить видео-пример»; not on a global one`,
      await page.getAttribute('.dba-card[data-id="vg1"] [data-card-video]', 'href') === 'https://vimeo.com/76979871'
      && (await page.textContent('.dba-card[data-id="vo1"] [data-own-video]')).includes('Добавить') && await page.locator('.dba-card[data-id="vg1"] [data-own-video]').count() === 0);
    await page.click('.dba-card[data-id="vo1"] [data-own-video]');
    await page.fill('[data-video-edit="vo1"] input', 'ftp://bad');
    await page.click('[data-video-edit="vo1"] button[type="submit"]');
    check(`V ${width}px catalogue: a bad link — a message, nothing saved`, (await page.textContent('[data-video-edit="vo1"] [role="alert"]')).includes('https://')
      && !(await calls(page)).some(([k]) => k === 'exercises.update'));
    await page.fill('[data-video-edit="vo1"] input', 'https://rutube.ru/video/0123456789abcdef0123456789abcdef/');
    await page.click('[data-video-edit="vo1"] button[type="submit"]');
    await page.waitForSelector('.dba-card[data-id="vo1"] [data-card-video]', { timeout: 8000 });
    const upd = (await calls(page)).find(([k]) => k === 'exercises.update')?.[1];
    check(`V ${width}px catalogue: saved — exercises.update(video_url), the card shows the link and «Изменить видео-пример»`,
      upd?.video_url === 'https://rutube.ru/video/0123456789abcdef0123456789abcdef/' && (await page.textContent('.dba-card[data-id="vo1"] [data-own-video]')).includes('Изменить'));
    if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, `catalogue-video-${width}.png`), fullPage: false });
    check(`V ${width}px catalogue: no page errors`, errors.length === 0, errors.join('; '));
    await ctx.close();
  }
}
// CW. Раунд 4, этап 2, пункт 7 (DBA-M11 v1.24.0, флаг trainerCalendar): «Календарь» тренера — the week of every
// active client (time, client, title, status), week navigation, the client filter, «＋» on a day → the assign
// screen with that date and back to the calendar, «Перенести» in the opened workout.
{
  const now = new Date(), today = isoDay(now), week = isoWeek(now), days = weekDays(week), next = shiftWeek(week, 1), nextDays = weekDays(next);
  const other = days.find((d) => d !== today);
  const at = (day, h, m) => { const [y, mo, d] = day.split('-').map(Number); return new Date(y, mo - 1, d, h, m).toISOString(); };
  const weekRows = () => [
    { id: 'cs1', client_id: 'cl1', client_name: 'Анна Календарь', client_avatar_url: null, title: 'Ноги', scheduled_on: today, scheduled_at: at(today, 18, 30), status: 'planned', source: 'trainer', completed_at: null },
    { id: 'cs2', client_id: 'cl2', client_name: 'Борис Календарь', client_avatar_url: null, title: 'Спина', scheduled_on: other, scheduled_at: null, status: 'completed', source: 'trainer', completed_at: at(other, 9, 0) },
    { id: 'cs3', client_id: 'cl2', client_name: 'Борис Календарь', client_avatar_url: null, title: 'Грудь', scheduled_on: nextDays[2], scheduled_at: null, status: 'planned', source: 'trainer', completed_at: null },
  ];
  const sets = (n, p) => Array.from({ length: n }, (_, k) => ({ id: `${p}${k + 1}`, set_number: k + 1, target_reps: 10, target_weight_kg: '40.00', reps: null, weight_kg: null, is_completed: false }));
  const session = () => ({ id: 'cs1', title: 'Ноги', scheduled_on: today, scheduled_at: at(today, 18, 30), status: 'planned', client_id: 'cl1', trainer_id: 'tc1', source: 'trainer',
    session_exercises: [{ id: 'cse1', exercise_id: 'ce1', name: 'Присед', position: 1, notes: null, recommendation: null, video_url: null, exercises: { video_url: null }, session_sets: sets(3, 'c') }] });
  const tables = () => ({
    trainer_clients: [{ id: 'lc1', status: 'active', started_at: '2026-12-01T10:00:00Z', client: { id: 'cl1', full_name: 'Анна Календарь' } },
      { id: 'lc2', status: 'active', started_at: '2026-12-01T10:00:00Z', client: { id: 'cl2', full_name: 'Борис Календарь' } }],
    workout_templates: [{ id: 'ct1', title: 'Шаблон Календаря', is_draft: false, is_archived: false, updated_at: '2026-12-20T10:00:00Z', workout_template_exercises: [{ id: 'cte1', exercise_id: 'ce1', exercises: { name: 'Присед' } }] }],
    exercises: [{ id: 'ce1', name: 'Присед', name_en: '', owner_id: null, muscle_group: 'Ноги', muscle_groups: ['legs'], is_archived: false, video_url: null }],
  });
  const progress = { data: { client_id: 'cl1', upcoming: [], recent: [], weight: [], weeks: [], streak_weeks: 0 }, error: null };
  const trainer = { id: 'tc1', email: 'tc1@example.com', user_metadata: { account_role: 'trainer' } };
  const rangeCalls = async (page) => (await calls(page)).filter(([k]) => k === 'rpc.list_trainer_week').map(([, a]) => `${a.p_from}..${a.p_to}`);
  for (const width of [1280, 390]) {
    const { page, ctx, errors } = await open(BASE + '#/calendar', { hashValid: true, user: trainer, storedSession: true, sessions: { cs1: session() }, tables: tables(), weekRows: weekRows(),
      profile: { id: 'tc1', account_role: 'trainer', full_name: 'Тренер Календаря', trainer_verified_at: '2026-12-01T00:00:00Z' },
      rpc: { get_trainee_progress: progress, create_session_from_template: { data: 'cs-new', error: null } } });
    await page.setViewportSize({ width, height: 900 });
    await page.waitForSelector('[data-cal-grid] [data-cal-item="cs1"]', { timeout: 10000 });
    check(`CW ${width}px: the menu has «Календарь» (current page), before «Мои тренировки»`, await page.evaluate(() => {
      const links = [...document.querySelectorAll('#nav a')]; const i = links.findIndex((a) => a.getAttribute('href') === '#/calendar');
      return i > 0 && links[i].getAttribute('aria-current') === 'page' && links[i + 1]?.getAttribute('href') === '#/workouts'; }));
    check(`CW ${width}px: this week (${week}), 7 days Monday first, one list_trainer_week call for Monday..Sunday`,
      await page.getAttribute('[data-cal-week]', 'data-cal-week') === week && await page.locator('[data-cal-day]').count() === 7
      && await page.getAttribute('[data-cal-day] >> nth=0', 'data-cal-day') === days[0] && (await rangeCalls(page)).join() === `${days[0]}..${days[6]}`, (await rangeCalls(page)).join());
    const item = await page.textContent('[data-cal-item="cs1"]');
    check(`CW ${width}px: an item has the time, the client, the title and the status`, /18:30/.test(item) && item.includes('Анна Календарь') && item.includes('Ноги')
      && item.includes('запланирована') && await page.getAttribute('[data-cal-item="cs2"]', 'data-cal-status') === 'done');
    check(`CW ${width}px: the week's totals`, /За неделю: 2 · выполнено 1 · просрочено 0 · впереди 1/.test((await page.textContent('[data-cal-summary]')).replace(/\s+/g, ' ')));
    check(`CW ${width}px: no «＋» without a client, the hint says to pick one`, await page.locator('[data-cal-add]').count() === 0 && (await page.textContent('[data-calendar]')).includes('выберите клиента'));
    const layout = await page.evaluate((t) => {
      const secs = [...document.querySelectorAll('[data-cal-day]')].map((e) => ({ day: e.getAttribute('data-cal-day'), r: e.getBoundingClientRect() }));
      const todayBox = secs.find((x) => x.day === t).r;
      return { sameRow: Math.abs(secs[0].r.top - secs[6].r.top) < 2, todayFirst: secs.every((x) => x.r.top >= todayBox.top - 1),
        overflow: document.documentElement.scrollWidth > innerWidth + 1, minTap: Math.min(...[...document.querySelectorAll('.cal-item,.cal-nav a')].map((e) => e.getBoundingClientRect().height)) };
    }, today);
    check(`CW ${width}px: layout — ${width > 900 ? '7 columns in one row' : 'a list with today on top'}, no horizontal scroll, taps ≥ 44 px`,
      (width > 900 ? layout.sameRow : layout.todayFirst && !layout.sameRow) && !layout.overflow && layout.minTap >= 44, JSON.stringify(layout));
    if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, `calendar-${width}.png`), fullPage: true });
    await page.click('[data-cal-next]');
    await page.waitForSelector('[data-cal-item="cs3"]', { timeout: 8000 });
    check(`CW ${width}px: «Неделя →» — the next week from the server`, await page.evaluate(() => location.hash) === `#/calendar?week=${next}`
      && (await rangeCalls(page)).at(-1) === `${nextDays[0]}..${nextDays[6]}` && await page.locator('[data-cal-item="cs1"]').count() === 0);
    await page.click('[data-cal-today]');
    await page.waitForSelector('[data-cal-item="cs1"]', { timeout: 8000 });
    await page.selectOption('[data-cal-client]', 'cl1');
    await page.waitForFunction(() => /client=cl1/.test(location.hash) && document.querySelectorAll('[data-cal-add]').length === 7, null, { timeout: 8000 });
    check(`CW ${width}px: the client filter — only that client, «＋» on every day`, await page.locator('[data-cal-item="cs2"]').count() === 0
      && await page.locator('[data-cal-item="cs1"]').count() === 1);
    const addDay = days[3];
    await page.click(`[data-cal-add="${addDay}"]`);
    await page.waitForSelector('#assignDate', { timeout: 8000 });
    check(`CW ${width}px: «＋» opens «Назначить тренировку» with that day and «← Календарь»`, await page.inputValue('#assignDate') === addDay
      && await page.locator('[data-assign-back-calendar]').count() === 1);
    await page.getByRole('button', { name: 'Назначить тренировку' }).click();
    await page.waitForFunction((w) => location.hash === `#/calendar?week=${w}&client=cl1`
      && window.__stub.calls.filter(([k]) => k === 'rpc.list_trainer_week').length >= 4, week, { timeout: 8000 }).catch(() => {});
    const assigned = (await calls(page)).find(([k]) => k === 'rpc.create_session_from_template')?.[1];
    check(`CW ${width}px: assigned on that day, back in the calendar (the week reloads)`, assigned?.p_scheduled_on === addDay && assigned?.p_client_id === 'cl1'
      && (await rangeCalls(page)).length === 4, JSON.stringify(assigned) + ' ' + (await rangeCalls(page)).join());
    await page.waitForSelector('[data-cal-item="cs1"]', { timeout: 8000 });
    await page.click('[data-cal-item="cs1"]');
    await page.waitForSelector('[data-reschedule="cs1"] input[name="day"]', { timeout: 8000 });
    check(`CW ${width}px: the opened workout has «Перенести» with its day`, await page.inputValue('[data-reschedule="cs1"] input[name="day"]') === today);
    await page.click('[data-reschedule="cs1"] button[type="submit"]');
    await page.waitForSelector('[data-reschedule="cs1"] [role="alert"]', { timeout: 8000 });
    check(`CW ${width}px: the same day — a message, nothing sent`, !(await calls(page)).some(([k]) => k === 'rpc.reschedule_assigned_session'));
    const moveTo = isoDay(now, 1);
    await page.fill('[data-reschedule="cs1"] input[name="day"]', moveTo);
    await page.click('[data-reschedule="cs1"] button[type="submit"]');
    await page.waitForFunction((d) => document.querySelector('[data-reschedule="cs1"] input[name="day"]')?.value === d, moveTo, { timeout: 8000 });
    const moved = (await calls(page)).filter(([k]) => k === 'rpc.reschedule_assigned_session');
    check(`CW ${width}px: «Перенести» — reschedule_assigned_session(the day) only; the exercises are not rewritten`, moved.length === 1 && moved[0][1].p_on === moveTo
      && moved[0][1].p_session_id === 'cs1' && !(await calls(page)).some(([k]) => k === 'rpc.update_assigned_session'));
    await page.evaluate((w) => { location.hash = `#/calendar?week=${w}`; }, isoWeek(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)));
    await page.waitForSelector(`[data-cal-day="${moveTo}"] [data-cal-item="cs1"]`, { timeout: 8000 });
    check(`CW ${width}px: the calendar shows the workout on the new day`, true);
    check(`CW ${width}px: no page errors`, errors.length === 0, errors.join('; '));
    await ctx.close();
  }
  {
    const client = { id: 'cl1', email: 'cl1@example.com', user_metadata: { account_role: 'client' } };
    const { page, ctx, errors } = await open(BASE + '#/calendar', { hashValid: true, user: client, storedSession: true, profile: { id: 'cl1', account_role: 'client', full_name: 'Анна' },
      tables: { trainer_clients: [] }, weekRows: weekRows() });
    await page.waitForFunction(() => /Раздел доступен тренеру/.test(document.querySelector('#app')?.textContent || ''), null, { timeout: 8000 });
    check('CW client: «Календарь» is not in the menu and the screen is for trainers', await page.locator('#nav a[href="#/calendar"]').count() === 0
      && !((await calls(page)) ?? []).some(([k]) => k === 'rpc.list_trainer_week'));
    check('CW client: no page errors', errors.length === 0, errors.join('; '));
    await ctx.close();
  }
}
// PT. Раунд 5 (DBA-M16 v1.25.0, флаг packageTemplates): «Мои тренировки» и «Мои пакеты» из базы — the list, edit,
// a new package with repeats, sessions and term, the active switch, duplicate, «Перенести из этого браузера»; flag
// off = the prototype in the browser, no database calls.
{
  const tables = () => ({
    exercises: [{ id: 'pe1', name: 'Присед БД', name_en: '', owner_id: null, muscle_group: 'Ноги', muscle_groups: ['legs'], is_archived: false, video_url: null }],
    workout_templates: [{ id: 'pw1', title: 'Ноги из базы', is_draft: false, is_archived: false, updated_at: '2026-12-21T10:00:00Z',
      workout_template_exercises: [{ id: 'pwe1', position: 1, exercise_id: 'pe1', target_sets: 4, target_reps: 8, target_weight_kg: '60.00', notes: null, recommendation: null, video_url: null, exercises: { name: 'Присед БД' } }] }],
    package_templates: [{ id: 'pp1', title: 'Пакет из базы', sessions_total: 8, valid_days: 14, note: null, is_active: true, updated_at: '2026-12-21T10:00:00Z',
      package_template_workouts: [{ position: 1, workout_template_id: 'pw1' }, { position: 2, workout_template_id: 'pw1' }] }],
  });
  const trainer = { id: 'tp1', email: 'tp1@example.com', user_metadata: { account_role: 'trainer' } };
  const profile = { id: 'tp1', account_role: 'trainer', full_name: 'Тренер Пакетов', trainer_verified_at: '2026-12-01T00:00:00Z' };
  const rpcs = async (page, fn) => (await calls(page)).filter(([k]) => k === 'rpc.' + fn).map(([, a]) => a);
  for (const width of [1280, 390]) {
    const { page, ctx, errors } = await open(BASE + '#/workouts', { hashValid: true, user: trainer, storedSession: true, profile, tables: tables() });
    await page.setViewportSize({ width, height: 900 });
    await page.waitForSelector('.workoutItem', { timeout: 10000 });
    const list = await page.textContent('#app');
    check(`PT ${width}px: «Мои тренировки» come from the database, not the prototype`, list.includes('Ноги из базы') && list.includes('Присед БД · 4×8 · 60 кг') && !list.includes('Тренировка ног'), list.slice(0, 200));
    check(`PT ${width}px: nothing to move — no «Перенести» banner (the seed has no catalogue exercises)`, !(await page.locator('[data-tpl-import]').count()));
    // edit a workout → save_workout_template with the id
    await page.click('.workoutItem');
    await page.waitForFunction(() => location.hash === '#/workouts/pw1');
    await page.fill('#workoutTitle, input[oninput*="updDraftTitle"]', 'Ноги из базы v2');
    await page.getByRole('button', { name: 'Сохранить изменения' }).click();
    await page.waitForFunction(() => location.hash === '#/workouts' && document.querySelector('.workoutItem')?.textContent.includes('v2'), null, { timeout: 8000 });
    const sw = await rpcs(page, 'save_workout_template');
    check(`PT ${width}px: editing saves to the database by id, catalogue exercise kept`, sw.length === 1 && sw[0].p_id === 'pw1' && sw[0].p_title === 'Ноги из базы v2'
      && sw[0].p_exercises[0].exercise_id === 'pe1' && sw[0].p_exercises[0].target_sets === 4, JSON.stringify(sw));
    // packages
    await page.evaluate(() => { location.hash = '#/packages'; });
    await page.waitForSelector('[data-pkg="pp1"]', { timeout: 8000 });
    const tile = await page.textContent('[data-pkg="pp1"]');
    check(`PT ${width}px: the package tile — workouts ×2, «8 занятий · 14 дней»`, tile.includes('Пакет из базы') && tile.includes('×2') && tile.includes('8 занятий · 14 дней'), tile);
    if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, `package-templates-list-${width}.png`), fullPage: true });
    await page.click('[data-pkg="pp1"] .pkgToggle');
    await page.waitForFunction(() => document.querySelector('[data-pkg="pp1"]')?.classList.contains('is-off'), null, { timeout: 8000 });
    check(`PT ${width}px: the switch calls set_package_template_active(false)`, JSON.stringify(await rpcs(page, 'set_package_template_active')) === JSON.stringify([{ p_id: 'pp1', p_active: false }]));
    // duplicate → editor of the copy → sessions 10 → save
    await page.click('[data-pkg="pp1"]');
    await page.waitForFunction(() => location.hash === '#/packages/pp1');
    await page.getByRole('button', { name: '⧉ Дублировать пакет' }).click();
    await page.waitForSelector('#pkgEditSessions', { timeout: 8000 });
    check(`PT ${width}px: duplicate opens the copy «(копия)» with its term`, (await page.inputValue('#pkgEditName')) === 'Пакет из базы (копия)' && (await page.inputValue('#pkgEditDays')) === '14'
      && (await page.inputValue('#pkgEditSessions')) === '8', await page.inputValue('#pkgEditName'));
    await page.fill('#pkgEditSessions', '10');
    await page.getByRole('button', { name: /Сохранить/ }).first().click();
    await page.waitForFunction(() => /^#\/packages\/pt-new-/.test(location.hash) && !location.hash.endsWith('/edit'), null, { timeout: 8000 });
    const sp = await rpcs(page, 'save_package_template');
    check(`PT ${width}px: the copy is saved with 10 sessions, the same workouts`, sp.length === 1 && sp[0].p_sessions_total === 10 && sp[0].p_valid_days === 14
      && JSON.stringify(sp[0].p_workout_ids) === '["pw1","pw1"]' && sp[0].p_title === 'Пакет из базы (копия)', JSON.stringify(sp));
    check(`PT ${width}px: the opened copy shows «10 занятий · 14 дней»`, (await page.textContent('[data-pkg-terms]')).includes('10 занятий · 14 дней'));
    // a new package: the workout twice, term 21 days
    await page.evaluate(() => { location.hash = '#/packages/new'; });
    await page.waitForSelector('#pkgNewName');
    await page.fill('#pkgNewName', 'Три недели');
    await page.fill('#pt_pw1', '3');
    await page.fill('#pkgNewDays', '21');
    if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, `package-templates-new-${width}.png`), fullPage: true });
    await page.getByRole('button', { name: 'Создать пакет' }).click();
    await page.waitForFunction(() => /^#\/packages\/pt-new-/.test(location.hash) && document.querySelector('[data-pkg-terms]')?.textContent.includes('21 день'), null, { timeout: 8000 });
    const np = (await rpcs(page, 'save_package_template')).at(-1);
    check(`PT ${width}px: a new package — 3 repeats, sessions by default, 21 days`, np.p_id === null && np.p_title === 'Три недели' && np.p_sessions_total === null && np.p_valid_days === 21
      && JSON.stringify(np.p_workout_ids) === '["pw1","pw1","pw1"]', JSON.stringify(np));
    check(`PT ${width}px: no page errors`, errors.length === 0, errors.join('; '));
    await ctx.close();
  }
  // «Перенести из этого браузера»: a prototype workout with a catalogue exercise and its package move; a hand-typed one stays.
  {
    const { page, ctx, errors } = await open(BASE + '#/packages', { hashValid: true, user: trainer, storedSession: true, profile, tables: tables() });
    await page.waitForSelector('[data-pkg="pp1"]', { timeout: 10000 });
    await page.evaluate(() => {
      /* global S, save, render */
      S.trainerWorkouts.unshift({ id: 'twx', title: 'Локальная из каталога', exercises: [{ name: 'Присед БД', exerciseId: 'pe1', sets: '3', reps: '10', weight: '', note: '' }] });
      S.packageTemplates.unshift({ id: 'ptx', name: 'Локальный пакет', workoutIds: ['twx', 'twx'], active: true });
      save(); render();
    });
    await page.waitForSelector('[data-tpl-import] button', { timeout: 5000 });
    await page.click('[data-tpl-import] button');
    await page.waitForSelector('[data-tpl-import-result]', { timeout: 8000 });
    const msg = await page.textContent('[data-tpl-import-result]');
    check('PT import: the report says what moved and what stayed', msg.includes('Перенесено: 1 тренировка, 1 пакет') && msg.includes('«Тренировка ног»') && msg.includes('«Пакет две недели · тренировка ног»'), msg);
    const pk = (await rpcs(page, 'save_package_template')).at(-1);
    check('PT import: the moved package keeps the repeat of the moved workout', pk?.p_title === 'Локальный пакет' && pk.p_workout_ids.length === 2 && pk.p_workout_ids[0] === pk.p_workout_ids[1]
      && pk.p_workout_ids[0].startsWith('wt-new-'), JSON.stringify(pk));
    check('PT import: the moved package is in the list, the banner button is gone', (await page.textContent('#app')).includes('Локальный пакет') && !(await page.locator('[data-tpl-import] button').count()));
    check('PT import: the browser copy stays (nothing deleted locally)', await page.evaluate(() => S.trainerWorkouts.some((w) => w.id === 'twx')));
    if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, 'package-templates-import.png'), fullPage: true });
    check('PT import: no page errors', errors.length === 0, errors.join('; '));
    await ctx.close();
  }
  // a load error: a message and «Повторить», no reload loop; the constructor is never redrawn under the user's hands.
  {
    const { page, ctx, errors } = await open(BASE + '#/packages', { hashValid: true, user: trainer, storedSession: true, profile, tables: tables(),
      tableErrors: { package_templates: { code: 'XX000', message: 'сбой сервера' } } });
    await page.waitForSelector('[role="alert"]', { timeout: 10000 });
    await page.waitForTimeout(1500);
    const reads = await page.evaluate(() => window.__stub.tableReads?.package_templates || 0);
    check('PT error: «Не удалось загрузить» with «Повторить», read once (no loop)', (await page.textContent('[role="alert"]')).includes('сбой сервера') && reads === 1, `reads=${reads}`);
    await page.evaluate(() => { window.__stub.tableErrors = {}; });
    await page.getByRole('button', { name: 'Повторить' }).click();
    await page.waitForSelector('[data-pkg="pp1"]', { timeout: 8000 });
    check('PT error: «Повторить» loads the packages', true);
    // the constructor keeps what was typed while the lists load in the background
    await page.evaluate(() => { location.hash = '#/workouts/new'; });
    await page.waitForSelector('input[oninput*="updDraftTitle"]');
    await page.fill('input[oninput*="updDraftTitle"]', 'Не потерять');
    await page.evaluate(() => /* global loadTplDb */ loadTplDb(true));
    await page.waitForTimeout(300);
    check('PT: a background reload does not redraw the constructor', (await page.inputValue('input[oninput*="updDraftTitle"]')) === 'Не потерять');
    check('PT: «Избранное» counts only this browser\'s workouts (the database ones are counted by the server)',
      await page.evaluate(() => /* global dbaLocalWorkouts */ dbaLocalWorkouts() === S.trainerWorkouts));
    check('PT error: no page errors', errors.length === 0, errors.join('; '));
    await ctx.close();
  }
  // flag off = the prototype (v1.24.0): no database reads or writes for templates.
  {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('https://esm.sh/**', (r) => r.fulfill({ contentType: 'text/javascript', body: stub }));
    await page.route('**/js/features.js', (r) => r.fulfill({ contentType: 'text/javascript', body: 'window.DBA_FEATURES = Object.freeze({ foodCatalogue: false, packageTemplates: false });' }));
    await page.addInitScript((st) => { window.__stub = st; }, { hashValid: true, user: trainer, storedSession: true, profile, tables: tables() });
    await page.goto(BASE + '#/packages');
    await page.waitForSelector('.pkgTile', { timeout: 10000 });
    const txt = await page.textContent('#app');
    check('PT flag off: the prototype packages, not the database ones', txt.includes('Пакет две недели · тренировка ног') && !txt.includes('Пакет из базы') && !(await page.locator('[data-tpl-import]').count()), txt.slice(0, 200));
    check('PT flag off: the database list is never loaded', await page.evaluate(() => /* global tplDb */ tplDb.status === 'idle')
      && !(await calls(page)).some(([k]) => String(k).includes('_template')));
    check('PT flag off: no page errors', errors.length === 0, errors.join('; '));
    await ctx.close();
  }
}
// PA. Раунд 5 (DBA-M16 v1.26.0, флаг packageAssign): «＋ Новый пакет» в карточке клиента — пакеты из «Мои пакеты»,
// форма с планом (каждые N дней, даты по строкам), assign_package, плашка «Пакет: … · осталось N занятий»;
// «＋ Создать новый пакет» — прежняя форма; флаг выключен — прежняя форма сразу.
{
  const now = new Date();
  const day = (d) => { const x = new Date(now.getFullYear(), now.getMonth(), now.getDate() + d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
  const tables = () => ({
    trainer_clients: [{ id: 'la1', status: 'active', started_at: '2026-12-14T10:00:00Z', client: { id: 'ca1', full_name: 'Анна Пакет' } }],
    client_packages: [],
    exercises: [{ id: 'ae1', name: 'Присед', name_en: '', owner_id: null, muscle_group: 'Ноги', muscle_groups: ['legs'], is_archived: false, video_url: null }],
    workout_templates: [
      { id: 'aw1', title: 'Ноги', is_draft: false, is_archived: false, updated_at: '2026-12-21T10:00:00Z', workout_template_exercises: [{ id: 'awe1', position: 1, exercise_id: 'ae1', target_sets: 3, target_reps: 10, exercises: { name: 'Присед' } }] },
      { id: 'aw2', title: 'Спина', is_draft: false, is_archived: false, updated_at: '2026-12-21T09:00:00Z', workout_template_exercises: [{ id: 'awe2', position: 1, exercise_id: 'ae1', target_sets: 2, target_reps: 12, exercises: { name: 'Присед' } }] }],
    package_templates: [
      { id: 'ap1', title: 'Старт', sessions_total: 3, valid_days: 10, note: 'Без пропусков', is_active: true, updated_at: '2026-12-21T10:00:00Z',
        package_template_workouts: [{ position: 1, workout_template_id: 'aw1' }, { position: 2, workout_template_id: 'aw2' }] },
      { id: 'ap2', title: 'Выключенный', sessions_total: 2, valid_days: null, note: null, is_active: false, updated_at: '2026-12-20T10:00:00Z',
        package_template_workouts: [{ position: 1, workout_template_id: 'aw1' }] }],
  });
  const progress = { data: { client_id: 'ca1', upcoming: [], recent: [], weight: [], weeks: [], streak_weeks: 0 }, error: null };
  const trainer = { id: 'ta1', email: 'ta1@example.com', user_metadata: {} };
  const profile = { id: 'ta1', account_role: 'trainer', full_name: 'Тренер А', trainer_verified_at: '2026-12-01T00:00:00Z' };
  const dates = (page) => page.$$eval('[data-plan-row]', (els) => els.map((e) => e.value));
  for (const width of [1280, 390]) {
    const { page, ctx, errors } = await open(BASE + '#/trainees/ca1', { hashValid: true, user: trainer, storedSession: true, profile, tables: tables(), rpc: { get_trainee_progress: progress } });
    await page.setViewportSize({ width, height: 900 });
    await page.locator('[data-pkg-none]').waitFor({ timeout: 10000 });
    check(`PA ${width}px: no active package — no plaque`, await page.locator('[data-pkg-plaque]').count() === 0);
    await page.click('[data-pkg-action="new"]');
    await page.locator('[data-pkg-template="ap1"]').waitFor({ timeout: 8000 });
    const pick = await page.textContent('[data-pkg-pick]');
    check(`PA ${width}px: «＋ Новый пакет» lists the active templates with sessions and term`, pick.includes('Старт') && pick.includes('3 занятия · 10 дней')
      && await page.locator('[data-pkg-template="ap2"]').count() === 0, pick);
    // «＋ Создать новый пакет» = the old form; «Отмена» back
    await page.click('[data-pkg-action="blank"]');
    await page.locator('form[data-pkg-form="new"]').waitFor({ timeout: 8000 });
    check(`PA ${width}px: «＋ Создать новый пакет» opens the old empty form`, true);
    await page.click('form[data-pkg-form] [data-pkg-action="cancel"]');
    await page.click('[data-pkg-action="new"]');
    await page.click('[data-pkg-template="ap1"]');
    await page.locator('form[data-pkg-assign-form]').waitFor({ timeout: 8000 });
    const titles = await page.$$eval('.pkg-plan-title', (els) => els.map((e) => e.textContent));
    check(`PA ${width}px: the form is prefilled — title, 3 sessions, today, end = +9, the note`, await page.inputValue('#pa-title') === 'Старт' && await page.inputValue('#pa-total') === '3'
      && await page.inputValue('#pa-start') === day(0) && await page.inputValue('#pa-end') === day(9) && await page.inputValue('#pa-note') === 'Без пропусков');
    check(`PA ${width}px: the plan — the workouts in a cycle, every 2 days`, JSON.stringify(titles) === '["Ноги","Спина","Ноги"]'
      && JSON.stringify(await dates(page)) === JSON.stringify([day(0), day(2), day(4)]), `${titles} ${await dates(page)}`);
    await page.fill('#pa-every', '3');
    await page.dispatchEvent('#pa-every', 'change');
    await page.waitForFunction((d) => document.querySelectorAll('[data-plan-row]')[2]?.value === d, day(6), { timeout: 5000 });
    check(`PA ${width}px: «Каждые 3» moves the dates`, JSON.stringify(await dates(page)) === JSON.stringify([day(0), day(3), day(6)]));
    await page.fill('[data-plan-row="1"]', day(4));
    await page.dispatchEvent('[data-plan-row="1"]', 'change');
    await page.evaluate(() => render());
    check(`PA ${width}px: a row date is editable and survives a redraw`, (await dates(page))[1] === day(4));
    if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, `package-assign-form-${width}.png`), fullPage: true });
    check(`PA ${width}px: the form fits the screen`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.fill('#pa-end', day(5));
    await page.click('form[data-pkg-assign-form] button[type="submit"]');
    await page.locator('[data-pkg-assign] .pkg-message').waitFor({ timeout: 5000 });
    check(`PA ${width}px: a workout after the end is explained, nothing is sent`, (await page.textContent('[data-pkg-assign] .pkg-message')).includes('позже окончания')
      && !(await calls(page)).some(([k]) => k === 'rpc.assign_package'));
    await page.fill('#pa-end', day(9));
    await page.check('#pa-paid');
    await page.click('form[data-pkg-assign-form] button[type="submit"]');
    const args = await page.waitForFunction(() => window.__stub.calls.find(([k]) => k === 'rpc.assign_package')?.[1], null, { timeout: 8000 }).then((h) => h.jsonValue());
    check(`PA ${width}px: «Назначить пакет» — assign_package(template, [client], fields, plan)`, args.p_template_id === 'ap1' && JSON.stringify(args.p_client_ids) === '["ca1"]'
      && args.p_sessions_total === 3 && args.p_starts_on === day(0) && args.p_ends_on === day(9) && args.p_paid === true && args.p_note === 'Без пропусков'
      && JSON.stringify(args.p_schedule) === JSON.stringify([{ workout_template_id: 'aw1', scheduled_on: day(0) }, { workout_template_id: 'aw2', scheduled_on: day(4) },
        { workout_template_id: 'aw1', scheduled_on: day(6) }]), JSON.stringify(args));
    await page.locator('[data-pkg-block] [data-pkg-remaining="3"]').waitFor({ timeout: 8000 });
    check(`PA ${width}px: one active package with three sessions left`, (await page.textContent('[data-pkg-block] .pkg-title b')) === 'Старт'
      && (await page.locator('[data-pkg-plaque]').count()) === 0
      && (await page.textContent('#toast')).includes('Пакет «Старт» назначен: 3 тренировки в плане'), await page.textContent('#toast'));
    check(`PA ${width}px: no page errors`, errors.length === 0, errors.join('; '));
    await ctx.close();
  }
  // the server refuses (the client got a package elsewhere meanwhile): the message, the form stays
  {
    const { page, ctx, errors } = await open(BASE + '#/trainees/ca1', { hashValid: true, user: trainer, storedSession: true, profile, tables: tables(), rpc: { get_trainee_progress: progress },
      assignError: { code: 'P0001', message: 'active_package_exists', details: 'ca1' } });
    await page.locator('[data-pkg-none]').waitFor({ timeout: 10000 });
    await page.click('[data-pkg-action="new"]');
    await page.click('[data-pkg-template="ap1"]');
    await page.click('form[data-pkg-assign-form] button[type="submit"]');
    await page.locator('[data-pkg-assign] .pkg-message').waitFor({ timeout: 8000 });
    check('PA refused: «У клиента уже есть активный пакет — завершите текущий пакет»', (await page.textContent('[data-pkg-assign] .pkg-message')).includes('завершите текущий пакет'));
    check('PA refused: no page errors', errors.length === 0, errors.join('; '));
    await ctx.close();
  }
  // the client sees the plaque on «Мои тренировки»
  {
    const cuser = { id: 'ca1', email: 'ca1@example.com', user_metadata: { account_role: 'client' } };
    const t = tables();
    t.client_packages = [{ id: 'cpa', trainer_id: 'ta1', client_id: 'ca1', title: 'Старт', sessions_total: 3, sessions_used: 1, starts_on: day(0), ends_on: day(9), paid_at: null, note: null, status: 'active', closed_at: null, created_at: '2026-12-21T10:00:00Z' }];
    t.trainer_clients = [{ id: 'la1', started_at: '2026-12-14T10:00:00Z', trainer: { id: 'ta1', full_name: 'Тренер А', avatar_url: null } }];
    const { page, ctx, errors } = await open(BASE + '#/client', { hashValid: true, user: cuser, storedSession: true, profile: { id: 'ca1', account_role: 'client', full_name: 'Анна', timezone: 'UTC' },
      tables: t, rpc: { get_trainee_progress: progress, get_last_exercise_fact: { data: null, error: null } } });
    await page.locator('[data-pkg-block] [data-pkg-remaining="2"]').waitFor({ timeout: 10000 });
    check('PA client: one package with two sessions left', (await page.textContent('[data-pkg-block] .pkg-title b')) === 'Старт'
      && (await page.locator('[data-pkg-plaque]').count()) === 0);
    check('PA client: no page errors', errors.length === 0, errors.join('; '));
    await ctx.close();
  }
  // PM. v1.27.0 (флаг packageAssignMany): карточка пакета — «Клиенты пакета», «Снять назначение» с подтверждением,
  // «＋ Назначить клиенту» → выбор нескольких клиентов (с активным пакетом — недоступен) → assign_package(ids).
  const manyTables = () => {
    const t = tables();
    t.trainer_clients = [{ id: 'la1', status: 'active', started_at: '2026-12-14T10:00:00Z', client: { id: 'ca1', full_name: 'Анна Пакет' } },
      { id: 'lb1', status: 'active', started_at: '2026-12-14T10:00:00Z', client: { id: 'cb1', full_name: 'Борис Пакет' } },
      { id: 'ld1', status: 'active', started_at: '2026-12-14T10:00:00Z', client: { id: 'cd1', full_name: 'Дина Пакет' } }];
    t.client_packages = [{ id: 'cpb', trainer_id: 'ta1', client_id: 'cb1', title: 'Старт', sessions_total: 3, sessions_used: 0, starts_on: day(0), ends_on: day(9), paid_at: null, note: null,
      status: 'active', closed_at: null, template_id: 'ap1', created_at: '2026-12-21T10:00:00Z' }];
    return t;
  };
  for (const width of [1280, 390]) {
    const { page, ctx, errors } = await open(BASE + '#/packages', { hashValid: true, user: trainer, storedSession: true, profile, tables: manyTables(), futureCounts: { cpb: 2 } });
    await page.setViewportSize({ width, height: 900 });
    await page.locator('[data-pkg="ap1"] [data-pkg-count]').waitFor({ timeout: 10000 });
    check(`PM ${width}px: the tile counts the active copies — «Назначен 1 клиенту»`, (await page.textContent('[data-pkg="ap1"] [data-pkg-count]')).includes('Назначен 1 клиенту'));
    await page.goto(BASE + '#/packages/ap1');
    await page.locator('[data-pkg-tc="cpb"]').waitFor({ timeout: 10000 });
    check(`PM ${width}px: «Клиенты пакета» — Борис, осталось 3 из 3, не оплачен`, (await page.textContent('[data-pkg-tc="cpb"]')).includes('осталось 3 из 3') && (await page.textContent('[data-pkg-tc="cpb"]')).includes('не оплачен'));
    // «＋ Назначить клиенту»
    await page.click('[data-pkg-assign-many]');
    await page.locator('[data-pkg-clients-pick]').waitFor({ timeout: 10000 });
    check(`PM ${width}px: the route is #/packages/ap1/assign`, (await page.evaluate(() => location.hash)) === '#/packages/ap1/assign');
    check(`PM ${width}px: Борис (active package) is disabled — «Завершите текущий пакет»; Анна, Дина free`, await page.isDisabled('[data-pkg-client="cb1"]')
      && !(await page.isDisabled('[data-pkg-client="ca1"]')) && !(await page.isDisabled('[data-pkg-client="cd1"]')) && await page.locator('[data-pkg-client-busy]').count() === 1);
    check(`PM ${width}px: the form is prefilled from the package`, await page.inputValue('#pa-title') === 'Старт' && await page.locator('[data-plan-row]').count() === 3);
    await page.click('form[data-pkg-assign-form] button[type="submit"]');
    await page.locator('[data-pkg-many] .pkg-message').waitFor({ timeout: 5000 });
    check(`PM ${width}px: no client picked — explained, nothing sent`, (await page.textContent('[data-pkg-many] .pkg-message')).includes('Выберите хотя бы одного клиента')
      && !(await calls(page)).some(([k]) => k === 'rpc.assign_package'));
    await page.check('[data-pkg-client="ca1"]');
    await page.check('[data-pkg-client="cd1"]');
    await page.fill('#pa-every', '3');
    await page.dispatchEvent('#pa-every', 'change');
    await page.waitForFunction((d) => document.querySelectorAll('[data-plan-row]')[2]?.value === d, day(6), { timeout: 5000 });
    check(`PM ${width}px: a redraw keeps the picked clients`, await page.isChecked('[data-pkg-client="ca1"]') && await page.isChecked('[data-pkg-client="cd1"]'));
    if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, `package-assign-many-${width}.png`), fullPage: true });
    check(`PM ${width}px: the screen fits`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    await page.click('form[data-pkg-assign-form] button[type="submit"]');
    const args = await page.waitForFunction(() => window.__stub.calls.find(([k]) => k === 'rpc.assign_package')?.[1], null, { timeout: 8000 }).then((h) => h.jsonValue());
    check(`PM ${width}px: «Назначить выбранным» — assign_package(ap1, [Анна, Дина], plan every 3 days)`, args.p_template_id === 'ap1' && JSON.stringify(args.p_client_ids) === '["ca1","cd1"]'
      && JSON.stringify(args.p_schedule.map((r) => r.scheduled_on)) === JSON.stringify([day(0), day(3), day(6)]), JSON.stringify(args));
    await page.waitForFunction(() => location.hash === '#/packages/ap1' && document.querySelectorAll('[data-pkg-tc]').length === 3, null, { timeout: 8000 });
    check(`PM ${width}px: back on the package — 3 clients, the toast`, (await page.textContent('#toast')).includes('Пакет «Старт» назначен 2 клиентам: 3 тренировки в плане'), await page.textContent('#toast'));
    // «Снять назначение» Борис
    await page.click('[data-pkg-unassign="cpb"]');
    await page.locator('.pkg-tc-confirm').waitFor({ timeout: 5000 });
    await page.waitForFunction(() => document.querySelector('.pkg-tc-confirm')?.textContent.includes('Будет'), null, { timeout: 5000 });
    check(`PM ${width}px: the confirmation — «Будет отменено 2 будущих тренировки, выполненные останутся»`, (await page.textContent('.pkg-tc-confirm')).includes('Будет отменено 2 будущих тренировки, выполненные останутся'));
    await page.click('[data-pkg-unassign-cancel]');
    check(`PM ${width}px: «Отмена» closes it, nothing sent`, await page.locator('.pkg-tc-confirm').count() === 0 && !(await calls(page)).some(([k]) => k === 'rpc.unassign_package'));
    await page.click('[data-pkg-unassign="cpb"]');
    await page.waitForFunction(() => !document.querySelector('[data-pkg-unassign-confirm]')?.disabled, null, { timeout: 5000 });
    await page.click('[data-pkg-unassign-confirm="cpb"]');
    const un = await page.waitForFunction(() => window.__stub.calls.find(([k]) => k === 'rpc.unassign_package')?.[1], null, { timeout: 8000 }).then((h) => h.jsonValue());
    await page.waitForFunction(() => document.querySelectorAll('[data-pkg-tc]').length === 2, null, { timeout: 8000 });
    check(`PM ${width}px: unassign_package(Борис) — he leaves the list, the toast`, un.p_client_package_id === 'cpb' && await page.locator('[data-pkg-tc="cpb"]').count() === 0
      && (await page.textContent('#toast')).includes('Назначение снято: отменено 2 тренировки'));
    check(`PM ${width}px: no page errors`, errors.length === 0, errors.join('; '));
    await ctx.close();
  }
  {
    // the server refuses one client (an active package elsewhere): the message, that client becomes disabled
    const { page, ctx, errors } = await open(BASE + '#/packages/ap1/assign', { hashValid: true, user: trainer, storedSession: true, profile, tables: manyTables(),
      assignError: { code: 'P0001', message: 'active_package_exists', details: 'cd1' } });
    await page.locator('[data-pkg-clients-pick]').waitFor({ timeout: 10000 });
    await page.check('[data-pkg-client="ca1"]');
    await page.check('[data-pkg-client="cd1"]');
    await page.click('form[data-pkg-assign-form] button[type="submit"]');
    await page.locator('[data-pkg-many] .pkg-message').waitFor({ timeout: 8000 });
    check('PM refused: «завершите текущий пакет», Дина disabled, Анна still picked', (await page.textContent('[data-pkg-many] .pkg-message')).includes('завершите текущий пакет')
      && await page.isDisabled('[data-pkg-client="cd1"]') && await page.isChecked('[data-pkg-client="ca1"]'));
    check('PM refused: no page errors', errors.length === 0, errors.join('; '));
    await ctx.close();
  }
  {
    // packageAssignMany off: the package card as in v1.25.0; #/packages/<id>/assign goes back to the card
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('https://esm.sh/**', (r) => r.fulfill({ contentType: 'text/javascript', body: stub }));
    await page.route('**/js/features.js', (r) => r.fulfill({ contentType: 'text/javascript', body: 'window.DBA_FEATURES = Object.freeze({ foodCatalogue: false, payments: true, packageTemplates: true, packageAssign: true, packageAssignMany: false });' }));
    await page.addInitScript((st) => { window.__stub = st; }, { hashValid: true, user: trainer, storedSession: true, profile, tables: manyTables() });
    await page.goto(BASE + '#/packages/ap1/assign');
    await page.waitForFunction(() => location.hash === '#/packages/ap1', null, { timeout: 10000 });
    await page.locator('.pkgName--big').waitFor({ timeout: 10000 });
    check('PM flag off: /assign goes back to the card; no «Клиенты пакета»', await page.locator('[data-pkg-clients]').count() === 0 && await page.locator('[data-pkg-assign-many]').count() === 0);
    check('PM flag off: no page errors', errors.length === 0, errors.join('; '));
    await ctx.close();
  }
  // flag off: «＋ Новый пакет» opens the old form at once, no plaque
  {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('https://esm.sh/**', (r) => r.fulfill({ contentType: 'text/javascript', body: stub }));
    await page.route('**/js/features.js', (r) => r.fulfill({ contentType: 'text/javascript', body: 'window.DBA_FEATURES = Object.freeze({ foodCatalogue: false, payments: true, packageTemplates: true, packageAssign: false });' }));
    await page.addInitScript((st) => { window.__stub = st; }, { hashValid: true, user: trainer, storedSession: true, profile, tables: tables(), rpc: { get_trainee_progress: progress } });
    await page.goto(BASE + '#/trainees/ca1');
    await page.locator('[data-pkg-none]').waitFor({ timeout: 10000 });
    await page.click('[data-pkg-action="new"]');
    await page.locator('form[data-pkg-form="new"]').waitFor({ timeout: 8000 });
    check('PA flag off: «＋ Новый пакет» opens the old form, no template list', await page.locator('[data-pkg-pick]').count() === 0);
    check('PA flag off: no page errors', errors.length === 0, errors.join('; '));
    await ctx.close();
  }
}
await browser.close();
server.close();
const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
