// раунд 2, правка 5 (DBA-M06): workout rows — the date on the left, relative day, status,
// «просрочена»; upcoming nearest first, finished newest first.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  localIsoDay, sessionDay, relativeDay, dateText, isOverdue, sortUpcoming, sortRecent, statusOf,
  sessionRowHtml, sessionListsHtml,
} from '../js/supabase/session-list-view.js';

const NOW = new Date(2026, 11, 19, 15, 0); // 19 Dec 2026, local time

test('localIsoDay / relativeDay: сегодня, завтра, вчера, else nothing', () => {
  assert.equal(localIsoDay(NOW), '2026-12-19');
  assert.equal(relativeDay('2026-12-19', NOW), 'сегодня');
  assert.equal(relativeDay('2026-12-20', NOW), 'завтра');
  assert.equal(relativeDay('2026-12-18', NOW), 'вчера');
  assert.equal(relativeDay('2026-12-21', NOW), '');
  assert.equal(relativeDay('2026-12-17', NOW), '');
  assert.equal(relativeDay(null, NOW), '');
  // across a month and a year boundary
  assert.equal(relativeDay('2027-01-01', new Date(2026, 11, 31, 23, 30)), 'завтра');
  assert.equal(relativeDay('2026-11-30', new Date(2026, 11, 1, 0, 10)), 'вчера');
});

test('dateText: «20 дек», the year only when not this year, «без даты»', () => {
  assert.equal(dateText('2026-12-20', NOW), '20 дек');
  assert.equal(dateText('2026-05-03', NOW), '3 мая');
  assert.equal(dateText('2027-01-02', NOW), '2 янв 2027');
  assert.equal(dateText(null, NOW), 'без даты');
  assert.equal(dateText('bad', NOW), 'без даты');
});

test('sessionDay: a finished workout shows the day it was finished, else the planned day', () => {
  const done = { id: 'a', status: 'completed', scheduled_on: '2026-12-10', completed_at: new Date(2026, 11, 12, 18, 0).toISOString() };
  assert.equal(sessionDay(done), '2026-12-12');
  assert.equal(sessionDay({ id: 'b', status: 'skipped', scheduled_on: '2026-12-10', completed_at: null }), '2026-12-10');
  assert.equal(sessionDay({ id: 'c', status: 'planned', scheduled_on: '2026-12-22', completed_at: '2026-12-01T10:00:00Z' }), '2026-12-22');
  assert.equal(sessionDay({ id: 'd', status: 'planned', scheduled_on: null }), null);
});

test('isOverdue / statusOf: only a planned workout before today is «просрочена»', () => {
  assert.equal(isOverdue({ id: 'a', status: 'planned', scheduled_on: '2026-12-18' }, NOW), true);
  assert.equal(isOverdue({ id: 'b', status: 'planned', scheduled_on: '2026-12-19' }, NOW), false, 'today is not overdue');
  assert.equal(isOverdue({ id: 'c', status: 'in_progress', scheduled_on: '2026-12-10' }, NOW), false, 'started is not overdue');
  assert.equal(isOverdue({ id: 'd', status: 'completed', scheduled_on: '2026-12-10' }, NOW), false);
  assert.equal(isOverdue({ id: 'e', status: 'planned', scheduled_on: null }, NOW), false);
  assert.deepEqual(statusOf({ id: 'a', status: 'planned', scheduled_on: '2026-12-18' }, NOW), { code: 'overdue', label: 'просрочена' });
  assert.deepEqual(statusOf({ id: 'b', status: 'planned', scheduled_on: '2026-12-20' }, NOW), { code: 'planned', label: 'запланирована' });
  assert.deepEqual(statusOf({ id: 'c', status: 'skipped' }, NOW), { code: 'skipped', label: 'пропущена' });
});

test('sortUpcoming: nearest first (overdue on top), undated last; sortRecent: newest first', () => {
  const up = [
    { id: 'x', scheduled_on: null }, { id: 'c', scheduled_on: '2026-12-25' },
    { id: 'a', scheduled_on: '2026-12-15' }, { id: 'b', scheduled_on: '2026-12-19' },
  ];
  assert.deepEqual(sortUpcoming(up).map((s) => s.id), ['a', 'b', 'c', 'x']);
  assert.deepEqual(up.map((s) => s.id), ['x', 'c', 'a', 'b'], 'the input is not mutated');
  const done = [
    { id: 'old', status: 'completed', scheduled_on: '2026-12-01', completed_at: '2026-12-01T18:00:00Z' },
    { id: 'skip', status: 'skipped', scheduled_on: '2026-12-14', completed_at: null },
    { id: 'new', status: 'completed', scheduled_on: '2026-12-10', completed_at: '2026-12-17T18:00:00Z' },
  ];
  assert.deepEqual(sortRecent(done).map((s) => s.id), ['new', 'skip', 'old']);
});

test('sessionRowHtml: the date column first (date, relative day, status), title after it, escaped', () => {
  const html = sessionRowHtml({ id: 's1', title: '<b>Ноги</b>', scheduled_on: '2026-12-20', status: 'planned' },
    { href: '#/client/sessions/s1', extra: ' <span class="src-tag">от тренера</span>', now: NOW });
  assert.match(html, /^<a class="session-row" href="#\/client\/sessions\/s1" data-session-row="s1"/);
  assert.match(html, /<span class="session-when" data-session-when="2026-12-20"><span class="session-date">20 дек<\/span><span class="session-rel">завтра<\/span><span class="session-status" data-status="planned">запланирована<\/span><\/span><span class="session-row-main"><span class="session-row-title">&lt;b&gt;Ноги&lt;\/b&gt; <span class="src-tag">от тренера<\/span>/);
  assert.ok(html.indexOf('session-when') < html.indexOf('session-row-title'), 'the date stands left of the title');
  assert.match(html, /aria-label="Открыть тренировку &lt;b&gt;Ноги&lt;\/b&gt;, завтра, 20 дек, запланирована"/);
  assert.doesNotMatch(html, /session-row-meta/, 'no empty meta');
});

test('sessionRowHtml: an overdue workout is marked «просрочена»; RPE goes to the meta', () => {
  const late = sessionRowHtml({ id: 's2', title: 'Спина', scheduled_on: '2026-12-15', status: 'planned' }, { href: '#', now: NOW });
  assert.match(late, /class="session-row is-overdue"/);
  assert.match(late, /<span class="session-date">15 дек<\/span><span class="session-status" data-status="overdue">просрочена<\/span>/);
  const done = sessionRowHtml({ id: 's3', title: 'Грудь', scheduled_on: '2026-12-18', status: 'completed', completed_at: null },
    { href: '#', meta: 'RPE 7', now: NOW });
  assert.match(done, /<span class="session-rel">вчера<\/span><span class="session-status" data-status="completed">выполнена<\/span>/);
  assert.match(done, /<span class="session-row-meta mut">RPE 7<\/span>/);
  assert.doesNotMatch(done, /is-overdue/);
});

test('sessionListsHtml: «Предстоящие» nearest first, «Выполненные» newest first, extra per row, RPE only when asked', () => {
  const list = {
    upcoming: [{ id: 'u2', title: 'Позже', scheduled_on: '2026-12-24', status: 'planned' },
      { id: 'u1', title: 'Просрочена', scheduled_on: '2026-12-16', status: 'planned' },
      { id: 'u0', title: 'Сегодня', scheduled_on: '2026-12-19', status: 'in_progress' }],
    recent: [{ id: 'r1', title: 'Раньше', scheduled_on: '2026-12-05', status: 'completed', completed_at: '2026-12-05T18:00:00Z', perceived_effort: 6 },
      { id: 'r2', title: 'Недавно', scheduled_on: '2026-12-17', status: 'skipped', completed_at: null }],
  };
  const html = sessionListsHtml(list, { href: (s) => `#/x/${s.id}`, extra: (s) => `<i data-x="${s.id}"></i>`, effort: true, now: NOW });
  const ids = [...html.matchAll(/data-session-row="(\w+)"/g)].map((m) => m[1]);
  assert.deepEqual(ids, ['u1', 'u0', 'u2', 'r2', 'r1']);
  assert.ok(html.indexOf('<h3>Предстоящие</h3>') < html.indexOf('<h3>Выполненные</h3>'));
  assert.match(html, /<span class="session-rel">сегодня<\/span><span class="session-status" data-status="in_progress">идёт сейчас<\/span>/);
  assert.match(html, /<i data-x="r1"><\/i>/);
  assert.match(html, /RPE 6/);
  assert.doesNotMatch(sessionListsHtml(list, { href: () => '#', now: NOW }), /RPE/);
  assert.equal(sessionListsHtml({ upcoming: [], recent: [] }, { href: () => '#', now: NOW }), '');
});
