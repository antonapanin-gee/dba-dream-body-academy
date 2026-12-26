// @ts-check
// Раунд 4, этап 2, пункт 2 (owner-approved 2026-12-21), DBA-M20: the trainer's queue «Ждут разбора».
// Data: list_review_queue() / mark_reviewed() (migration 20261221160000). The queue holds the
// finished workouts the trainer assigned to active clients and has not marked «Разобрано» yet,
// oldest first. Check-ins and client videos join later with the same row shape ({kind, id, …}).
// Pure helpers are exported for tests and the page.
import { unwrap } from './client.js';
import { esc } from './catalogue-cards.js';
import { answerText, shortDay } from './checkins.js';

/**
 * @typedef {{ sets_done?: number, sets_planned?: number, effort?: number | null, energy?: number | null,
 *   fatigue?: number | null, next_load?: string | null, comment?: string | null,
 *   progress?: { name: string, was: number | string, now: number | string }[],
 *   questions?: { id: string, type: string, label: string, required?: boolean, unit?: string, measure?: string }[], answers?: Record<string, any> | null }} ReviewSummary
 * @typedef {{ kind: string, id: string, client_id: string, client_name: string | null, client_avatar_url: string | null,
 *   submitted_at: string, title: string | null, scheduled_on: string | null, summary: ReviewSummary, total_count: number }} ReviewItem
 */

/** The kinds the filter offers: workouts (v1.18.0) and check-ins (v1.21.0). */
export const REVIEW_KINDS = /** @type {const} */ ([['', 'Все'], ['workout', 'Тренировки'], ['checkin', 'Чек-ины']]);

/** @param {any} err */
const missingRpc = (err) => !!err && (err.code === 'PGRST202' || err.code === '42883');

/**
 * The queue of the calling trainer. null = the server does not have the function yet (before the
 * migration) — the page then hides the queue.
 * @param {any} sb @param {{ kind?: string, limit?: number, paging?: boolean | 'auto', clientId?: string }} [opts]
 * @returns {Promise<ReviewItem[] | null>}
 */
export async function listReviewQueue(sb, { kind = '', limit = 50, paging = false, clientId = '' } = {}) {
  if (paging === 'auto' && !clientId) {
    // The existing RPC already returns the full count. Avoid a second endpoint
    // for a complete first page, including during the Pages/SQL rollout.
    const first = await listReviewQueue(sb, {kind, limit});
    if (!first?.length || first[0].total_count <= first.length) return first;
    return (await readPages(sb, kind, clientId, limit)) ?? first;
  }
  if (paging) {
    // Keep the filters complete even for clients appearing only on later pages.
    const all = await readPages(sb, kind, clientId, limit);
    if (all !== null) return all;
  }
  const res = await sb.rpc('list_review_queue', { p_kind: kind || null, p_limit: limit });
  if (missingRpc(res?.error)) return null;
  const rows = unwrap(res);
  if (!Array.isArray(rows)) throw new Error('Не удалось получить список разборов.');
  return rows.map(normalizeReviewItem);
}

/**
 * Read a consistent sequence or retry once when another device changes the queue.
 * @param {any} sb @param {string} kind @param {string} clientId @param {number} limit
 * @returns {Promise<ReviewItem[] | null>}
 */
async function readPages(sb, kind, clientId, limit) {
  for (let attempt = 0; attempt < 2; attempt++) {
    /** @type {ReviewItem[]} */
    const items = [];
    const seen = new Set();
    let total = 0;
    while (true) {
      const last = items[items.length - 1];
      const res = await sb.rpc('list_review_queue_page', {
        p_kind: kind || null, p_client_id: clientId || null, p_limit: limit,
        p_after_time: last?.submitted_at ?? null, p_after_id: last?.id ?? null,
        p_after_kind: last?.kind ?? null,
      });
      if (missingRpc(res?.error)) return null;
      const rows = unwrap(res);
      if (!Array.isArray(rows)) break;
      if (!rows.length && !items.length) return [];
      const page = rows.map(normalizeReviewItem);
      if (!items.length) total = page[0].total_count;
      if (!page.length || page[0].total_count !== total || !Number.isSafeInteger(total)) break;
      for (const item of page) {
        seen.add(item.kind + ':' + item.id);
        items.push(item);
      }
      if (seen.size !== items.length || items.length > total) break;
      if (items.length === total) return items;
    }
  }
  throw new Error('Очередь изменилась. Обновите список.');
}

/**
 * The number of items waiting (for the menu badge); 0 when the queue is not available.
 * @param {any} sb @returns {Promise<number>}
 */
export async function reviewQueueCount(sb) {
  const rows = await listReviewQueue(sb, { limit: 1 });
  return rows && rows.length ? rows[0].total_count : 0;
}

/**
 * Mark an item «Разобрано». Returns the time of the (first) mark.
 * @param {any} sb @param {string} id @param {string} [kind]
 * @returns {Promise<string>}
 */
export async function markReviewed(sb, id, kind = 'workout') {
  if (!id) throw new Error('Не указана тренировка');
  return String(unwrap(await sb.rpc('mark_reviewed', { p_kind: kind, p_id: id })));
}

/** @param {any} r @returns {ReviewItem} */
export function normalizeReviewItem(r) {
  const s = r?.summary && typeof r.summary === 'object' ? r.summary : {};
  const n = (/** @type {any} */ v) => (v === null || v === undefined || v === '' ? null : Number(v));
  return {
    kind: String(r?.kind || 'workout'),
    id: String(r?.id || ''),
    client_id: String(r?.client_id || ''),
    client_name: r?.client_name ?? null,
    client_avatar_url: r?.client_avatar_url ?? null,
    submitted_at: String(r?.submitted_at || ''),
    title: r?.title ?? null,
    scheduled_on: r?.scheduled_on ?? null,
    summary: {
      sets_done: Number(s.sets_done) || 0,
      sets_planned: Number(s.sets_planned) || 0,
      effort: n(s.effort),
      energy: n(s.energy),
      fatigue: n(s.fatigue),
      next_load: s.next_load ?? null,
      comment: s.comment ?? null,
      progress: Array.isArray(s.progress) ? s.progress.filter((/** @type {any} */ p) => p && p.name) : [],
      questions: Array.isArray(s.questions) ? s.questions.filter((/** @type {any} */ q) => q && q.id) : [],
      answers: s.answers && typeof s.answers === 'object' ? s.answers : null,
    },
    total_count: Number(r?.total_count) || 0,
  };
}

const HOUR = 3600000;
/**
 * How long an item waits: «ждёт 40 мин» / «ждёт 5 ч» / «ждёт 2 дн.».
 * @param {string} submittedAt @param {Date} [now]
 */
export function waitingText(submittedAt, now = new Date()) {
  const t = Date.parse(submittedAt);
  if (Number.isNaN(t)) return '';
  const ms = Math.max(0, now.getTime() - t);
  if (ms < HOUR) return `ждёт ${Math.max(1, Math.round(ms / 60000))} мин`;
  if (ms < 24 * HOUR) return `ждёт ${Math.floor(ms / HOUR)} ч`;
  return `ждёт ${Math.floor(ms / (24 * HOUR))} дн.`;
}

/** @param {number | string} v */
const kg = (v) => `${String(Number(v)).replace('.', ',')}`;
const NEXT_LOAD = /** @type {Record<string, string>} */ ({ easier: 'легче', same: 'так же', harder: 'тяжелее' });

/**
 * The short summary line(s) of a workout in the queue.
 * @param {ReviewSummary} s @returns {string[]}
 */
export function reviewSummaryLines(s) {
  const lines = [];
  const facts = [`Подходов ${s.sets_done ?? 0} из ${s.sets_planned ?? 0}`];
  if (s.effort !== null && s.effort !== undefined) facts.push(`RPE ${s.effort}`);
  if (s.energy !== null && s.energy !== undefined) facts.push(`энергия ${s.energy}/5`);
  if (s.fatigue !== null && s.fatigue !== undefined) facts.push(`усталость ${s.fatigue}/5`);
  if (s.next_load && NEXT_LOAD[s.next_load]) facts.push(`в следующий раз ${NEXT_LOAD[s.next_load]}`);
  lines.push(facts.join(' · '));
  if (s.progress?.length) lines.push(s.progress.map((p) => `${p.name}: было ${kg(p.was)} → стало ${kg(p.now)} кг`).join('; '));
  if (s.comment) lines.push(`«${s.comment}»`);
  return lines;
}

/**
 * The answer lines of a check-in in the queue: «Вопрос: ответ» (up to 6).
 * @param {ReviewSummary} s @returns {string[]}
 */
export function checkinSummaryLines(s, limit = 6) {
  const a = s.answers || {};
  return (s.questions || []).filter((q) => a[q.id] !== undefined && a[q.id] !== null && a[q.id] !== '').slice(0, limit)
    .map((q) => `${q.label}: ${answerText(/** @type {any} */ (q), a[q.id])}`);
}

/**
 * One card of the queue.
 * @param {ReviewItem} item @param {{ busy?: boolean, workspace?: boolean, replies?: boolean, now?: Date, avatarHtml?: (name: string | null, url: string | null, size: number) => string }} [opts]
 */
export function reviewItemHtml(item, { workspace = false, replies = false, busy = false, now = new Date(), avatarHtml } = {}) {
  const checkin = item.kind === 'checkin';
  const open = checkin ? `#/trainees/${encodeURIComponent(item.client_id)}`
    : `#/trainees/${encodeURIComponent(item.client_id)}/sessions/${encodeURIComponent(item.id)}`;
  const lines = checkin ? checkinSummaryLines(item.summary, workspace ? Infinity : 6) : reviewSummaryLines(item.summary);
  const when = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(item.submitted_at));
  const what = checkin ? `Чек-ин «${esc(item.title || 'Чек-ин')}» за ${esc(shortDay(item.scheduled_on || ''))} отправлен ${esc(when)}`
    : `Тренировка «${esc(item.title || 'Тренировка')}» выполнена ${esc(when)}`;
  return `<li class="review-item" data-review-item="${esc(item.id)}" data-review-kind="${esc(item.kind)}">
  <div class="review-item-head">${avatarHtml ? avatarHtml(item.client_name, item.client_avatar_url, 40) : ''}<div class="review-item-who"><b>${esc(item.client_name || 'Клиент')}</b>
   <span class="mut">${what} · <span data-review-wait>${esc(waitingText(item.submitted_at, now))}</span></span></div></div>
  <div class="review-item-body">${lines.map((l, i) => `<p class="${i === 0 ? 'review-facts' : 'mut'}">${esc(l)}</p>`).join('')}</div>
  <div class="review-item-actions"><a class="btnlink" href="${esc(open)}">${workspace&&checkin?'Карточка клиента':'Открыть'}</a>
   ${replies ? `<button type="button" data-reply="${esc(item.id)}" data-kind="${esc(item.kind)}" onclick="replyFromQueue(this)">Ответить</button>` : ''}
   <button type="button" class="pri" data-review-done onclick="markReviewItem('${esc(item.id)}','${esc(item.kind)}')"${busy ? ' disabled' : ''}>${busy ? 'Отмечаю…' : 'Разобрано'}</button></div>
</li>`;
}

/**
 * The whole screen body (filter, list or empty state).
 * @param {{ status: string, items: ReviewItem[], error?: string, kind?: string, clientId?: string, busyId?: string }} st
 * @param {{ design?: boolean, workspace?: boolean, replies?: boolean, now?: Date, avatarHtml?: (name: string | null, url: string | null, size: number) => string }} [opts]
 */
export function reviewQueueHtml(st, opts = {}) {
  if (st.status === 'loading' || st.status === 'idle') return '<p class="mut">Загрузка очереди…</p>';
  if (st.status === 'error') return `<p class="mut">Не удалось загрузить очередь: ${esc(st.error || '')}</p><button type="button" onclick="reloadReviewQueue()">Повторить</button>`;
  if (st.status === 'unavailable') return '<p class="mut">Очередь разбора пока недоступна.</p>';
  const clients = [...new Map(st.items.map((i) => [i.client_id, i.client_name || 'Клиент'])).entries()]
    .sort((a, b) => a[1].localeCompare(b[1], 'ru'));
  const kinds = REVIEW_KINDS.map(([k, label]) => `<option value="${k}"${(st.kind || '') === k ? ' selected' : ''}>${label}</option>`).join('');
  const who = `<option value="">Все клиенты</option>${clients.map(([id, name]) => `<option value="${esc(id)}"${st.clientId === id ? ' selected' : ''}>${esc(name)}</option>`).join('')}`;
  const segments = opts.design ? `<div class="review-segments" role="group" aria-label="Тип события">${REVIEW_KINDS.map(([key,label]) =>
    `<button type="button" data-review-segment="${key}" aria-pressed="${(st.kind || '') === key}" onclick="setReviewFilter('kind',this.dataset.reviewSegment)">${label}</button>`
  ).join('')}</div>` : '';
  const filter = `<div class="review-filter">${segments}<label>${opts.design ? 'Тип события' : 'Что'} <select data-review-filter-kind onchange="setReviewFilter('kind',this.value)">${kinds}</select></label>
   <label>Клиент <select data-review-filter-client onchange="setReviewFilter('client',this.value)">${who}</select></label></div>`;
  const shown = st.items.filter((i) => (!st.kind || i.kind === st.kind) && (!st.clientId || i.client_id === st.clientId));
  if (!st.items.length) return `${filter}<p class="review-empty" data-review-empty>Всё разобрано — новых тренировок и чек-инов от клиентов нет.</p>`;
  const total = Math.max(st.items.length, st.items[0].total_count || 0);
  const partial = total > st.items.length;
  const note = partial ? ' · поиск только среди первых ' + st.items.length + ' событий. После отметки список обновится.' : '';
  const list = shown.length
    ? `<ol class="review-list" data-review-list>${shown.map((i) => reviewItemHtml(i, { ...opts, busy: st.busyId === i.id })).join('')}</ol>`
    : partial ? '<p class="mut">Среди загруженных событий совпадений нет. В очереди есть другие события.</p>'
    : '<p class="mut">По этому фильтру ничего нет.</p>';
  if (opts.design) {
    return `${filter}<div class="review-overview" data-review-total role="status"><strong>По времени ожидания</strong>
      <span>Показано ${shown.length} из ${total}</span></div>
      ${partial ? `<p class="mut">Поиск среди первых ${st.items.length} событий. После отметки список обновится.</p>` : ''}${list}`;
  }
  return `${filter}<p class="mut" data-review-total>Ждут разбора: <b>${total}</b>${note}${st.items.length > 1 ? ' · сначала те, кто ждёт дольше' : ''}</p>${list}`;
}

/**
 * The «Разобрано» block of an opened finished workout (trainer).
 * @param {{ status: string, source?: string, reviewed_at?: string | null }} detail @param {{ busy?: boolean, canMark?: boolean }} [opts]
 */
export function sessionReviewHtml(detail, { busy = false, canMark = true } = {}) {
  if (detail.status !== 'completed' || detail.source === 'client') return '';
  if (detail.reviewed_at) {
    const d = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }).format(new Date(detail.reviewed_at));
    return `<p class="session-reviewed" data-session-reviewed>✓ Разобрано ${esc(d)}</p>`;
  }
  if (!canMark) return '';
  return `<div class="session-review" data-session-review><p class="mut">Тренировка ждёт разбора.</p>
  <button type="button" class="pri" data-session-review-done onclick="markSessionReviewed()"${busy ? ' disabled' : ''}>${busy ? 'Отмечаю…' : 'Разобрано'}</button></div>`;
}
