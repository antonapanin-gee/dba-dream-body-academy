import test from 'node:test';
import assert from 'node:assert/strict';
import { createFakeSupabase } from './fake-supabase.js';
import {
  sessionTimeValue, sessionTimeIso, reminderSettingsHtml, sessionTimeHtml, reminderNotificationText, reminderErrorMessage,
  getReminderSettings, saveReminderSettings, setSessionTime, syncMyTimezone, REMINDERS_OFF,
} from '../js/supabase/reminders.js';

test('sessionTimeIso / sessionTimeValue round-trip in the browser zone; bad input is null', () => {
  const iso = sessionTimeIso('2026-12-21', '18:30');
  assert.equal(iso, new Date(2026, 11, 21, 18, 30).toISOString());
  assert.equal(sessionTimeValue(iso), '18:30');
  assert.equal(sessionTimeIso('2026-12-21', ''), null);
  assert.equal(sessionTimeIso('2026-12-21', '24:00'), null);
  assert.equal(sessionTimeIso('', '10:00'), null);
  assert.equal(sessionTimeValue(null), '');
  assert.equal(sessionTimeValue('nonsense'), '');
});

test('reminderSettingsHtml: off by default (boxes pre-ticked to turn on), on with the saved values', () => {
  const off = reminderSettingsHtml({ settings: { ...REMINDERS_OFF } });
  assert.match(off, /data-reminder-status="off">Напоминания выключены/);
  assert.match(off, /id="rem-day" name="day" type="checkbox" checked/);
  assert.match(off, />Включить напоминания</);
  assert.doesNotMatch(off, /data-reminder-off/);
  const on = reminderSettingsHtml({ settings: { day_before: true, hour_before: false, email: false, enabled: true }, message: 'Настройки сохранены' });
  assert.match(on, /data-reminder-status="on"/);
  assert.match(on, /id="rem-hour" name="hour" type="checkbox">/);
  assert.match(on, /id="rem-email" name="email" type="checkbox">/);
  assert.match(on, /data-reminder-off/);
  assert.match(on, /role="status">Настройки сохранены/);
  assert.match(reminderSettingsHtml({ status: 'loading' }), /Загрузка/);
  assert.match(reminderSettingsHtml({ status: 'error', message: '<x>' }), /&lt;x&gt;/);
});

test('sessionTimeHtml: the trainer form, the client text, nothing without a date / time', () => {
  const at = new Date(2026, 11, 21, 7, 5).toISOString();
  const form = sessionTimeHtml({ scheduledOn: '2026-12-21', scheduledAt: at, canEdit: true });
  assert.match(form, /form class="row session-time-form" data-session-time-form/);
  assert.match(form, /id="session-time" name="time" type="time" value="07:05"/);
  assert.match(form, /data-session-time-clear/);
  assert.doesNotMatch(sessionTimeHtml({ scheduledOn: '2026-12-21', scheduledAt: null, canEdit: true }), /data-session-time-clear/);
  assert.equal(sessionTimeHtml({ scheduledOn: null, scheduledAt: null, canEdit: true }), '');
  assert.match(sessionTimeHtml({ scheduledOn: '2026-12-21', scheduledAt: at, canEdit: false }), /data-session-time="07:05">Начало в <b>07:05<\/b>/);
  assert.equal(sessionTimeHtml({ scheduledOn: '2026-12-21', scheduledAt: null, canEdit: false }), '');
});

test('reminderNotificationText: hour / today / tomorrow / with the time', () => {
  const now = new Date(2026, 11, 20, 12, 0);
  assert.equal(reminderNotificationText({ reminder_threshold: 'hour' }, { title: 'Ноги' }, now), 'Через час тренировка «Ноги»');
  const tomorrow = new Date(2026, 11, 21, 18, 0).toISOString();
  assert.equal(reminderNotificationText({ reminder_threshold: 'day', reminder_for: tomorrow }, { title: 'Ноги', scheduled_at: tomorrow }, now),
    'Напоминание: тренировка «Ноги» завтра в 18:00');
  const later = new Date(2026, 11, 20, 20, 0).toISOString();
  assert.equal(reminderNotificationText({ reminder_threshold: 'day', reminder_for: later }, null, now), 'Напоминание: тренировка сегодня');
  assert.equal(reminderNotificationText(null, null, now), 'Напоминание: скоро тренировка');
  assert.match(reminderErrorMessage({ message: "the time must be on the workout's date" }), /в день тренировки/);
});

test('services: settings read / save, session time, timezone sync only when it differs', async () => {
  const sb = createFakeSupabase({ results: {
    'from:trainer_reminder_settings': [{ data: null, error: null }, { data: { day_before: true, hour_before: false, email: true }, error: null }],
    'rpc:set_reminder_settings': { data: { trainer_id: 't', day_before: true, hour_before: true, email: false }, error: null },
  } });
  assert.deepEqual(await getReminderSettings(sb), { ...REMINDERS_OFF });
  assert.deepEqual(await getReminderSettings(sb), { day_before: true, hour_before: false, email: true, enabled: true });
  assert.deepEqual(await saveReminderSettings(sb, { day_before: true, hour_before: true, email: false }), { day_before: true, hour_before: true, email: false, enabled: true });
  await setSessionTime(sb, 's1', '');
  const rpcs = sb.calls.filter((c) => c.type === 'rpc');
  assert.deepEqual(rpcs[0].args, { p_day_before: true, p_hour_before: true, p_email: false });
  assert.deepEqual(rpcs[1], { type: 'rpc', fn: 'set_session_time', args: { p_session_id: 's1', p_starts_at: null } });
  assert.equal(await syncMyTimezone(sb, 'u1', 'Europe/Moscow', 'Europe/Moscow'), false);
  const before = sb.calls.length;
  assert.equal(await syncMyTimezone(sb, 'u1', 'UTC', 'Europe/Moscow'), true);
  const upd = sb.calls.slice(before)[0];
  assert.equal(upd.table, 'profiles');
  assert.deepEqual(upd.chain[0], ['update', { timezone: 'Europe/Moscow' }]);
});

test('drafts survive a redraw: the boxes and the typed time win over the saved values', () => {
  const saved = { day_before: true, hour_before: true, email: true, enabled: true };
  const html = reminderSettingsHtml({ settings: saved, draft: { day: true, hour: false, email: false } });
  assert.match(html, /id="rem-day" name="day" type="checkbox" checked/);
  assert.match(html, /id="rem-hour" name="hour" type="checkbox">/);
  assert.match(html, /id="rem-email" name="email" type="checkbox">/);
  const t = sessionTimeHtml({ scheduledOn: '2026-12-21', scheduledAt: null, canEdit: true, draft: '07:45' });
  assert.match(t, /type="time" value="07:45"/);
  assert.match(sessionTimeHtml({ scheduledOn: '2026-12-21', scheduledAt: null, canEdit: true, draft: '' }), /type="time" value=""/);
});
