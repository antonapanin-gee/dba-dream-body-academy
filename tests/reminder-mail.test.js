import test from 'node:test';
import assert from 'node:assert/strict';
import { buildReminderEmail, whenLabel, safeZone } from '../supabase/functions/_shared/reminder-mail.js';

const SID = '00000000-0000-4000-8000-0000000024a1';
// 2026-12-20 12:00 UTC = 15:00 in Moscow
const NOW = new Date('2026-12-20T12:00:00Z');

test('whenLabel: today / tomorrow / a date, in the client time zone', () => {
  assert.equal(whenLabel({ startsAt: '2026-12-20T15:00:00Z', hasTime: true, timezone: 'Europe/Moscow', now: NOW }), 'сегодня в 18:00');
  assert.equal(whenLabel({ startsAt: '2026-12-21T06:30:00Z', hasTime: true, timezone: 'Europe/Moscow', now: NOW }), 'завтра в 09:30');
  assert.equal(whenLabel({ startsAt: '2026-12-20T21:00:00Z', hasTime: false, timezone: 'Europe/Moscow', now: NOW }), 'завтра',
    'a date-only workout: midnight Moscow of the 21st is «завтра», no time');
  assert.match(whenLabel({ startsAt: '2026-12-25T10:00:00Z', hasTime: true, timezone: 'UTC', now: NOW }), /^25 декабря в 10:00$/);
  assert.equal(safeZone('Mars/Olympus'), 'UTC');
  assert.equal(whenLabel({ startsAt: '2026-12-20T15:00:00Z', hasTime: true, timezone: 'Mars/Olympus', now: NOW }), 'сегодня в 15:00');
});

test('buildReminderEmail: day and hour letters, link to the workout, escaped title', () => {
  const day = buildReminderEmail({ threshold: 'day', startsAt: '2026-12-21T15:00:00Z', hasTime: true, title: 'Ноги <b>',
    trainerName: 'Данил', timezone: 'Europe/Moscow', sessionId: SID, appUrl: 'https://dba.geepix.art/', now: NOW });
  assert.equal(day.subject, 'DBA: тренировка завтра в 18:00 — «Ноги <b>»');
  assert.match(day.text, /Напоминаем: тренировка «Ноги <b>» — завтра в 18:00\./);
  assert.match(day.text, /Тренер: Данил\./);
  assert.match(day.text, new RegExp(`https://dba\\.geepix\\.art/#/client/sessions/${SID}`));
  assert.match(day.html, /«Ноги &lt;b&gt;»/);
  assert.doesNotMatch(day.html, /<b>»/);
  const hour = buildReminderEmail({ threshold: 'hour', startsAt: '2026-12-20T15:00:00Z', hasTime: true, title: 'Спина',
    timezone: 'Europe/Moscow', sessionId: SID, now: NOW });
  assert.equal(hour.subject, 'DBA: через час тренировка «Спина»');
  assert.match(hour.text, /^Через час тренировка «Спина» — сегодня в 18:00\./);
  assert.doesNotMatch(hour.text, /Тренер:/);
  assert.throws(() => buildReminderEmail({ threshold: /** @type {any} */ ('week'), startsAt: NOW, hasTime: true, title: 'x', sessionId: SID }));
  assert.throws(() => buildReminderEmail({ threshold: 'day', startsAt: NOW, hasTime: true, title: 'x', sessionId: 'nope' }));
});
