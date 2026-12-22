// Раунд 5, DBA-M16, v1.26.0: назначение пакета клиенту (флаг packageAssign).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addDays, proposeSchedule, endsOnFor, scheduleProblem, schedulePayload, assignErrorMessage, assignPackage, unassignPackage,
  listTemplateClients, packagePlaqueHtml, templatePickerHtml, assignFormHtml, nextAssignDraft, assignDraftFromTemplate, assignedText,
  packageAssignedNotificationText,
} from '../js/supabase/package-assign.js';

const rpcSb = (handler) => { const calls = []; return { calls, rpc: async (n, a) => { calls.push([n, a]); return handler(n, a); } }; };

test('addDays crosses months and years', () => {
  assert.equal(addDays('2026-12-30', 3), '2027-01-02');
  assert.equal(addDays('2028-02-28', 1), '2028-02-29');
  assert.equal(addDays('2027-03-01', -1), '2027-02-28');
});

test('proposeSchedule: the workouts in a cycle up to the sessions, every N days (owner\'s В4, В6)', () => {
  assert.deepEqual(proposeSchedule({ workoutIds: ['a', 'b'], sessionsTotal: 5, startsOn: '2026-12-30', everyDays: 2 }), [
    { workoutId: 'a', on: '2026-12-30' }, { workoutId: 'b', on: '2027-01-01' }, { workoutId: 'a', on: '2027-01-03' },
    { workoutId: 'b', on: '2027-01-05' }, { workoutId: 'a', on: '2027-01-07' }]);
  assert.equal(proposeSchedule({ workoutIds: ['a'], sessionsTotal: 3, startsOn: 'bad' }).length, 0);
  assert.equal(proposeSchedule({ workoutIds: [], sessionsTotal: 3, startsOn: '2026-12-30' }).length, 0);
  assert.equal(proposeSchedule({ workoutIds: ['a'], sessionsTotal: 2, startsOn: '2026-12-30', everyDays: 0 })[1].on, '2026-12-31', 'at least every day');
});

test('endsOnFor: a 14-day term from the 1st ends on the 14th; no term = no end', () => {
  assert.equal(endsOnFor('2027-01-01', 14), '2027-01-14');
  assert.equal(endsOnFor('2027-01-01', null), '');
});

test('scheduleProblem: dates inside the package', () => {
  const rows = [{ on: '2027-01-01' }, { on: '2027-01-20' }];
  assert.equal(scheduleProblem(rows, { startsOn: '2027-01-01', endsOn: '2027-01-31' }), '');
  assert.match(scheduleProblem(rows, { startsOn: '2027-01-02' }), /Тренировка 1: дата раньше начала/);
  assert.match(scheduleProblem(rows, { startsOn: '2027-01-01', endsOn: '2027-01-14' }), /Тренировка 2: дата позже окончания/);
  assert.match(scheduleProblem([{ on: '' }], { startsOn: '2027-01-01' }), /укажите дату/);
});

test('assignPackage sends the RPC arguments; errors are readable, SQLSTATE kept', async () => {
  const sb = rpcSb(() => ({ data: { packages: [{ client_id: 'c', package_id: 'p' }], sessions: 2 }, error: null }));
  const res = await assignPackage(sb, { templateId: 't', clientIds: ['c'], title: 'Старт', sessionsTotal: 3, startsOn: '2027-01-01', endsOn: '', paid: true, note: '',
    schedule: [{ workoutId: 'w1', on: '2027-01-01' }, { workoutId: 'w2', on: '2027-01-03' }] });
  assert.equal(res.sessions, 2);
  assert.deepEqual(sb.calls[0], ['assign_package', { p_template_id: 't', p_client_ids: ['c'], p_title: 'Старт', p_sessions_total: 3, p_starts_on: '2027-01-01',
    p_ends_on: null, p_paid: true, p_note: null, p_schedule: [{ workout_template_id: 'w1', scheduled_on: '2027-01-01' }, { workout_template_id: 'w2', scheduled_on: '2027-01-03' }] }]);
  const busy = rpcSb(() => ({ data: null, error: { code: 'P0001', message: 'active_package_exists', details: 'c' } }));
  const e = await assignPackage(busy, { templateId: 't', clientIds: ['c'], title: 'x', sessionsTotal: 1, startsOn: '2027-01-01' }).catch((x) => x);
  assert.equal(e.message, 'У клиента уже есть активный пакет — завершите текущий пакет');
  assert.equal(e.cause.code, 'P0001');
  assert.deepEqual(schedulePayload([{ workoutId: 'w', on: 'd' }]), [{ workout_template_id: 'w', scheduled_on: 'd' }]);
});

test('unassign / clients list RPCs', async () => {
  const sb = rpcSb((n) => ({ data: n === 'unassign_package' ? { cancelled: 2, kept: 1 } : [{ client_id: 'c' }], error: null }));
  assert.deepEqual(await unassignPackage(sb, 'p'), { cancelled: 2, kept: 1 });
  assert.deepEqual(sb.calls[0], ['unassign_package', { p_client_package_id: 'p' }]);
  assert.equal((await listTemplateClients(sb, 't')).length, 1);
  assert.deepEqual(sb.calls[1], ['list_package_template_clients', { p_template_id: 't' }]);
});

test('assignErrorMessage covers the server refusals', () => {
  assert.match(assignErrorMessage({ cause: { code: '42501', message: 'only active clients of the trainer' } }), /своему активному клиенту/);
  assert.match(assignErrorMessage({ cause: { code: '42501', message: 'only a verified trainer' } }), /проверенный тренер/);
  assert.match(assignErrorMessage({ cause: { code: '22023', message: 'the package is not active' } }), /не активен/);
  assert.match(assignErrorMessage({ cause: { code: '22023', message: 'a workout outside the package dates' } }), /вне срока/);
});

test('packagePlaqueHtml: «Пакет: … · осталось N занятий» for the active package only (owner\'s В7)', () => {
  assert.equal(packagePlaqueHtml([{ status: 'closed', title: 'Старый', sessions_total: 8, sessions_used: 8 }]), '');
  const html = packagePlaqueHtml([{ status: 'active', title: 'Старт <b>', sessions_total: 8, sessions_used: 3 }]);
  assert.match(html, /data-pkg-plaque/);
  assert.match(html, /Пакет: <b>Старт &lt;b&gt;<\/b> · осталось 5 занятий/);
  assert.match(packagePlaqueHtml([{ status: 'active', title: 'x', sessions_total: 2, sessions_used: 1 }]), /осталось 1 занятие/);
});

test('templatePickerHtml: only active templates with workouts, then «＋ Создать новый пакет»', () => {
  const html = templatePickerHtml({ templates: [{ id: 'a', name: 'Старт', active: true, workoutIds: ['w'] }, { id: 'b', name: 'Выкл', active: false, workoutIds: ['w'] },
    { id: 'c', name: 'Пустой', active: true, workoutIds: [] }], terms: () => '8 занятий · 14 дней' });
  assert.match(html, /data-pkg-template="a"/);
  assert.doesNotMatch(html, /data-pkg-template="b"|data-pkg-template="c"/);
  assert.match(html, /8 занятий · 14 дней/);
  assert.match(html, /data-pkg-action="blank"/);
});

test('assignDraftFromTemplate + nextAssignDraft: dates follow the start / interval / sessions, a row edit is kept', () => {
  const t = { id: 't', name: 'Старт', workoutIds: ['w1', 'w2'], sessionsTotal: 3, validDays: 10, note: 'n' };
  const d = assignDraftFromTemplate(t, '2027-01-01');
  assert.equal(d.endsOn, '2027-01-10');
  assert.deepEqual(d.rows.map((r) => r.on), ['2027-01-01', '2027-01-03', '2027-01-05']);
  const kept = nextAssignDraft(d, { ...d, rowDates: ['2027-01-01', '2027-01-04', '2027-01-05'] }, t.workoutIds);
  assert.equal(kept.rows[1].on, '2027-01-04');
  const moved = nextAssignDraft(kept, { ...kept, startsOn: '2027-01-02', every: '3', rowDates: [] }, t.workoutIds);
  assert.deepEqual(moved.rows.map((r) => r.on), ['2027-01-02', '2027-01-05', '2027-01-08']);
  const more = nextAssignDraft(moved, { ...moved, total: '4', rowDates: [] }, t.workoutIds);
  assert.deepEqual(more.rows.map((r) => r.workoutId), ['w1', 'w2', 'w1', 'w2']);
});

test('assignFormHtml: the fields, the interval and one date per workout row', () => {
  const d = assignDraftFromTemplate({ id: 't', name: 'Старт', workoutIds: ['w1'], sessionsTotal: 2, validDays: null, note: '' }, '2027-01-01');
  const html = assignFormHtml({ draft: d, titles: { w1: 'Ноги <i>' } });
  assert.match(html, /form data-pkg-assign-form/);
  assert.equal((html.match(/data-plan-row="/g) || []).length, 2);
  assert.match(html, /Ноги &lt;i&gt;/);
  assert.match(html, /id="pa-every"[^>]*value="2"/);
  assert.match(html, /id="pa-end"[^>]*value=""/);
});

test('texts', () => {
  assert.equal(assignedText('Старт', 3), 'Пакет «Старт» назначен: 3 тренировки в плане');
  assert.equal(assignedText('Разовый', 0), 'Пакет «Разовый» назначен: без тренировок в плане');
  assert.equal(assignedText('Старт', 6, 2), 'Пакет «Старт» назначен 2 клиентам: 3 тренировки в плане');
  assert.equal(packageAssignedNotificationText({ title: 'Старт', sessions_total: 8 }), 'Тренер назначил пакет «Старт»: 8 занятий');
  assert.equal(packageAssignedNotificationText(null), 'Тренер назначил вам пакет');
});

// ---- v1.27.0
import { countFutureSessions, unassignConfirmText, unassignedText, clientPickerHtml, templateClientsHtml, countActiveCopies } from '../js/supabase/package-assign.js';

const querySb = (result) => {
  const calls = [];
  const b = new Proxy({}, { get(_t, prop) { if (prop === 'then') return (res) => res(result); return (...a) => { calls.push([prop, ...a]); return b; }; } });
  return { calls, from: (t) => { calls.push(['from', t]); return b; } };
};

test('countFutureSessions: the same rule as unassign_package — planned, not started, from today', async () => {
  const sb = querySb({ data: null, count: 2, error: null });
  assert.equal(await countFutureSessions(sb, 'p', '2027-01-05'), 2);
  const c = JSON.stringify(sb.calls);
  for (const part of ['["eq","assigned_package_id","p"]', '["eq","status","planned"]', '["is","started_at",null]', '["gte","scheduled_on","2027-01-05"]']) assert.ok(c.includes(part), part);
  await assert.rejects(countFutureSessions(querySb({ data: null, error: { code: '42501', message: 'x' } }), 'p', 'd'));
});

test('countActiveCopies: active copies per template', async () => {
  const sb = querySb({ data: [{ template_id: 'a', status: 'active' }, { template_id: 'a', status: 'active' }, { template_id: 'b', status: 'active' }, { template_id: 'c', status: 'closed' }], error: null });
  assert.deepEqual(await countActiveCopies(sb), { a: 2, b: 1 });
});

test('unassign texts (owner\'s В5)', () => {
  assert.equal(unassignConfirmText(3), 'Будет отменено 3 будущих тренировки, выполненные останутся');
  assert.equal(unassignConfirmText(1), 'Будет отменена 1 будущая тренировка, выполненные останутся');
  assert.equal(unassignConfirmText(5), 'Будет отменено 5 будущих тренировок, выполненные останутся');
  assert.match(unassignConfirmText(0), /Будущих тренировок по плану нет/);
  assert.match(unassignConfirmText(-1), /Незапущенные будущие тренировки/);
  assert.equal(unassignedText({ cancelled: 2, kept: 1 }), 'Назначение снято: отменено 2 тренировки');
  assert.equal(unassignedText({ cancelled: 0 }), 'Назначение снято');
});

test('clientPickerHtml: a client with an active package is disabled — «Завершите текущий пакет» (owner\'s В3)', () => {
  const html = clientPickerHtml({ clients: [{ id: 'a', name: 'Анна' }, { id: 'b', name: 'Борис <b>' }], busyIds: ['a'], picked: ['b', 'a'] });
  assert.match(html, /data-pkg-client="a" disabled>/);
  assert.match(html, /data-pkg-client="b" checked>/);
  assert.equal((html.match(/Завершите текущий пакет/g) || []).length, 1);
  assert.match(html, /Борис &lt;b&gt;/);
  assert.match(clientPickerHtml({ clients: [{ id: 'a', name: 'А' }], busyIds: ['a'] }), /У всех клиентов уже есть активный пакет/);
  assert.match(clientPickerHtml({ clients: [] }), /Активных клиентов пока нет/);
});

test('templateClientsHtml: left of total, end, paid; «Снять назначение» → the confirmation with the count', () => {
  const rows = [{ package_id: 'p1', client_name: 'Анна', sessions_total: 8, sessions_left: 5, ends_on: '2027-01-31', paid: true },
    { package_id: 'p2', client_name: 'Борис', sessions_total: 3, sessions_left: 3, ends_on: null, paid: false }];
  const html = templateClientsHtml({ rows, assignHref: '#/packages/t/assign' });
  assert.match(html, /Анна<\/b><span class="mut">осталось 5 из 8 · до 31 янв\. · оплачен/);
  assert.match(html, /осталось 3 из 3 · не оплачен/);
  assert.equal((html.match(/data-pkg-unassign="/g) || []).length, 2);
  assert.match(html, /href="#\/packages\/t\/assign" data-pkg-assign-many/);
  const counting = templateClientsHtml({ rows, confirm: { packageId: 'p1', future: null } });
  assert.match(counting, /Считаем будущие тренировки/);
  assert.match(counting, /data-pkg-unassign-confirm="p1" disabled/);
  const ready = templateClientsHtml({ rows, confirm: { packageId: 'p1', future: 2 } });
  assert.match(ready, /Будет отменено 2 будущих тренировки, выполненные останутся/);
  assert.match(ready, /data-pkg-unassign-confirm="p1">/);
  assert.match(templateClientsHtml({ rows: [] }), /Пакет пока никому не назначен/);
  assert.doesNotMatch(templateClientsHtml({ rows: [] }), /data-pkg-assign-many/);
});
