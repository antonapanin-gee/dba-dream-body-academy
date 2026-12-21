// @ts-check
// Раунд 4, этап 1 (пункт 5, owner-approved 2026-12-21), DBA-M04/M08: «Мои подопечные» sorted by
// the last activity, the date of it under every client and the mark «Неактивен N дн.» after
// INACTIVE_DAYS days without activity. Data: list_my_clients_activity() (migration
// 20261221150000) — one call for all clients. Pure helpers are exported for tests and the page.
import { unwrap } from './client.js';
import { esc } from './catalogue-cards.js';

/** Days without activity after which a client is marked inactive (owner: «например 7 дней»). */
export const INACTIVE_DAYS = 7;
const DAY = 86400000;

/**
 * The last activity of every active client of the trainer: { [clientId]: ISO string | null }.
 * Returns null when the server does not have the function yet (before the migration) — the
 * page then keeps the old order and shows no activity lines.
 * @param {any} sb
 * @returns {Promise<Record<string, string | null> | null>}
 */
export async function listMyClientsActivity(sb) {
  const res = await sb.rpc('list_my_clients_activity');
  if (res?.error && (res.error.code === 'PGRST202' || res.error.code === '42883')) return null;
  const rows = unwrap(res);
  /** @type {Record<string, string | null>} */
  const map = {};
  for (const r of Array.isArray(rows) ? rows : []) if (r?.client_id) map[String(r.client_id)] = r.last_activity_at ?? null;
  return map;
}

/** Local calendar day number (for «сегодня / вчера»). @param {Date} d */
const dayNo = (d) => Math.floor((d.getTime() - d.getTimezoneOffset() * 60000) / DAY);

/**
 * @typedef {{ lastAt: string | null, days: number | null, inactive: boolean, label: string, tag: string }} ActivityState
 */

/**
 * The activity line and mark of one client.
 *   - activity known: «Активность: сегодня / вчера / 3 дн. назад / 12 дек.»; inactive when more
 *     than INACTIVE_DAYS full days passed — tag «Неактивен N дн.»;
 *   - no activity at all: «Тренировок ещё не было»; inactive (tag «Нет активности») only when the
 *     client accepted the invitation more than INACTIVE_DAYS days ago — a new client is not marked.
 * @param {string | null | undefined} lastAt @param {string | null | undefined} startedAt @param {Date} [now]
 * @returns {ActivityState}
 */
export function activityState(lastAt, startedAt, now = new Date()) {
  const at = lastAt ? new Date(lastAt) : null;
  if (at && !Number.isNaN(at.getTime())) {
    const ms = now.getTime() - at.getTime();
    const days = Math.max(0, Math.floor(ms / DAY));
    const cal = dayNo(now) - dayNo(at);
    const when = cal <= 0 ? 'сегодня' : cal === 1 ? 'вчера' : cal < INACTIVE_DAYS
      ? `${cal} дн. назад`
      : new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', ...(at.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) }).format(at);
    const inactive = ms > INACTIVE_DAYS * DAY;
    return { lastAt: at.toISOString(), days, inactive, label: `Активность: ${when}`, tag: inactive ? `Неактивен ${days} дн.` : '' };
  }
  const since = startedAt ? new Date(startedAt) : null;
  const inactive = !!since && !Number.isNaN(since.getTime()) && now.getTime() - since.getTime() > INACTIVE_DAYS * DAY;
  return { lastAt: null, days: null, inactive, label: 'Тренировок ещё не было', tag: inactive ? 'Нет активности' : '' };
}

/**
 * The trainer's clients, most recently active first; clients without activity at the end, newest
 * link first. Stable for equal dates. The input is not changed.
 * @template {{ started_at?: string | null, client?: { id?: string } | null, client_id?: string, id?: string }} T
 * @param {T[]} links @param {Record<string, string | null>} activity
 * @returns {T[]}
 */
export function sortByActivity(links, activity) {
  const idOf = (/** @type {T} */ l) => String(l.client?.id || l.client_id || l.id || '');
  const t = (/** @type {string | null | undefined} */ v) => { const n = v ? Date.parse(v) : NaN; return Number.isNaN(n) ? null : n; };
  return links.map((l, i) => ({ l, i, a: t(activity[idOf(l)]), s: t(l.started_at) }))
    .sort((x, y) => {
      if (x.a !== null || y.a !== null) {
        if (x.a === null) return 1;
        if (y.a === null) return -1;
        if (x.a !== y.a) return y.a - x.a;
      }
      if ((x.s ?? 0) !== (y.s ?? 0)) return (y.s ?? 0) - (x.s ?? 0);
      return x.i - y.i;
    })
    .map((x) => x.l);
}

/** «Активность: вчера» and the red tag, for one row of «Мои подопечные». @param {ActivityState} st */
export function activityLineHtml(st) {
  return `<span class="trainee-activity mut" data-activity${st.inactive ? ' data-inactive="true"' : ''}>${esc(st.label)}</span>`
    + (st.tag ? `<span class="tag tag-inactive" data-inactive-tag>${esc(st.tag)}</span>` : '');
}

/** «Неактивны больше 7 дней: 2» above the list, '' when nobody. @param {ActivityState[]} states */
export function inactiveSummaryHtml(states) {
  const n = states.filter((s) => s.inactive).length;
  return n ? `<p class="trainee-inactive-summary" data-inactive-summary>Неактивны больше ${INACTIVE_DAYS} дней: <b>${n}</b></p>` : '';
}
