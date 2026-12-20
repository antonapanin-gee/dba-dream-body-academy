import test from 'node:test';
import assert from 'node:assert/strict';
import { createFakeSupabase } from './fake-supabase.js';
import {
  packageState, packageBadgeHtml, packageBlockHtml, packageFormProblem, packageErrorMessage, sessionWord,
  listActivePackages, createPackage, setPackagePaid, adjustPackageSessions, ENDING_SESSIONS, ENDING_DAYS,
} from '../js/supabase/packages.js';

const TODAY = new Date(2026, 11, 20); // 20 Dec 2026, local
/** @returns {import('../js/supabase/packages.js').ClientPackage} */
const pkg = (over = {}) => /** @type {any} */ ({
  id: 'p1', trainer_id: 't1', client_id: 'c1', title: 'Пакет 8 тренировок', sessions_total: 8, sessions_used: 3,
  starts_on: '2026-12-01', ends_on: '2027-01-31', paid_at: '2026-12-01T10:00:00Z', note: null, status: 'active',
  closed_at: null, created_at: '2026-12-01T10:00:00Z', ...over,
});

test('packageState: ok / ending (sessions or days) / over (used up or expired) / none', () => {
  assert.deepEqual(packageState(pkg(), TODAY), { level: 'ok', remaining: 5, daysLeft: 42, paid: true, label: 'Осталось 5 занятий', reasons: [] });
  const fewLeft = packageState(pkg({ sessions_used: 8 - ENDING_SESSIONS }), TODAY);
  assert.equal(fewLeft.level, 'ending');
  assert.deepEqual(fewLeft.reasons, ['осталось 2 занятия']);
  const soon = packageState(pkg({ ends_on: '2026-12-27' }), TODAY);
  assert.equal(soon.level, 'ending', `${ENDING_DAYS} days to the end date`);
  assert.deepEqual(soon.reasons, ['до конца 7 дней']);
  assert.deepEqual(packageState(pkg({ ends_on: '2026-12-20' }), TODAY).reasons, ['последний день']);
  assert.equal(packageState(pkg({ ends_on: '2026-12-28' }), TODAY).level, 'ok');
  const used = packageState(pkg({ sessions_used: 8 }), TODAY);
  assert.equal(used.level, 'over');
  assert.equal(used.label, 'Пакет закончился');
  assert.deepEqual(packageState(pkg({ ends_on: '2026-12-19' }), TODAY).reasons, ['срок пакета истёк']);
  assert.equal(packageState(pkg({ status: 'closed' }), TODAY).level, 'none');
  assert.equal(packageState(null, TODAY).level, 'none');
  assert.equal(packageState(pkg({ paid_at: null }), TODAY).paid, false);
  assert.equal(packageState(pkg({ ends_on: null }), TODAY).daysLeft, null);
});

test('sessionWord: Russian plurals', () => {
  assert.deepEqual([1, 2, 4, 5, 11, 12, 21, 22, 25].map(sessionWord),
    ['занятие', 'занятия', 'занятия', 'занятий', 'занятий', 'занятий', 'занятие', 'занятия', 'занятий']);
});

test('packageBadgeHtml: the trainee-list badge, unpaid marker, nothing without a package', () => {
  assert.equal(packageBadgeHtml(null, TODAY), '');
  assert.match(packageBadgeHtml(pkg(), TODAY), /data-pkg-level="ok"[^>]*>Осталось 5 занятий</);
  assert.doesNotMatch(packageBadgeHtml(pkg(), TODAY), /не оплачен/);
  const ending = packageBadgeHtml(pkg({ sessions_used: 7, paid_at: null }), TODAY);
  assert.match(ending, /data-pkg-level="ending"[^>]*>Пакет заканчивается</);
  assert.match(ending, /data-pkg-unpaid>не оплачен</);
  assert.match(packageBadgeHtml(pkg({ sessions_used: 8 }), TODAY), /data-pkg-level="over"[^>]*>Пакет закончился</);
});

test('packageBlockHtml: trainer actions, client read-only, warning, forms, escaping', () => {
  const t = packageBlockHtml({ packages: [pkg({ sessions_used: 7, paid_at: null, title: '<b>X</b>' })], viewer: 'trainer', today: TODAY });
  assert.match(t, /<h2>Пакет<\/h2>/);
  assert.match(t, /data-pkg-warning="ending"><b>Пакет заканчивается<\/b>: осталось 1 занятие/);
  assert.match(t, /data-pkg-remaining="1">Осталось <b>1<\/b> из 8 занятий/);
  assert.match(t, /data-pkg-action="paid"/);
  for (const a of ['minus', 'plus', 'edit', 'close']) assert.match(t, new RegExp(`data-pkg-action="${a}"`));
  assert.match(t, /&lt;b&gt;X&lt;\/b&gt;/);
  assert.doesNotMatch(t, /<b>X<\/b>/);
  const c = packageBlockHtml({ packages: [pkg()], viewer: 'client', today: TODAY });
  assert.match(c, /<h2>Мой пакет<\/h2>/);
  assert.doesNotMatch(c, /data-pkg-action/);
  assert.match(c, /data-pkg-paid>Оплачен 1 декабря 2026/);
  assert.match(c, /Действует до 31 января 2027/);
  const none = packageBlockHtml({ packages: [pkg({ status: 'closed', closed_at: '2026-12-10T00:00:00Z' })], viewer: 'trainer', today: TODAY });
  assert.match(none, /data-pkg-none>У клиента нет активного пакета/);
  assert.match(none, /Последний пакет «Пакет 8 тренировок» завершён 10 декабря 2026/);
  assert.match(none, /data-pkg-action="new"/);
  assert.doesNotMatch(packageBlockHtml({ packages: [], viewer: 'trainer', active: false, today: TODAY }), /data-pkg-action="new"/,
    'no new package for an ended link');
  const form = packageBlockHtml({ packages: [], viewer: 'trainer', ui: { form: 'new', message: 'Ошибка' }, today: TODAY });
  assert.match(form, /form data-pkg-form="new"/);
  assert.match(form, /id="pkg-start" name="startsOn" type="date" value="2026-12-20"/);
  assert.match(form, /role="alert">Ошибка</);
  const kept = packageBlockHtml({ packages: [], viewer: 'trainer', ui: { form: 'new', values: { title: 'Мой', sessions_total: 3, paid: true } }, today: TODAY });
  assert.match(kept, /value="Мой"/);
  assert.match(kept, /id="pkg-paid" name="paid" type="checkbox" checked/);
  const edit = packageBlockHtml({ packages: [pkg()], viewer: 'trainer', ui: { form: 'edit' }, today: TODAY });
  assert.match(edit, /form data-pkg-form="edit"/);
  assert.doesNotMatch(edit, /pkg-start|pkg-paid/);
});

test('packageFormProblem and packageErrorMessage', () => {
  assert.equal(packageFormProblem({ title: ' ', sessionsTotal: 8 }), 'Введите название пакета');
  assert.match(String(packageFormProblem({ title: 'П', sessionsTotal: 0 })), /от 1 до 500/);
  assert.match(String(packageFormProblem({ title: 'П', sessionsTotal: 2.5 })), /целое/);
  assert.match(String(packageFormProblem({ title: 'П', sessionsTotal: 2, used: 3 })), /Уже использовано 3 занятия/);
  assert.match(String(packageFormProblem({ title: 'П', sessionsTotal: 8, startsOn: '2026-12-20', endsOn: '2026-12-19' })), /раньше/);
  assert.equal(packageFormProblem({ title: 'П', sessionsTotal: 8, startsOn: '2026-12-20', endsOn: '2026-12-20' }), null);
  assert.match(packageErrorMessage({ message: 'active_package_exists' }), /уже есть активный пакет/);
  assert.match(packageErrorMessage(new Error('the total is below the sessions already used')), /меньше занятий/);
});

test('services call the RPCs with the right arguments', async () => {
  const sb = createFakeSupabase({ results: {
    'from:client_packages': { data: [pkg(), pkg({ id: 'p2', client_id: 'c2' })], error: null },
    'rpc:create_client_package': { data: pkg(), error: null },
  } });
  const map = await listActivePackages(sb);
  assert.deepEqual(Object.keys(map), ['c1', 'c2']);
  assert.ok(sb.calls[0].chain.some(([m, a, b]) => m === 'eq' && a === 'status' && b === 'active'));
  await createPackage(sb, { clientId: 'c1', title: 'П', sessionsTotal: 8, endsOn: '', paid: true });
  await setPackagePaid(sb, 'p1', false);
  await adjustPackageSessions(sb, 'p1', -1.7);
  const rpcs = sb.calls.filter((c) => c.type === 'rpc');
  assert.deepEqual(rpcs.map((c) => c.fn), ['create_client_package', 'set_package_paid', 'adjust_package_sessions']);
  assert.deepEqual(rpcs[0].args, { p_client_id: 'c1', p_title: 'П', p_sessions_total: 8, p_starts_on: null, p_ends_on: null, p_paid: true, p_note: null });
  assert.deepEqual(rpcs[1].args, { p_id: 'p1', p_paid: false });
  assert.deepEqual(rpcs[2].args, { p_id: 'p1', p_delta: -1 });
});
