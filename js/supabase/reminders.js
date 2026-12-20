// @ts-check
// Раунд 3, этап 2 — DBA-M17 «Напоминания» (migration 20261220110000, flag `reminders`).
//   * The trainer turns reminders on for his clients (a day before, an hour before, e-mail)
//     and gives a workout its start time; the database queues one reminder per threshold
//     (pg_cron), notify-unread e-mails it once (Resend).
//   * The client sees reminders in the app (toast + notifications) and the time on the workout.
// Service functions take the supabase client first; the rest are pure (browser.js PURE).
import { unwrap } from './client.js';

/** @param {unknown} s */
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => /** @type {Record<string, string>} */ ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** @typedef {{ day_before: boolean, hour_before: boolean, email: boolean }} ReminderSettings */

/** Settings off = no row. */
export const REMINDERS_OFF = Object.freeze({ day_before: false, hour_before: false, email: false, enabled: false });

// ------------------------------------------------------------------ service

/** The trainer's settings ({ enabled:false, … } without a row). @param {any} sb */
export async function getReminderSettings(sb) {
  const row = unwrap(await sb.from('trainer_reminder_settings').select('day_before, hour_before, email').maybeSingle());
  // maybeSingle gives one row or null; anything else counts as «not set up yet»
  return row && !Array.isArray(row) ? { day_before: row.day_before, hour_before: row.hour_before, email: row.email, enabled: true } : { ...REMINDERS_OFF };
}

/** @param {any} sb @param {ReminderSettings} s */
export async function saveReminderSettings(sb, { day_before, hour_before, email }) {
  const row = unwrap(await sb.rpc('set_reminder_settings', {
    p_day_before: Boolean(day_before), p_hour_before: Boolean(hour_before), p_email: Boolean(email),
  }));
  return { day_before: row.day_before, hour_before: row.hour_before, email: row.email, enabled: true };
}

/** Start time of a trainer workout (ISO) or null to clear it. @param {any} sb @param {string} sessionId @param {string | null} startsAt */
export async function setSessionTime(sb, sessionId, startsAt) {
  return unwrap(await sb.rpc('set_session_time', { p_session_id: sessionId, p_starts_at: startsAt || null }));
}

/**
 * Keep profiles.timezone equal to the browser's zone (date-only reminders come at 18:00 the
 * day before in it). Does nothing when they already match or the zone is unknown.
 * @param {any} sb @param {string} userId @param {string | null | undefined} profileZone @param {string} [browserZone]
 */
export async function syncMyTimezone(sb, userId, profileZone, browserZone = Intl.DateTimeFormat().resolvedOptions().timeZone) {
  if (!userId || !browserZone || browserZone === profileZone || browserZone.length > 64) return false;
  const { error } = await sb.from('profiles').update({ timezone: browserZone }).eq('id', userId);
  return !error;
}

// ------------------------------------------------------------------ pure

/** «HH:MM» of a start time in the browser's zone ('' for none). @param {string | null | undefined} scheduledAt */
export function sessionTimeValue(scheduledAt) {
  if (!scheduledAt) return '';
  const d = new Date(scheduledAt);
  if (Number.isNaN(d.getTime())) return '';
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/**
 * The workout's date + a local «HH:MM» -> ISO instant (null when the time is empty or invalid).
 * @param {string | null | undefined} day YYYY-MM-DD @param {string | null | undefined} time HH:MM
 */
export function sessionTimeIso(day, time) {
  if (!day || !time || !/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return null;
  const [y, m, d] = day.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  return new Date(y, m - 1, d, hh, mm).toISOString();
}

/**
 * The trainer's «Напоминания клиентам» card (#/trainer). form[data-reminder-form] with
 * #rem-day, #rem-hour, #rem-email.
 * draft — the boxes as the trainer left them, kept when the screen is redrawn before saving.
 * @param {{ settings?: ReminderSettings & { enabled?: boolean } | null, status?: string, busy?: boolean, message?: string,
 *   draft?: { day: boolean, hour: boolean, email: boolean } | null }} p
 */
export function reminderSettingsHtml({ settings, status = 'ready', busy = false, message = '', draft = null }) {
  if (status === 'loading' || status === 'idle') return '<div class="card" data-reminder-card><h2>Напоминания клиентам</h2><p class="mut">Загрузка…</p></div>';
  if (status === 'error') return `<div class="card" data-reminder-card><h2>Напоминания клиентам</h2><p class="mut">Не удалось загрузить настройки: ${esc(message)}</p></div>`;
  const s = settings || REMINDERS_OFF;
  const on = s.enabled ? (s.day_before || s.hour_before) : false;
  const box = (id, name, checked, text) => `<label class="pkg-check" for="${id}"><input id="${id}" name="${name}" type="checkbox"${checked ? ' checked' : ''}> ${text}</label>`;
  return `<div class="card" data-reminder-card><h2>Напоминания клиентам</h2>
 <p class="mut" data-reminder-status="${on ? 'on' : 'off'}">${on ? 'Клиенты получают напоминания о тренировках, которые вы назначили.' : 'Напоминания выключены.'}</p>
 <form data-reminder-form>
  ${box('rem-day', 'day', draft ? draft.day : s.enabled ? s.day_before : true, 'За день до тренировки')}
  ${box('rem-hour', 'hour', draft ? draft.hour : s.enabled ? s.hour_before : true, 'За час до тренировки <span class="mut">(если указано время)</span>')}
  ${box('rem-email', 'email', draft ? draft.email : s.enabled ? s.email : true, 'Дублировать на e-mail клиента')}
  <div class="row"><button class="pri" type="submit"${busy ? ' disabled' : ''}>${s.enabled ? 'Сохранить' : 'Включить напоминания'}</button>
  ${s.enabled && on ? `<button type="button" data-reminder-off${busy ? ' disabled' : ''}>Выключить</button>` : ''}</div>
 </form>
 ${message ? `<p class="mut" role="status">${esc(message)}</p>` : ''}
 <p class="mut">Без времени тренировки напоминание «за день» приходит накануне в 18:00 по времени клиента. Одно напоминание на каждый порог.</p></div>`;
}

/**
 * «Время начала» on a trainer workout: form[data-session-time-form] with #session-time, or
 * the time as text for the client / a finished workout.
 * draft — the time the trainer typed, kept when the screen is redrawn before saving.
 * @param {{ scheduledOn?: string | null, scheduledAt?: string | null, canEdit: boolean, busy?: boolean, message?: string, draft?: string | null }} p
 */
export function sessionTimeHtml({ scheduledOn, scheduledAt, canEdit, busy = false, message = '', draft = null }) {
  const value = sessionTimeValue(scheduledAt);
  if (!canEdit) return value ? `<p class="session-time" data-session-time="${esc(value)}">Начало в <b>${esc(value)}</b></p>` : '';
  if (!scheduledOn) return '';
  return `<form class="row session-time-form" data-session-time-form>
  <label for="session-time">Время начала</label><input id="session-time" name="time" type="time" value="${esc(draft ?? value)}">
  <button type="submit"${busy ? ' disabled' : ''}>Сохранить время</button>
  ${value ? `<button type="button" data-session-time-clear${busy ? ' disabled' : ''}>Убрать время</button>` : ''}
 </form>${message ? `<p class="mut" role="status">${esc(message)}</p>` : ''}`;
}

/**
 * Toast text for an in-app reminder.
 * @param {{ reminder_threshold?: string | null, reminder_for?: string | null } | null | undefined} n
 * @param {{ title?: string, scheduled_at?: string | null } | null | undefined} [session] @param {Date} [now]
 */
export function reminderNotificationText(n, session, now = new Date()) {
  const title = session?.title ? ` «${session.title}»` : '';
  if (n?.reminder_threshold === 'hour') return `Через час тренировка${title}`;
  const start = n?.reminder_for ? new Date(n.reminder_for) : null;
  if (!start || Number.isNaN(start.getTime())) return `Напоминание: скоро тренировка${title}`;
  const day = (/** @type {Date} */ d) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const when = day(start) === day(now) ? 'сегодня' : day(start) === day(tomorrow) ? 'завтра'
    : start.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
  const time = session?.scheduled_at ? ` в ${sessionTimeValue(session.scheduled_at)}` : '';
  return `Напоминание: тренировка${title} ${when}${time}`;
}

/** Russian text for a reminder RPC error. @param {any} err */
export function reminderErrorMessage(err) {
  const m = String(err?.message || err || '');
  if (/on the workout's date/.test(m)) return 'Время должно быть в день тренировки';
  if (/only a planned workout/.test(m)) return 'Время можно указать только у предстоящей тренировки';
  if (/trainers only|only the trainer|42501/.test(m)) return 'Это может сделать только тренер клиента';
  return m || 'Не удалось сохранить';
}

/** The workout of an in-app reminder (title, start) for the toast; null when unreadable. @param {any} sb @param {{ kind?: string, workout_session_id?: string | null }} n */
export async function getReminderSession(sb, n) {
  if (n?.kind !== 'workout_reminder' || !n.workout_session_id) return null;
  return unwrap(await sb.from('workout_sessions').select('id, title, scheduled_at').eq('id', n.workout_session_id).maybeSingle());
}
