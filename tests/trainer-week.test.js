// Раунд 4, этап 2, пункт 7 (DBA-M11 part 1, v1.24.0): the trainer's week calendar «Календарь».
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  listTrainerWeek, rescheduleSession, calendarErrorMessage, isoDay, isoWeek, weekMonday, weekFromParam, weekDays, shiftWeek,
  dayText, weekTitle, calendarStatus, weekSummary, timeText, calendarHref, trainerWeekHtml, rescheduleHtml,
} from '../js/supabase/trainer-week.js';

const row = (over = {}) => ({
  id: 's1', client_id: 'c1', client_name: 'Анна <b>', client_avatar_url: null, title: 'Ноги', scheduled_on: '2026-12-21',
  scheduled_at: null, status: 'planned', source: 'trainer', completed_at: null, ...over,
});

test('ISO weeks: Monday first, the Thursday decides the year (2026 has 53 weeks)', () => {
  assert.equal(isoWeek(new Date(2026, 11, 21)), '2026-W52');
  assert.equal(isoWeek(new Date(2026, 11, 27)), '2026-W52', 'Sunday belongs to the same week');
  assert.equal(isoWeek(new Date(2026, 11, 28)), '2026-W53');
  assert.equal(isoWeek(new Date(2027, 0, 3)), '2026-W53', '3 Jan 2027 is still in week 53 of 2026');
  assert.equal(isoWeek(new Date(2027, 0, 4)), '2027-W01');
  assert.equal(isoWeek(new Date(2026, 0, 1)), '2026-W01');
  assert.equal(isoWeek(new Date(2021, 0, 3)), '2020-W53');
});

test('weekMonday / weekDays / shiftWeek round-trip, invalid weeks are refused', () => {
  assert.equal(isoDay(/** @type {Date} */ (weekMonday('2026-W52'))), '2026-12-21');
  assert.equal(isoDay(/** @type {Date} */ (weekMonday('2027-W01'))), '2027-01-04');
  assert.deepEqual(weekDays('2026-W53'), ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03']);
  assert.equal(shiftWeek('2026-W52', 1), '2026-W53');
  assert.equal(shiftWeek('2026-W53', 1), '2027-W01');
  assert.equal(shiftWeek('2027-W01', -1), '2026-W53');
  assert.equal(shiftWeek('2026-W01', -1), '2025-W52');
  for (const bad of ['2027-W53', '2026-W00', '2026-W54', '2026-52', '', 'x']) assert.equal(weekMonday(bad), null, bad);
  assert.deepEqual(weekDays('nope'), []);
  assert.equal(weekFromParam('2026-W10', new Date(2026, 11, 21)), '2026-W10');
  assert.equal(weekFromParam('2027-W53', new Date(2026, 11, 21)), '2026-W52', 'an invalid week falls back to today');
  assert.equal(weekFromParam(null, new Date(2026, 11, 21)), '2026-W52');
});

test('day and week titles', () => {
  assert.equal(dayText('2026-12-21'), '21 дек');
  assert.equal(weekTitle('2026-W52'), '21–27 дек 2026');
  assert.equal(weekTitle('2026-W53'), '28 дек – 3 янв 2027');
  assert.equal(isoDay(new Date(2026, 11, 31), 1), '2027-01-01');
});

test('calendar status: a planned workout whose day has passed is «просрочена»', () => {
  const today = '2026-12-21';
  assert.equal(calendarStatus(row({ status: 'completed' }), today), 'done');
  assert.equal(calendarStatus(row({ status: 'skipped' }), today), 'skipped');
  assert.equal(calendarStatus(row({ status: 'in_progress', scheduled_on: '2026-12-01' }), today), 'in_progress');
  assert.equal(calendarStatus(row({ scheduled_on: '2026-12-20' }), today), 'overdue');
  assert.equal(calendarStatus(row({ scheduled_on: today }), today), 'planned', 'today is not overdue yet');
  assert.deepEqual(weekSummary([row({ status: 'completed' }), row({ scheduled_on: '2026-12-20' }), row({ status: 'skipped' }), row(), row({ status: 'in_progress' })], today),
    { total: 5, done: 1, overdue: 2, ahead: 2 });
});

test('time text and the calendar hash', () => {
  assert.equal(timeText(null), '');
  assert.equal(timeText('bad'), '');
  assert.equal(timeText(new Date(2026, 11, 21, 7, 5).toISOString()), '07:05');
  assert.equal(calendarHref('2026-W52'), '#/calendar?week=2026-W52');
  assert.equal(calendarHref('2026-W52', 'a b'), '#/calendar?week=2026-W52&client=a%20b');
});

test('trainerWeekHtml: navigation, filter, 7 days, items, totals; «＋» only with a client', () => {
  const st = {
    week: '2026-W52', today: '2026-12-21', status: 'ready', clientId: '',
    clients: [{ id: 'c1', name: 'Анна <b>' }, { id: 'c2', name: 'Борис' }],
    rows: [row({ scheduled_at: new Date(2026, 11, 21, 18, 30).toISOString() }), row({ id: 's2', client_id: 'c2', client_name: 'Борис', scheduled_on: '2026-12-23', title: 'Спина' })],
  };
  const h = trainerWeekHtml(st);
  assert.match(h, /data-cal-week="2026-W52"/);
  assert.match(h, /21–27 дек 2026/);
  assert.match(h, /href="#\/calendar\?week=2026-W51" data-cal-prev/);
  assert.match(h, /href="#\/calendar\?week=2026-W53" data-cal-next/);
  assert.match(h, /data-cal-today aria-current="true"/);
  assert.equal((h.match(/data-cal-day="/g) || []).length, 7);
  assert.match(h, /class="cal-day is-today" data-cal-day="2026-12-21"/);
  assert.match(h, /data-cal-item="s1" data-cal-status="planned"/);
  assert.match(h, /href="#\/trainees\/c1\/sessions\/s1"/);
  assert.match(h, /<span class="cal-time">18:30<\/span>/);
  assert.match(h, /Анна &lt;b&gt;/, 'names are escaped');
  assert.doesNotMatch(h, /Анна <b>/);
  assert.match(h, /За неделю: <b>2<\/b> · выполнено <b>0<\/b> · просрочено <b>0<\/b> · впереди <b>2<\/b>/);
  assert.doesNotMatch(h, /data-cal-add/, 'no «＋» without a client');
  assert.match(h, /выберите клиента/);

  const one = trainerWeekHtml({ ...st, clientId: 'c2' });
  assert.doesNotMatch(one, /data-cal-item="s1"/, 'the filter keeps only that client');
  assert.match(one, /data-cal-item="s2"/);
  assert.match(one, /<option value="c2" selected>/);
  assert.match(one, /href="#\/trainees\/c2\/assign\/workout\?date=2026-12-24" data-cal-add="2026-12-24"/);
  assert.equal((one.match(/data-cal-add="/g) || []).length, 7);
  assert.match(one, /week=2026-W51&amp;client=c2/, 'week navigation keeps the client');

  const other = trainerWeekHtml({ ...st, week: '2026-W50' });
  assert.match(other, /class="btnlink ghost" href="#\/calendar\?week=2026-W52" data-cal-today>/);
  assert.match(trainerWeekHtml({ ...st, status: 'loading' }), /Загрузка календаря/);
  assert.match(trainerWeekHtml({ ...st, status: 'error', error: 'boom' }), /reloadCalendar\(\)/);
  assert.match(trainerWeekHtml({ ...st, status: 'unavailable' }), /пока недоступен/);
  assert.match(trainerWeekHtml({ ...st, rows: [] }), /За неделю: <b>0<\/b>/);
  assert.match(trainerWeekHtml(st, { avatarHtml: (n) => `<i data-av="${n === 'Борис' ? 'b' : 'a'}"></i>` }), /data-av="b"/);
});

test('rescheduleHtml: a date form with the current day', () => {
  const h = rescheduleHtml({ id: 's1', scheduled_on: '2026-12-21' });
  assert.match(h, /data-reschedule="s1" onsubmit="rescheduleSessionNow\(event\)"/);
  assert.match(h, /name="day" required value="2026-12-21"/);
  assert.match(h, />Перенести</);
  assert.match(rescheduleHtml({ id: 's1', scheduled_on: null }, { busy: true, message: 'Нет <x>' }), /disabled>Переношу…[\s\S]*Нет &lt;x&gt;/);
});

test('services: list_trainer_week and reschedule_assigned_session', async () => {
  const calls = [];
  const sb = (res) => ({ rpc: async (name, args) => { calls.push([name, args]); return res; } });
  assert.deepEqual(await listTrainerWeek(sb({ data: [row()], error: null }), '2026-12-21', '2026-12-27'), [row()]);
  assert.deepEqual(calls.at(-1), ['list_trainer_week', { p_from: '2026-12-21', p_to: '2026-12-27' }]);
  assert.equal(await listTrainerWeek(sb({ data: null, error: { code: 'PGRST202', message: 'x' } }), 'a', 'b'), null, 'no server function yet');
  assert.deepEqual(await listTrainerWeek(sb({ data: null, error: null }), 'a', 'b'), []);
  await assert.rejects(listTrainerWeek(sb({ data: null, error: { code: '42501', message: 'trainers only' } }), 'a', 'b'));

  assert.equal(await rescheduleSession(sb({ data: '2026-12-24', error: null }), 's1', '2026-12-24'), '2026-12-24');
  assert.deepEqual(calls.at(-1), ['reschedule_assigned_session', { p_session_id: 's1', p_on: '2026-12-24' }]);
  await assert.rejects(rescheduleSession(sb({ data: null, error: null }), 's1', ''), /Выберите день/);
  await assert.rejects(rescheduleSession(sb({ data: null, error: { code: '55000', message: 'x' } }), 's1', '2026-12-24'), /уже начал/);
  await assert.rejects(rescheduleSession(sb({ data: null, error: { code: '42501', message: 'x' } }), 's1', '2026-12-24'), /назначили вы/);
  await assert.rejects(rescheduleSession(sb({ data: null, error: { code: '42501', message: 'x' } }), 's1', '2026-12-24'),
    (/** @type {any} */ e) => e.cause?.code === '42501', 'the SQLSTATE is one level down, like every service');
  assert.equal(calendarErrorMessage(new Error('other')), 'other');
});
