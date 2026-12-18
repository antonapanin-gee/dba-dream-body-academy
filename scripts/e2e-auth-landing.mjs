// DBA-M01 / DBA-M15 browser check: lands index.html and account.html on Supabase Auth
// e-mail-link URLs (invite, recovery, magic link, expired/rejected links) with a stubbed
// supabase-js (scripts/fixtures/stub-supabase.js) and checks the «Завершение регистрации»
// flow never shows «Страница не найдена». Needs the `playwright` package and a Chromium:
//   npm run test:auth-landing          (or: node scripts/e2e-auth-landing.mjs [repo-dir])
import { chromium } from 'playwright';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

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
const check = (name, ok, detail = '') => { results.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`); };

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
  await page.fill('#intake-weight_kg', '80');
  await page.check('input[name="goal_code"][value="weight_loss"]');
  await page.check('input[name="workouts_per_week"][value="3"]');
  await page.fill('#intake-injuries', 'Правое колено');
  await page.click('#intake-save');
  await page.waitForFunction(() => location.hash === '#/client', null, { timeout: 8000 });
  const saved = (await calls(page)).find(([k]) => k === 'client_intakes.upsert');
  check('A questionnaire saved: only the answers given, others null', saved && saved[1].weight_kg === 80 && saved[1].goal_code === 'weight_loss'
    && saved[1].workouts_per_week === 3 && saved[1].injuries === 'Правое колено' && saved[1].height_cm === null && saved[1].client_id === 'u1', JSON.stringify(saved));
  check('A questionnaire saved: toast, no reminder on #/client', (await page.textContent('#toast')).includes('Анкета сохранена')
    && !(await page.getByRole('heading', { name: 'Заполните анкету' }).count()));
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
  check('K «Моя анкета»: answers pre-filled, no «Заполнить позже»', await page.inputValue('#intake-weight_kg') === '80'
    && await page.isChecked('input[name="goal_code"][value="definition"]') && await page.isChecked('input[name="workouts_per_week"][value="4"]')
    && !(await page.locator('#intake-later').count()));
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
    && saved.dietary_notes === 'Без лактозы' && saved.birth_date === '1995-04-20', JSON.stringify(saved));
  check('K save: stays on «Моя анкета»', page.url().endsWith('#/intake'));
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
  await page.waitForFunction(() => !document.getElementById('app').textContent.includes('Загрузка анкеты'), null, { timeout: 8000 });
  const text = await page.textContent('#app');
  if (!intake) check('L card, empty: «Анкета не заполнена»', text.includes('Анкета не заполнена') && !text.includes('пока недоступна'));
  else check('L card, filled: answers with Russian labels', ['Набор массы', 'До года', '3 тренировки', '168 см', '78 кг', 'Колено'].every((t) => text.includes(t)), text.slice(0, 400));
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
  await page.check('input[name="goal_code"][value="definition"]');
  await page.click('#intake-save');
  await page.waitForFunction(() => location.hash === '#/client', null, { timeout: 8000 });
  await page.waitForFunction(() => document.querySelector('#app .client-head'), null, { timeout: 8000 });
  const app = await page.textContent('#app');
  const h1 = (await page.textContent('#app h1')).trim();
  check('M after the questionnaire: the header is the client\'s own name (no «Клиент ·»)', h1 === 'Ольга Новикова', h1);
  check('M own card: no seed client «Алексей» or their data', !['Алексей', 'Пакет 8', 'Ноги и спина', '1212', '2200', 'Неделя 1', 'Выполнено тренировок всего', 'осталось'].some((t) => app.includes(t)), app.slice(0, 300));
  check('M own card: empty until the trainer assigns', app.includes('Тренер пока ничего не назначил'));
  check('M own card: progress asked for the signed-in client only', (await calls(page)).filter(([k]) => k === 'rpc.get_trainee_progress').every(([, a]) => a.p_client_id === 'cm1'));
  const link = page.locator('#app .client-head-trainer a');
  check('M header: «Тренер: Мария Тренер» links to the trainer card', (await page.textContent('#app .client-head-trainer')).trim() === 'Тренер: Мария Тренер'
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
  check(`N ${width}px: dropdown counts «Квадрицепс · 4», «Пресс · 0»`, await opt('quads') === 'Квадрицепс · 4' && await opt('abs') === 'Пресс · 0', `${await opt('quads')} / ${await opt('abs')}`);
  check(`N ${width}px: no group selected — no link yet`, !(await page.locator('[data-fav-find]').count()));
  const below = async (sel) => {
    const link = await page.locator('[data-fav-find]').boundingBox();
    const ref = await page.locator(sel).last().boundingBox();
    return !!link && !!ref && link.y >= ref.y + ref.height - 1;
  };
  await page.selectOption('#dba-favpick-muscle', 'quads');
  const link = page.locator('[data-fav-picker] [data-fav-find]');
  check(`N ${width}px «Квадрицепс · 4»: 4 cards and the link under them`, await page.locator('#dba-favpick-results .dba-favpick-item').count() === 4
    && await link.isVisible() && (await link.textContent()) === 'Найти в каталоге: Квадрицепс'
    && await link.getAttribute('href') === '#/catalogue?muscle=quads' && await below('#dba-favpick-results'), await link.textContent());
  if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, `find-link-quads-${width}.png`), fullPage: true });
  await page.selectOption('#dba-favpick-muscle', 'abs');
  check(`N ${width}px «Пресс · 0»: empty state and the link under it, text follows the dropdown`, await page.locator('[data-fav-state="group-empty"]').isVisible()
    && await link.isVisible() && (await link.textContent()) === 'Найти в каталоге: Пресс'
    && await link.getAttribute('href') === '#/catalogue?muscle=abs' && await below('[data-fav-state="group-empty"]') && await page.locator('[data-fav-find]').count() === 1);
  if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, `find-link-abs-${width}.png`), fullPage: true });
  check(`N ${width}px: the link opens a new tab (the workout stays)`, await link.getAttribute('target') === '_blank');
  await page.selectOption('#dba-favpick-muscle', '');
  check(`N ${width}px back to «Выберите группу мышц»: the link goes away`, !(await page.locator('[data-fav-find]').count()));
  check(`N ${width}px: no page errors`, errors.length === 0, errors.join('; '));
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
await browser.close();
server.close();
const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
