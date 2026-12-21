// @ts-check
// Раунд 4, этап 2, пункт 7 (DBA-M11 part 1, v1.24.0, флаг trainerCalendar): the trainer's week calendar
// «Календарь» — #/calendar?week=2026-W52[&client=<id>]. Monday-first week, 7 columns on a wide screen, a
// list of days with today on top on a phone; every assigned workout of the active clients with time,
// client, title and status; filter by client; the week's totals; «＋» assigns a workout on that day
// (needs a client in the filter); «Перенести» in the opened workout. Pure helpers + one service.
import { unwrap } from './client.js';
import { esc } from './catalogue-cards.js';

/**
 * @typedef {{ id: string, client_id: string, client_name: string | null, client_avatar_url: string | null, title: string,
 *   scheduled_on: string, scheduled_at: string | null, status: string, source: string, completed_at: string | null }} WeekRow
 */

const missing = (/** @type {any} */ err) => !!err && ['PGRST202', '42883'].includes(err.code);

/**
 * The calling trainer's assigned workouts in a period (≤ 42 days); null when the server has no calendar yet.
 * @param {any} sb @param {string} from @param {string} to @returns {Promise<WeekRow[] | null>}
 */
export async function listTrainerWeek(sb, from, to) {
  const res = await sb.rpc('list_trainer_week', { p_from: from, p_to: to });
  if (missing(res?.error)) return null;
  const rows = unwrap(res);
  return Array.isArray(rows) ? rows : [];
}

/** A readable message for the calendar / «Перенести» errors. @param {any} err */
export function calendarErrorMessage(err) {
  const code = err?.cause?.code || err?.code;
  if (code === '42501') return 'Перенести можно только тренировку, которую назначили вы, пока связь с клиентом активна.';
  if (code === '55000') return 'Клиент уже начал или выполнил тренировку — перенос недоступен.';
  if (code === '22023') return 'Выберите день.';
  return err?.message || String(err);
}

/**
 * «Перенести»: move a not-started assigned workout to another day (only the date changes; the time moves with it).
 * @param {any} sb @param {string} sessionId @param {string} day YYYY-MM-DD @returns {Promise<string>}
 */
export async function rescheduleSession(sb, sessionId, day) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(day || ''))) throw new Error('Выберите день.');
  try {
    return unwrap(await sb.rpc('reschedule_assigned_session', { p_session_id: sessionId, p_on: day }));
  } catch (err) {
    const e = new Error(calendarErrorMessage(err));
    /** @type {any} */ (e).cause = /** @type {any} */ (err)?.cause || err; // the PostgREST error: err.cause.code is the SQLSTATE
    throw e;
  }
}

// ------------------------------------------------------------------ dates (local calendar)

/** YYYY-MM-DD of a local date shifted by n days. @param {Date} d @param {number} [n] */
export function isoDay(d, n = 0) {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
}
/** @param {string} s @returns {Date | null} */
function parseDay(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
}

/** ISO week of a local date: «2026-W52». @param {Date} d */
export function isoWeek(d) {
  const t = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  t.setDate(t.getDate() - ((t.getDay() + 6) % 7) + 3); // the Thursday of this week decides the year
  const year = t.getFullYear();
  const jan4 = new Date(year, 0, 4);
  const firstThu = new Date(year, 0, 4 - ((jan4.getDay() + 6) % 7) + 3);
  const week = 1 + Math.round((t.getTime() - firstThu.getTime()) / (7 * 864e5));
  return `${year}-W${String(week).padStart(2, '0')}`;
}

/** The Monday of an ISO week («2026-W52»); null when the text is not a week. @param {string} week @returns {Date | null} */
export function weekMonday(week) {
  const m = /^(\d{4})-W(\d{2})$/.exec(String(week || ''));
  if (!m) return null;
  const year = Number(m[1]), w = Number(m[2]);
  if (w < 1 || w > 53) return null;
  const jan4 = new Date(year, 0, 4);
  const monday = new Date(year, 0, 4 - ((jan4.getDay() + 6) % 7) + (w - 1) * 7);
  return isoWeek(monday) === `${m[1]}-W${m[2]}` ? monday : null;
}

/** The week to show: ?week= when valid, else the week of today. @param {string | null | undefined} param @param {Date} today */
export function weekFromParam(param, today) {
  return weekMonday(String(param || '')) ? String(param) : isoWeek(today);
}

/** The 7 days (YYYY-MM-DD) of a week, Monday first. @param {string} week */
export function weekDays(week) {
  const mon = weekMonday(week);
  return mon ? Array.from({ length: 7 }, (_, i) => isoDay(mon, i)) : [];
}

/** The week n weeks away. @param {string} week @param {number} n */
export function shiftWeek(week, n) {
  const mon = weekMonday(week);
  return mon ? isoWeek(new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + 7 * n)) : week;
}

const DOW = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
const MONTHS = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
/** «21 дек». @param {string} day */
export function dayText(day) {
  const d = parseDay(day);
  return d ? `${d.getDate()} ${MONTHS[d.getMonth()]}` : '';
}
/** «21–27 дек 2026» / «29 дек – 4 янв 2027». @param {string} week */
export function weekTitle(week) {
  const days = weekDays(week);
  if (!days.length) return '';
  const a = /** @type {Date} */ (parseDay(days[0])), b = /** @type {Date} */ (parseDay(days[6]));
  return a.getMonth() === b.getMonth() ? `${a.getDate()}–${b.getDate()} ${MONTHS[b.getMonth()]} ${b.getFullYear()}`
    : `${dayText(days[0])} – ${dayText(days[6])} ${b.getFullYear()}`;
}

// ------------------------------------------------------------------ statuses

export const CAL_STATUS = /** @type {Record<string, string>} */ ({
  planned: 'запланирована', in_progress: 'идёт', done: 'выполнена', overdue: 'просрочена', skipped: 'пропущена',
});

/** The calendar status of a workout: a planned one whose day has passed is «просрочена». @param {WeekRow} row @param {string} today */
export function calendarStatus(row, today) {
  if (row.status === 'completed') return 'done';
  if (row.status === 'skipped') return 'skipped';
  if (row.status === 'in_progress') return 'in_progress';
  return row.scheduled_on < today ? 'overdue' : 'planned';
}

/** The week's totals. @param {WeekRow[]} rows @param {string} today */
export function weekSummary(rows, today) {
  const s = { total: rows.length, done: 0, overdue: 0, ahead: 0 };
  for (const r of rows) {
    const st = calendarStatus(r, today);
    if (st === 'done') s.done += 1;
    else if (st === 'overdue' || st === 'skipped') s.overdue += 1;
    else s.ahead += 1;
  }
  return s;
}

/** Local «18:30» of scheduled_at; '' when none. @param {string | null} at */
export function timeText(at) {
  if (!at) return '';
  const d = new Date(at);
  return Number.isNaN(d.getTime()) ? '' : `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** The calendar hash. @param {string} week @param {string} [clientId] */
export function calendarHref(week, clientId = '') {
  return `#/calendar?week=${encodeURIComponent(week)}${clientId ? `&client=${encodeURIComponent(clientId)}` : ''}`;
}

// ------------------------------------------------------------------ HTML

/**
 * The calendar screen body.
 * @param {{ week: string, today: string, status: string, rows: WeekRow[], error?: string, clientId?: string,
 *   clients: Array<{ id: string, name: string }> }} st
 * @param {{ avatarHtml?: (name: string | null, url: string | null, size: number) => string }} [opts]
 */
export function trainerWeekHtml(st, { avatarHtml } = {}) {
  const { week, today, clientId = '' } = st;
  const days = weekDays(week);
  const thisWeek = isoWeek(/** @type {Date} */ (parseDay(today)));
  const nav = `<nav class="cal-nav" aria-label="Недели">
    <a class="btnlink ghost" href="${esc(calendarHref(shiftWeek(week, -1), clientId))}" data-cal-prev>← Неделя</a>
    <a class="btnlink${week === thisWeek ? ' pri' : ' ghost'}" href="${esc(calendarHref(thisWeek, clientId))}" data-cal-today${week === thisWeek ? ' aria-current="true"' : ''}>Сегодня</a>
    <a class="btnlink ghost" href="${esc(calendarHref(shiftWeek(week, 1), clientId))}" data-cal-next>Неделя →</a></nav>`;
  const opts = `<option value="">Все клиенты</option>${st.clients.map((c) => `<option value="${esc(c.id)}"${c.id === clientId ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}`;
  const filter = `<label class="cal-filter">Клиент <select data-cal-client onchange="setCalendarClient(this.value)">${opts}</select></label>`;
  const head = `<p class="cal-week" data-cal-week="${esc(week)}"><b>${esc(weekTitle(week))}</b></p>${nav}${filter}`;
  if (st.status === 'idle' || st.status === 'loading') return `${head}<p class="mut">Загрузка календаря…</p>`;
  if (st.status === 'error') return `${head}<p class="mut" role="alert">Не удалось загрузить календарь: ${esc(st.error || '')}</p><button type="button" onclick="reloadCalendar()">Повторить</button>`;
  if (st.status === 'unavailable') return `${head}<p class="mut">Календарь пока недоступен.</p>`;
  const rows = st.rows.filter((r) => !clientId || r.client_id === clientId);
  const sum = weekSummary(rows, today);
  const summary = `<p class="cal-summary" data-cal-summary>За неделю: <b>${sum.total}</b> · выполнено <b>${sum.done}</b> · просрочено <b>${sum.overdue}</b> · впереди <b>${sum.ahead}</b></p>`;
  const cols = days.map((day, i) => {
    const items = rows.filter((r) => r.scheduled_on === day);
    const list = items.map((r) => {
      const stt = calendarStatus(r, today);
      const time = timeText(r.scheduled_at);
      return `<li><a class="cal-item is-${stt}" href="#/trainees/${encodeURIComponent(r.client_id)}/sessions/${encodeURIComponent(r.id)}" data-cal-item="${esc(r.id)}" data-cal-status="${stt}">
        ${time ? `<span class="cal-time">${esc(time)}</span>` : ''}
        <span class="cal-who">${avatarHtml ? avatarHtml(r.client_name, r.client_avatar_url, 24) : ''}<b>${esc(r.client_name || 'Клиент')}</b></span>
        <span class="cal-title">${esc(r.title)}</span>
        <span class="cal-chip">${esc(CAL_STATUS[stt])}</span></a></li>`;
    }).join('');
    const add = clientId ? `<a class="cal-add" href="#/trainees/${encodeURIComponent(clientId)}/assign/workout?date=${day}" data-cal-add="${day}" aria-label="Назначить тренировку на ${esc(dayText(day))}">＋</a>` : '';
    return `<section class="cal-day${day === today ? ' is-today' : ''}${day < today ? ' is-past' : ''}" data-cal-day="${day}">
      <h2 class="cal-day-head"><span>${DOW[i]}, ${esc(dayText(day))}${day === today ? ' · сегодня' : ''}</span>${add}</h2>
      ${list ? `<ul class="cal-list">${list}</ul>` : '<p class="mut cal-empty">—</p>'}</section>`;
  }).join('');
  const hint = clientId ? '' : '<p class="mut cal-hint">Чтобы назначить тренировку на день, выберите клиента — у каждого дня появится «＋».</p>';
  return `${head}${summary}<div class="cal-grid" data-cal-grid>${cols}</div>${hint}`;
}

/**
 * «Перенести» in the trainer's opened workout (only while it can be edited).
 * @param {{ id: string, scheduled_on: string | null }} detail @param {{ busy?: boolean, message?: string }} [p]
 */
export function rescheduleHtml(detail, { busy = false, message = '' } = {}) {
  return `<form class="cal-reschedule" data-reschedule="${esc(detail.id)}" onsubmit="rescheduleSessionNow(event)">
    <label>Перенести на <input type="date" name="day" required value="${esc(detail.scheduled_on || '')}"></label>
    <button type="submit"${busy ? ' disabled' : ''}>${busy ? 'Переношу…' : 'Перенести'}</button>
    ${message ? `<p class="session-message" role="alert">${esc(message)}</p>` : ''}</form>`;
}
