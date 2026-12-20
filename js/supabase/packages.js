// @ts-check
// Раунд 3, этап 2 — DBA-M16 «Оплаты и пакеты» (migration 20261220100000, flag `payments`).
//   * The trainer creates a package for an active client (title, sessions, end date, paid),
//     marks the payment, corrects the used sessions, closes it; completed trainer workouts use
//     sessions automatically (database trigger).
//   * «Пакет заканчивается»: ≤ ENDING_SESSIONS sessions left or ≤ ENDING_DAYS days to the end
//     date; «Пакет закончился»: nothing left or the end date has passed.
// Service functions take the supabase client first; the rest are pure (browser.js PURE).
import { unwrap } from './client.js';

export const ENDING_SESSIONS = 2;
export const ENDING_DAYS = 7;
const COLUMNS = 'id, trainer_id, client_id, title, sessions_total, sessions_used, starts_on, ends_on, paid_at, note, status, closed_at, created_at';

/** @param {unknown} s */
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => /** @type {Record<string, string>} */ ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/**
 * @typedef {{ id: string, trainer_id: string, client_id: string, title: string, sessions_total: number,
 *   sessions_used: number, starts_on: string, ends_on: string | null, paid_at: string | null,
 *   note: string | null, status: 'active' | 'closed', closed_at: string | null, created_at: string }} ClientPackage
 */

// ------------------------------------------------------------------ service

/** The trainer's ACTIVE packages, keyed by client id (for the trainee list). @param {any} sb @returns {Promise<Record<string, ClientPackage>>} */
export async function listActivePackages(sb) {
  // RLS: a trainer reads only the packages he made (he is never the client of one).
  const rows = unwrap(await sb.from('client_packages').select(COLUMNS).eq('status', 'active')) || [];
  return Object.fromEntries(rows.map((/** @type {ClientPackage} */ p) => [p.client_id, p]));
}

/**
 * Packages of one client, newest first: the trainer's view of a client (trainerId = me) or the
 * client's own (clientId = me). RLS limits both to the caller's rows.
 * @param {any} sb @param {string} clientId @returns {Promise<ClientPackage[]>}
 */
export async function listClientPackages(sb, clientId) {
  return unwrap(await sb.from('client_packages').select(COLUMNS).eq('client_id', clientId).order('created_at', { ascending: false })) || [];
}

/**
 * @param {any} sb
 * @param {{ clientId: string, title: string, sessionsTotal: number, startsOn?: string, endsOn?: string, paid?: boolean, note?: string }} p
 * @returns {Promise<ClientPackage>}
 */
export async function createPackage(sb, { clientId, title, sessionsTotal, startsOn, endsOn, paid = false, note }) {
  return unwrap(await sb.rpc('create_client_package', {
    p_client_id: clientId, p_title: title, p_sessions_total: sessionsTotal,
    p_starts_on: startsOn || null, p_ends_on: endsOn || null, p_paid: Boolean(paid), p_note: note || null,
  }));
}

/** @param {any} sb @param {string} id @param {{ title: string, sessionsTotal: number, endsOn?: string, note?: string }} p */
export async function updatePackage(sb, id, { title, sessionsTotal, endsOn, note }) {
  return unwrap(await sb.rpc('update_client_package', {
    p_id: id, p_title: title, p_sessions_total: sessionsTotal, p_ends_on: endsOn || null, p_note: note || null,
  }));
}

/** @param {any} sb @param {string} id @param {boolean} paid */
export async function setPackagePaid(sb, id, paid) {
  return unwrap(await sb.rpc('set_package_paid', { p_id: id, p_paid: Boolean(paid) }));
}

/** @param {any} sb @param {string} id @param {number} delta */
export async function adjustPackageSessions(sb, id, delta) {
  return unwrap(await sb.rpc('adjust_package_sessions', { p_id: id, p_delta: Math.trunc(delta) }));
}

/** @param {any} sb @param {string} id */
export async function closePackage(sb, id) {
  return unwrap(await sb.rpc('close_client_package', { p_id: id }));
}

// ------------------------------------------------------------------ pure

/** YYYY-MM-DD of a local date. @param {Date} d */
function isoDay(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Whole days from today to a YYYY-MM-DD date (negative = past). @param {string} day @param {Date} today */
function daysUntil(day, today) {
  const [y, m, d] = day.split('-').map(Number);
  const target = Date.UTC(y, m - 1, d);
  const base = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.round((target - base) / 86400000);
}

/**
 * The package as the screens show it.
 * @param {Pick<ClientPackage, 'sessions_total' | 'sessions_used' | 'ends_on' | 'paid_at' | 'status'> | null | undefined} pkg
 * @param {Date} [today]
 * @returns {{ level: 'none' | 'ok' | 'ending' | 'over', remaining: number, daysLeft: number | null, paid: boolean, label: string, reasons: string[] }}
 */
export function packageState(pkg, today = new Date()) {
  if (!pkg || pkg.status !== 'active') return { level: 'none', remaining: 0, daysLeft: null, paid: false, label: 'Нет пакета', reasons: [] };
  const remaining = Math.max(0, Number(pkg.sessions_total) - Number(pkg.sessions_used));
  const daysLeft = pkg.ends_on ? daysUntil(pkg.ends_on, today) : null;
  const paid = Boolean(pkg.paid_at);
  /** @type {string[]} */ const reasons = [];
  let level = /** @type {'ok' | 'ending' | 'over'} */ ('ok');
  if (remaining === 0 || (daysLeft !== null && daysLeft < 0)) {
    level = 'over';
    reasons.push(remaining === 0 ? 'занятия закончились' : 'срок пакета истёк');
  } else {
    if (remaining <= ENDING_SESSIONS) reasons.push(`осталось ${remaining} ${sessionWord(remaining)}`);
    if (daysLeft !== null && daysLeft <= ENDING_DAYS) reasons.push(daysLeft === 0 ? 'последний день' : `до конца ${daysLeft} ${dayWord(daysLeft)}`);
    if (reasons.length) level = 'ending';
  }
  const label = level === 'over' ? 'Пакет закончился' : level === 'ending' ? 'Пакет заканчивается' : `Осталось ${remaining} ${sessionWord(remaining)}`;
  return { level, remaining, daysLeft, paid, label, reasons };
}

/** 1 занятие, 2 занятия, 5 занятий. @param {number} n */
export function sessionWord(n) {
  const a = Math.abs(Math.trunc(n)) % 100, d = a % 10;
  if (a > 10 && a < 20) return 'занятий';
  if (d === 1) return 'занятие';
  if (d > 1 && d < 5) return 'занятия';
  return 'занятий';
}

/** 1 день, 2 дня, 5 дней. @param {number} n */
function dayWord(n) {
  const a = Math.abs(Math.trunc(n)) % 100, d = a % 10;
  if (a > 10 && a < 20) return 'дней';
  if (d === 1) return 'день';
  if (d > 1 && d < 5) return 'дня';
  return 'дней';
}

/** «31 декабря 2026». @param {string | null} day */
function dateText(day) {
  if (!day) return '';
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
}

/**
 * The small badge for the trainee list (nothing when there is no package).
 * @param {ClientPackage | null | undefined} pkg @param {Date} [today]
 */
export function packageBadgeHtml(pkg, today = new Date()) {
  const st = packageState(pkg, today);
  if (st.level === 'none') return '';
  const unpaid = st.paid ? '' : '<span class="pkg-badge pkg-badge-unpaid" data-pkg-unpaid>не оплачен</span>';
  return `<span class="pkg-badge pkg-badge-${st.level}" data-pkg-level="${st.level}">${esc(st.label)}</span>${unpaid}`;
}

/**
 * Form values -> a problem text or null.
 * @param {{ title?: string, sessionsTotal?: unknown, startsOn?: string, endsOn?: string, used?: number }} f
 */
export function packageFormProblem(f) {
  const title = String(f.title ?? '').trim();
  if (!title) return 'Введите название пакета';
  if (title.length > 120) return 'Название — не длиннее 120 символов';
  const total = Number(f.sessionsTotal);
  if (!Number.isInteger(total) || total < 1 || total > 500) return 'Количество занятий — целое число от 1 до 500';
  if (f.used !== undefined && total < f.used) return `Уже использовано ${f.used} ${sessionWord(f.used)} — меньше указать нельзя`;
  if (f.endsOn && f.startsOn && f.endsOn < f.startsOn) return 'Дата окончания раньше даты начала';
  return null;
}

/** Russian text for a package RPC error. @param {any} err */
export function packageErrorMessage(err) {
  const m = String(err?.message || err || '');
  if (/active_package_exists/.test(m)) return 'У клиента уже есть активный пакет — сначала завершите его';
  if (/only the verified trainer|42501/.test(m)) return 'Пакет можно создать только для активного клиента';
  if (/below the sessions already used/.test(m)) return 'Нельзя указать меньше занятий, чем уже использовано';
  if (/between 0 and the total/.test(m)) return 'Использованных занятий не может быть меньше 0 или больше, чем в пакете';
  if (/closed/.test(m)) return 'Пакет уже завершён';
  return m || 'Не удалось сохранить пакет';
}

/**
 * The «Пакет» block of a client card.
 *   viewer 'trainer': details + actions (data-pkg-action="paid|unpaid|plus|minus|edit|close|new"),
 *   the create / edit form (form[data-pkg-form]) when ui.form is 'new' or 'edit';
 *   viewer 'client': read only.
 * @param {{ packages: ClientPackage[], viewer: 'trainer' | 'client', active?: boolean,
 *   ui?: { form?: '' | 'new' | 'edit', busy?: boolean, message?: string,
 *     values?: { title?: string, sessions_total?: number, starts_on?: string, ends_on?: string, note?: string, paid?: boolean } | null },
 *   today?: Date }} p
 */
export function packageBlockHtml({ packages, viewer, active = true, ui = {}, today = new Date() }) {
  const current = (packages || []).find((p) => p.status === 'active') || null;
  const st = packageState(current, today);
  const trainer = viewer === 'trainer';
  const busy = ui.busy ? ' disabled' : '';
  const msg = ui.message ? `<p class="pkg-message" role="alert">${esc(ui.message)}</p>` : '';
  const head = `<h2>${trainer ? 'Пакет' : 'Мой пакет'}</h2>`;
  if (trainer && (ui.form === 'new' || (ui.form === 'edit' && current))) {
    const edit = ui.form === 'edit' && current;
    // ui.values: what the trainer typed (kept when the form is shown again with a problem)
    const v = ui.values || (edit ? current : null);
    return `<section class="card pkg-card" data-pkg-block>${head}${msg}
 <form data-pkg-form="${edit ? 'edit' : 'new'}">
  <label for="pkg-title">Название</label><input id="pkg-title" name="title" maxlength="120" required value="${esc(v?.title ?? 'Пакет 8 тренировок')}">
  <label for="pkg-total">Занятий в пакете</label><input id="pkg-total" name="total" type="number" inputmode="numeric" min="1" max="500" required value="${esc(v?.sessions_total ?? 8)}">
  ${edit ? '' : `<label for="pkg-start">Начало</label><input id="pkg-start" name="startsOn" type="date" value="${esc(v?.starts_on || isoDay(today))}">`}
  <label for="pkg-end">Действует до <span class="mut">(необязательно)</span></label><input id="pkg-end" name="endsOn" type="date" value="${esc(v?.ends_on ?? '')}">
  ${edit ? '' : `<label class="pkg-check"><input id="pkg-paid" name="paid" type="checkbox"${v && 'paid' in v && v.paid ? ' checked' : ''}> Оплачен</label>`}
  <label for="pkg-note">Заметка <span class="mut">(видна клиенту)</span></label><input id="pkg-note" name="note" maxlength="500" value="${esc(v?.note ?? '')}">
  <div class="row"><button class="pri" type="submit"${busy}>${edit ? 'Сохранить' : 'Создать пакет'}</button><button type="button" data-pkg-action="cancel"${busy}>Отмена</button></div>
 </form></section>`;
  }
  if (!current) {
    const last = (packages || [])[0];
    const history = last ? `<p class="mut">Последний пакет «${esc(last.title)}» завершён${last.closed_at ? ' ' + esc(dateText(last.closed_at.slice(0, 10))) : ''}.</p>` : '';
    const action = trainer && active ? `<button class="pri" type="button" data-pkg-action="new"${busy}>＋ Новый пакет</button>` : '';
    return `<section class="card pkg-card" data-pkg-block>${head}${msg}<p data-pkg-none>${trainer ? 'У клиента нет активного пакета.' : 'Активного пакета нет — его оформляет тренер.'}</p>${history}${action}</section>`;
  }
  const warn = st.level === 'ending' || st.level === 'over'
    ? `<p class="pkg-warn pkg-warn-${st.level}" data-pkg-warning="${st.level}"><b>${esc(st.label)}</b>${st.reasons.length ? ': ' + esc(st.reasons.join(', ')) : ''}</p>` : '';
  const paid = st.paid
    ? `<span class="pkg-badge pkg-badge-paid" data-pkg-paid>Оплачен ${esc(dateText(String(current.paid_at).slice(0, 10)))}</span>`
    : '<span class="pkg-badge pkg-badge-unpaid" data-pkg-unpaid>Не оплачен</span>';
  const actions = trainer ? `<div class="row pkg-actions">
  ${st.paid ? `<button type="button" data-pkg-action="unpaid"${busy}>Снять отметку оплаты</button>` : `<button class="pri" type="button" data-pkg-action="paid"${busy}>Отметить оплату</button>`}
  <button type="button" data-pkg-action="minus" aria-label="Вернуть занятие"${busy || (current.sessions_used <= 0 ? ' disabled' : '')}>− занятие</button>
  <button type="button" data-pkg-action="plus" aria-label="Списать занятие"${busy || (st.remaining <= 0 ? ' disabled' : '')}>+ занятие</button>
  <button type="button" data-pkg-action="edit"${busy}>Изменить</button>
  <button type="button" data-pkg-action="close"${busy}>Завершить пакет</button>
 </div><p class="mut">Выполненные тренировки, которые вы назначили, списываются сами. «+ занятие» — для занятий вне приложения.</p>` : '';
  return `<section class="card pkg-card" data-pkg-block data-pkg-id="${esc(current.id)}">${head}${msg}${warn}
 <p class="pkg-title"><b>${esc(current.title)}</b> ${paid}</p>
 <p class="pkg-remaining" data-pkg-remaining="${st.remaining}">Осталось <b>${st.remaining}</b> из ${esc(current.sessions_total)} ${sessionWord(Number(current.sessions_total))}</p>
 <p class="mut">${current.ends_on ? `Действует до ${esc(dateText(current.ends_on))}` : 'Без даты окончания'} · с ${esc(dateText(current.starts_on))}</p>
 ${current.note ? `<p class="mut">${esc(current.note)}</p>` : ''}${actions}</section>`;
}
