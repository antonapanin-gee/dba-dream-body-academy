// DBA-M04 client card bug fix (owner-approved 2026-12-17).
// Bug: after the questionnaire a newly invited client landed on #/client and saw
// the prototype's seed client «Алексей» (package 8, «День 1 · Ноги и спина»,
// KBJU 2200, static weekly history) — client() rendered localStorage demo data
// for clientId 'u1' for ANY signed-in client. These tests pin the fix: the card
// is about the signed-in user only and is empty until the trainer assigns.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createFakeSupabase } from './fake-supabase.js';
import { clientHeaderHtml, clientEmptyHtml, trainerCardHtml, safePhotoUrl } from '../js/supabase/client-card-view.js';
import * as ownWorkoutsView from '../js/supabase/own-workouts-view.js';
import * as sessionListView from '../js/supabase/session-list-view.js';
import { getMyTrainer, getMyProgress, getTrainerCard, saveMyTrainerCard, cleanTrainerDetails } from '../js/supabase/my-trainer.js';
import { normalizeProgress } from '../js/supabase/trainee-progress.js';
import { intakeOverallStatus } from '../js/supabase/intake-view.js';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
/** @param {string} name */
function extract(name) {
  const start = html.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `index.html defines ${name}()`);
  let depth = 0;
  // Body brace = the first '){' (parameters may destructure an object).
  for (let i = html.indexOf('){', start) + 1; i < html.length; i += 1) {
    if (html[i] === '{') depth += 1;
    else if (html[i] === '}' && (depth -= 1) === 0) return html.slice(start, i + 1);
  }
  throw new Error(`unterminated ${name}()`);
}

const ME = '11111111-1111-1111-1111-111111111111';
const TRAINER = { id: '22222222-2222-2222-2222-222222222222', name: 'Мария Тренер' };

// ------------------------------------------------------------------ views
test('header: just the client name (no «Клиент ·»), trainer link and «Написать тренеру»', () => {
  const h = clientHeaderHtml({ name: 'Ольга Новикова', trainer: TRAINER });
  assert.match(h, /<h1[^>]*>(<span class="dba-avatar[^>]*>[^<]*<\/span>)?<span>Ольга Новикова<\/span><\/h1>/);
  assert.doesNotMatch(h, /Клиент ·/);
  assert.match(h, /Тренер: (<span class="dba-avatar[^>]*>[^<]*<\/span>)?<a href="#\/trainers\/22222222-2222-2222-2222-222222222222">Мария Тренер<\/a>/);
  // правка 6: initials without photos, the photo when there is one (decorative, alt="").
  assert.match(h, /data-avatar="initials"[^>]*>ОН<\/span><span>Ольга Новикова/);
  assert.match(h, /data-avatar="initials"[^>]*>МТ<\/span><a href/);
  const withPhoto = clientHeaderHtml({ name: 'Ольга', avatarUrl: 'https://x.supabase.co/storage/v1/object/public/avatars/u/1.webp', trainer: { ...TRAINER, avatarUrl: 'javascript:alert(1)' } });
  assert.match(withPhoto, /data-avatar="photo"[^>]*><img src="https:\/\/x\.supabase\.co\/storage\/v1\/object\/public\/avatars\/u\/1\.webp" alt=""/);
  assert.doesNotMatch(withPhoto, /javascript:/, 'a non-http photo is never drawn');
  assert.match(h, /data-trainer-id="22222222-2222-2222-2222-222222222222" onclick="openChatWith\(this\.dataset\.trainerId\)">Написать тренеру</);
});

test('header without an active trainer: no link, no message button', () => {
  const h = clientHeaderHtml({ name: 'Ольга', trainer: null });
  assert.match(h, /Тренер пока не назначен/);
  assert.doesNotMatch(h, /Написать тренеру|#\/trainers\//);
});

test('header escapes names and ids', () => {
  const h = clientHeaderHtml({ name: '<b>x</b>', trainer: { id: '"><script>', name: '<img>' } });
  assert.doesNotMatch(h, /<b>x<\/b>|<script>|<img>/);
  assert.match(h, /&lt;b&gt;x&lt;\/b&gt;/);
});

test('empty state: nothing assigned yet', () => {
  assert.match(clientEmptyHtml(), /Тренер пока ничего не назначил/);
  assert.match(clientEmptyHtml({ hasTrainer: false }), /когда у вас будет тренер/);
});

test('trainer card: filled fields, hidden empty ones, message button only when allowed', () => {
  const card = { id: TRAINER.id, name: 'Мария', avatarUrl: 'https://example.com/m.jpg', bio: 'Силовая', phone: '+7 900',
    details: { info: 'Персональный тренер', social: '@maria', work: '', credentials: 'КМС', contact: '' } };
  const h = trainerCardHtml(card, { canMessage: true });
  assert.match(h, /<h1>Мария<\/h1>/);
  assert.match(h, /src="https:\/\/example.com\/m.jpg"/);
  assert.match(h, /<dt>Специализация<\/dt><dd>Персональный тренер<\/dd>/);
  assert.match(h, /<dt>Телефон<\/dt><dd>\+7 900<\/dd>/);
  assert.doesNotMatch(h, /Где работает|Контакт/);
  assert.match(h, /Написать тренеру/);
  assert.doesNotMatch(trainerCardHtml(card), /Написать тренеру/);
  assert.match(trainerCardHtml({ id: 'x', name: '', details: {} }), /Тренер пока не заполнил профиль/);
  assert.match(trainerCardHtml(null), /Тренер не найден/);
  assert.equal(safePhotoUrl('javascript:alert(1)'), '');
  assert.equal(safePhotoUrl('data:image/png;base64,AA'), '');
});

// ------------------------------------------------------------------ services
test('getMyTrainer: only the signed-in client\'s ACTIVE link', async () => {
  const sb = createFakeSupabase({ userId: ME, results: {
    'from:trainer_clients': { data: [{ id: 'l1', started_at: '2026-12-17', trainer: { id: TRAINER.id, full_name: ' Мария Тренер ', avatar_url: null } }], error: null },
  } });
  const t = await getMyTrainer(sb);
  assert.deepEqual(t, { linkId: 'l1', id: TRAINER.id, name: 'Мария Тренер', avatarUrl: '', startedAt: '2026-12-17' });
  const chain = sb.calls[0].chain;
  assert.ok(chain.some(([m, c, v]) => m === 'eq' && c === 'client_id' && v === ME), 'filtered by client_id = me');
  assert.ok(chain.some(([m, c, v]) => m === 'eq' && c === 'status' && v === 'active'), 'filtered by status = active');
});

test('getMyTrainer: null without a link', async () => {
  const sb = createFakeSupabase({ userId: ME, results: { 'from:trainer_clients': { data: [], error: null } } });
  assert.equal(await getMyTrainer(sb), null);
});

test('getMyProgress: asks the RPC for the signed-in user and refuses someone else\'s payload', async () => {
  const sb = createFakeSupabase({ userId: ME, results: { 'rpc:get_trainee_progress': { data: { client_id: ME }, error: null } } });
  const p = await getMyProgress(sb);
  assert.deepEqual(sb.calls[0], { type: 'rpc', fn: 'get_trainee_progress', args: { p_client_id: ME } });
  assert.deepEqual(p.upcoming, []);
  const other = createFakeSupabase({ userId: ME, results: { 'rpc:get_trainee_progress': { data: { client_id: 'u1' }, error: null } } });
  await assert.rejects(getMyProgress(other), /another user/);
});

test('getTrainerCard: trainer accounts only, details cleaned', async () => {
  const sb = createFakeSupabase({ results: { 'from:profiles': { data: { id: 't', full_name: 'T', trainer_details: { info: ' A ', bad: 'x', social: 5 } }, error: null } } });
  const card = await getTrainerCard(sb, 't');
  assert.deepEqual(card?.details, { info: 'A' });
  assert.ok(sb.calls[0].chain.some(([m, c, v]) => m === 'eq' && c === 'account_role' && v === 'trainer'));
  assert.deepEqual(sb.calls[0].chain.find(([m]) => m === 'select'), ['select', '*'], 'works before the trainer_details migration');
  assert.deepEqual(cleanTrainerDetails([1]), {});
});

test('saveMyTrainerCard: writes own row; a non-http photo is not written', async () => {
  const sb = createFakeSupabase({ userId: ME, results: { 'from:profiles': { data: {}, error: null } } });
  await saveMyTrainerCard(sb, { name: 'Мария', bio: 'b', phone: '1', photo: 'data:image/png;base64,AA', details: { info: 'i' } });
  const chain = sb.calls[0].chain;
  const patch = chain.find(([m]) => m === 'update')[1];
  assert.equal(patch.full_name, 'Мария');
  assert.ok(!('avatar_url' in patch), 'data: URL is not written');
  assert.deepEqual(patch.trainer_details, { info: 'i' });
  assert.ok(chain.some(([m, c, v]) => m === 'eq' && c === 'id' && v === ME));
});

test('saveMyTrainerCard: without `photo` the avatar is left alone (правка 6: «Фото профиля»)', async () => {
  const sb = createFakeSupabase({ userId: ME, results: { 'from:profiles': { data: {}, error: null } } });
  await saveMyTrainerCard(sb, { name: 'Мария', bio: 'b', details: { info: 'i' } });
  const patch = sb.calls[0].chain.find(([m]) => m === 'update')[1];
  assert.ok(!('avatar_url' in patch), 'avatar_url untouched');
});

test('saveMyTrainerCard: before the migration the rest is still saved', async () => {
  const sb = createFakeSupabase({ userId: ME, results: { 'from:profiles': [
    { data: null, error: { message: 'Could not find the \'trainer_details\' column of \'profiles\'' } },
    { data: { id: ME }, error: null }] } });
  assert.deepEqual(await saveMyTrainerCard(sb, { name: 'М', bio: 'b', details: { info: 'i' } }), { id: ME });
  const second = sb.calls[1].chain.find(([m]) => m === 'update')[1];
  assert.ok(!('trainer_details' in second) && second.bio === 'b');
});

// ------------------------------------------------------------------ the page
test('regression: client() no longer renders the prototype seed client', () => {
  const src = extract('client');
  for (const banned of ['Алексей', "'u1'", 'S.packages', 'S.workouts', 'S.history', 'S.kbju', 'Клиент ·']) {
    assert.ok(!src.includes(banned), `client() must not use ${banned}`);
  }
  for (const gone of ['finish', 'saveFact', 'addNote']) assert.ok(!html.includes(`function ${gone}(`), `${gone}() demo removed`);
});

/** Run client() from index.html with stubbed browser state. S is NOT defined: any seed access throws. */
function runClientCard({ trainer, progress }) {
  const names = ['ensureMyCard', 'client', 'clientSessionsCardHtml', 'sessionListsHtml', 'sessionRowHtml', 'progressCardsHtml', 'dayLabel', 'sessionStatusLabel', 'svgLineChart'];
  const source = names.map(extract).join('\n');
  const window = {
    dbaClientCardView: { clientHeaderHtml, clientEmptyHtml },
    dbaOwnWorkoutsView: ownWorkoutsView,
    dbaSessionListView: sessionListView,
    dbaGetMyTrainer: async () => trainer,
    dbaGetMyProgress: async () => normalizeProgress(progress),
  };
  const run = new Function('window', `
    const NO_MY_CARD={userId:'',status:'idle',trainer:null,progress:null,error:'',exerciseId:''};
    let myCard={...NO_MY_CARD};
    const user={id:'${ME}',role:'client',name:'olga@example.com',fullName:'Ольга Новикова'};
    const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    const inviteDate=v=>String(v);
    const intakeReminder=()=>'';
    const photoReminder=()=>'';
    const myPackageBlock=()=>''; // раунд 3, этап 2 (M16): «Мой пакет» — tests/packages.test.js
    const myPackagePlaque=()=>''; // раунд 5 (M16 v1.26.0): плашка пакета — tests/package-assign.test.js
    const uiFlag=()=>false; // раунд 3, этап 3 (M18): «Отчёт о прогрессе» link — scenario RP
    const clientClubBlock=()=>''; // раунд 3, этап 3 (M19-2): club notice — scenario CL
    const clientCheckinBlock=()=>''; // раунд 4, этап 2, п. 4 (DBA-M21): «Чек-ин на сегодня» — scenario CI
    let rendered=0;
    const render=()=>{rendered++};
    const routeFromHash=()=>({type:'client'});
    ${source}
    return {client, state:()=>myCard};`);
  return run(window);
}

test('a new client after the questionnaire sees THEIR OWN empty card', async () => {
  const page = runClientCard({ trainer: TRAINER, progress: { client_id: ME } });
  assert.match(page.client(), /Загрузка вашей карточки/);
  await new Promise((r) => setTimeout(r, 0));
  const out = page.client();
  assert.match(out, /<h1[^>]*>(<span class="dba-avatar[^>]*>[^<]*<\/span>)?<span>Ольга Новикова<\/span><\/h1>/);
  assert.match(out, /Тренер: (<span class="dba-avatar[^>]*>[^<]*<\/span>)?<a href="#\/trainers\//);
  assert.match(out, /Написать тренеру/);
  assert.match(out, /Тренер пока ничего не назначил/);
  for (const stranger of ['Алексей', 'Пакет 8', 'Ноги и спина', '2200', 'Неделя 1', 'Выполнено тренировок всего']) {
    assert.ok(!out.includes(stranger), `no seed data: ${stranger}`);
  }
});

test('the questionnaire weight alone does not make progress: still the empty card', async () => {
  const page = runClientCard({ trainer: TRAINER, progress: { client_id: ME, weight: [{ measured_at: '2026-12-18', weight_kg: 64 }] } });
  page.client();
  await new Promise((r) => setTimeout(r, 0));
  const out = page.client();
  assert.match(out, /Тренер пока ничего не назначил/);
  assert.doesNotMatch(out, /<h2>Прогресс<\/h2>|64 кг/);
});

test('once the trainer assigns a workout, the client card lists it', async () => {
  // A day ahead of «today» (a past day reads as overdue — the fixed 2026-12-20 broke on 2026-12-21).
  const d = new Date(Date.now() + 5 * 864e5);
  const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const short = `${d.getDate()} ${['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'][d.getMonth()]}`;
  const page = runClientCard({ trainer: TRAINER, progress: { client_id: ME, upcoming: [{ id: 's1', title: 'Спина и плечи', scheduled_on: day, status: 'planned' }] } });
  page.client();
  await new Promise((r) => setTimeout(r, 0));
  const out = page.client();
  assert.match(out, /Спина и плечи/);
  assert.doesNotMatch(out, /Тренер пока ничего не назначил/);
  // DBA-M06 task 3: the workout is a row-link that opens it (read-only for the client).
  assert.match(out, new RegExp(`<a class="session-row" href="#/client/sessions/s1"[^>]*aria-label="Открыть тренировку Спина и плечи, [^"]*${short}[^"]*"`));
});

// ------------------------------------------------------------------ task 3: trainer card
/**
 * progressCardsHtml + traineeIntakeBlock from index.html in a sandbox.
 * @param {{ intake?: any, intakeStatus?: string }} [opts]
 */
function runTraineeCard({ intake = null, intakeStatus = 'ready' } = {}) {
  const names = ['sessionListsHtml', 'sessionRowHtml', 'progressCardsHtml', 'dayLabel', 'sessionStatusLabel', 'svgLineChart',
    'traineeIntakeStatus', 'toggleTraineeIntake', 'traineeIntakeBlock'];
  const source = names.map(extract).join('\n');
  const window = { dbaSessionListView: sessionListView, dbaIntakeView: { intakeOverallStatus, intakeSummaryHtml: (i) => `<div class="card intake-summary">ANKETA ${i ? i.goal_code : 'пусто'}</div>` } };
  const document = { querySelector: () => null };
  const run = new Function('window', 'document', `
    const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    const inviteDate=v=>String(v);
    let traineeIntakeOpen='';
    let traineeIntake={id:'c1',status:${JSON.stringify(intakeStatus)},intake:${JSON.stringify(intake)},error:''};
    const ensureTraineeIntake=()=>{};
    const render=()=>{};
    ${source}
    return {progressCardsHtml, traineeIntakeBlock, toggleTraineeIntake};`);
  return run(window, document);
}

test('task 3: the questionnaire is collapsed by default and toggles open / closed', () => {
  const full = { goal_code: 'strength', birth_date: '1990-01-01', height_cm: 170, weight_kg: 70 };
  const page = runTraineeCard({ intake: full });
  const closed = page.traineeIntakeBlock('c1');
  assert.match(closed, /<button type="button" class="intake-fold"[^>]*aria-expanded="false"/);
  assert.match(closed, /Анкета<\/span>/);
  assert.match(closed, /заполнена/);
  assert.doesNotMatch(closed, /ANKETA/, 'the questionnaire body is not rendered while collapsed');
  page.toggleTraineeIntake('c1');
  const open = page.traineeIntakeBlock('c1');
  assert.match(open, /aria-expanded="true"/);
  assert.match(open, /ANKETA strength/);
  page.toggleTraineeIntake('c1');
  assert.doesNotMatch(page.traineeIntakeBlock('c1'), /ANKETA/, 'a second press collapses it');
  // Another client's card opens collapsed.
  page.toggleTraineeIntake('c1');
  assert.match(page.traineeIntakeBlock('c2'), /aria-expanded="false"/);
});

test('task 3: collapsed row shows the questionnaire status', () => {
  assert.match(runTraineeCard({ intake: null }).traineeIntakeBlock('c1'), /не заполнена/);
  assert.match(runTraineeCard({ intake: { goal_code: 'x', birth_date: null, height_cm: 170, weight_kg: 70 } }).traineeIntakeBlock('c1'), /заполнена частично/);
  assert.match(runTraineeCard({ intakeStatus: 'loading' }).traineeIntakeBlock('c1'), /загрузка/);
});

test('task 3: trainer card workouts are row-links to the session (upcoming and finished)', () => {
  const { progressCardsHtml } = runTraineeCard();
  const p = normalizeProgress({
    upcoming: [{ id: 's1', title: 'TEST ARms day', scheduled_on: '2099-12-20', status: 'planned' },
      { id: 's9', title: 'Забытая', scheduled_on: '2020-01-10', status: 'planned' }],
    recent: [{ id: 's0', title: '<i>Ноги</i>', scheduled_on: '2026-12-10', status: 'skipped', perceived_effort: 7 }],
  });
  const out = progressCardsHtml(p, { viewer: 'trainer', active: true, sessionHref: (s) => `#/trainees/c1/sessions/${s.id}` });
  // правка 5: the date column (date, status) stands left of the title; overdue first and marked.
  assert.match(out, /<a class="session-row" href="#\/trainees\/c1\/sessions\/s1"[^>]*><span class="session-when"[^>]*><span class="session-date">20 дек 2099<\/span><span class="session-status" data-status="planned">запланирована<\/span><\/span>.*TEST ARms day/s);
  assert.ok(out.indexOf('data-session-row="s9"') < out.indexOf('data-session-row="s1"'), 'the overdue one is the nearest');
  assert.match(out, /class="session-row is-overdue" href="#\/trainees\/c1\/sessions\/s9"[^>]*>.*просрочена/);
  assert.match(out, /data-status="skipped">пропущена<\/span>.*RPE 7/s);
  assert.match(out, /href="#\/trainees\/c1\/sessions\/s0"/);
  assert.match(out, /&lt;i&gt;Ноги&lt;\/i&gt;/);
  assert.doesNotMatch(out, /<div class="row"[^>]*><span>TEST ARms day/, 'no plain-text rows any more');
});

test('inviteDate: always Russian, never depends on the browser locale (a bad locale broke the trainee card)', () => {
  const inviteDate = new Function('navigator', `${extract('inviteDate')}\nreturn inviteDate;`)({ language: 'C.UTF-8' });
  const out = inviteDate('2026-12-14T10:00:00Z');
  assert.match(out, /дек/);
  assert.doesNotMatch(out, /Dec/);
  assert.equal(inviteDate('not a date'), '');
  assert.ok(!extract('inviteDate').includes('navigator.language'));
});
