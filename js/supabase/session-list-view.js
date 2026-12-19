// DBA-M06, раунд 2, правка 5 (owner-approved 2026-12-19): the workout rows of
// «Мои тренировки» (both tabs of the client) and of the trainer's client card.
// The date stands on the LEFT next to the title, larger and bold, with
// «сегодня / завтра / вчера» and the status right under it; a planned workout
// whose date has passed is marked «просрочена». Upcoming: nearest first;
// finished: newest first. Pure: no Supabase, no DOM.

/** @param {unknown} v */
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] || c);

const STATUS = { planned: 'запланирована', in_progress: 'идёт сейчас', completed: 'выполнена', skipped: 'пропущена', cancelled: 'отменена' };
const MONTHS = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * @typedef {{ id: string, title?: string, scheduled_on?: string | null, completed_at?: string | null,
 *             status?: string, perceived_effort?: number | null, source?: string }} SessionItem
 */

/** Local calendar day «YYYY-MM-DD» of a Date. @param {Date} d */
export function localIsoDay(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Whole days from `today` to `day` (both «YYYY-MM-DD»): 1 = завтра, -1 = вчера. @param {string} day @param {string} today */
function dayDiff(day, today) {
  const a = ISO_DAY.exec(day), b = ISO_DAY.exec(today);
  if (!a || !b) return NaN;
  return Math.round((Date.UTC(+a[1], +a[2] - 1, +a[3]) - Date.UTC(+b[1], +b[2] - 1, +b[3])) / 86400000);
}

/**
 * The day a row shows: a finished workout — the day it was finished (the
 * client's local day), else its planned day; null when there is none.
 * @param {SessionItem} s
 */
export function sessionDay(s) {
  if ((s.status === 'completed' || s.status === 'skipped') && s.completed_at) {
    const d = new Date(s.completed_at);
    if (!Number.isNaN(d.getTime())) return localIsoDay(d);
  }
  return s.scheduled_on && ISO_DAY.test(s.scheduled_on) ? s.scheduled_on : null;
}

/** «сегодня» / «завтра» / «вчера», else ''. @param {string | null} day @param {Date} [now] */
export function relativeDay(day, now = new Date()) {
  if (!day) return '';
  return { 0: 'сегодня', 1: 'завтра', [-1]: 'вчера' }[dayDiff(day, localIsoDay(now))] || '';
}

/** «20 дек», with the year when it is not this year's; «без даты». @param {string | null} day @param {Date} [now] */
export function dateText(day, now = new Date()) {
  const m = day ? ISO_DAY.exec(day) : null;
  if (!m) return 'без даты';
  const text = `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]}`;
  return Number(m[1]) === now.getFullYear() ? text : `${text} ${m[1]}`;
}

/** A planned workout whose day is before today (local). @param {SessionItem} s @param {Date} [now] */
export function isOverdue(s, now = new Date()) {
  return s.status === 'planned' && !!s.scheduled_on && ISO_DAY.test(s.scheduled_on) && dayDiff(s.scheduled_on, localIsoDay(now)) < 0;
}

/** Upcoming: nearest day first (overdue ones are the nearest), no date last. @param {SessionItem[]} list */
export function sortUpcoming(list) {
  return [...list].sort((a, b) => {
    const x = a.scheduled_on || '', y = b.scheduled_on || '';
    if (!x || !y) return x ? -1 : y ? 1 : 0;
    return x < y ? -1 : x > y ? 1 : 0;
  });
}

/** Finished: newest first (by the finish time, else the planned day). @param {SessionItem[]} list */
export function sortRecent(list) {
  const key = (s) => {
    const t = s.completed_at ? Date.parse(s.completed_at) : NaN;
    if (!Number.isNaN(t)) return t;
    return s.scheduled_on && ISO_DAY.test(s.scheduled_on) ? Date.parse(`${s.scheduled_on}T12:00:00`) : -Infinity;
  };
  return [...list].sort((a, b) => key(b) - key(a));
}

/**
 * The status chip under the date: «просрочена» for an overdue planned workout.
 * @param {SessionItem} s @param {Date} [now]
 */
export function statusOf(s, now = new Date()) {
  if (isOverdue(s, now)) return { code: 'overdue', label: 'просрочена' };
  const code = s.status || 'planned';
  return { code, label: STATUS[code] || code };
}

/**
 * One workout row-link: the date column (date, relative day, status) on the left,
 * then the title (+ `extra` tags, already HTML) and optional `meta` text.
 * @param {SessionItem} s
 * @param {{ href: string, extra?: string, meta?: string, now?: Date }} o
 */
export function sessionRowHtml(s, { href, extra = '', meta = '', now = new Date() }) {
  const day = sessionDay(s), rel = relativeDay(day, now), st = statusOf(s, now);
  const when = `<span class="session-when" data-session-when="${esc(day || '')}">`
    + `<span class="session-date">${esc(dateText(day, now))}</span>`
    + (rel ? `<span class="session-rel">${esc(rel)}</span>` : '')
    + `<span class="session-status" data-status="${esc(st.code)}">${esc(st.label)}</span></span>`;
  const aria = `Открыть тренировку ${s.title || ''}, ${rel ? `${rel}, ` : ''}${dateText(day, now)}, ${st.label}`;
  return `<a class="session-row${st.code === 'overdue' ? ' is-overdue' : ''}" href="${esc(href)}" data-session-row="${esc(s.id)}" aria-label="${esc(aria)}">`
    + `${when}<span class="session-row-main"><span class="session-row-title">${esc(s.title)}${extra}</span>`
    + (meta ? `<span class="session-row-meta mut">${esc(meta)}</span>` : '')
    + '</span><span class="session-row-chevron" aria-hidden="true">›</span></a>';
}

/**
 * «Предстоящие» + «Выполненные» blocks, sorted.
 * @param {{ upcoming: SessionItem[], recent: SessionItem[] }} list
 * @param {{ href: (s: SessionItem) => string, extra?: (s: SessionItem) => string, effort?: boolean, now?: Date }} o
 */
export function sessionListsHtml(list, { href, extra = () => '', effort = false, now = new Date() }) {
  const up = sortUpcoming(list.upcoming || []), done = sortRecent(list.recent || []);
  const row = (s) => sessionRowHtml(s, { href: href(s), extra: extra(s), now,
    meta: effort && s.perceived_effort ? `RPE ${s.perceived_effort}` : '' });
  return (up.length ? `<h3>Предстоящие</h3>${up.map(row).join('')}` : '')
    + (done.length ? `<h3>Выполненные</h3>${done.map(row).join('')}` : '');
}
