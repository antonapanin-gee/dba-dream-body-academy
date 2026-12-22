// @ts-check
// Раунд 5, DBA-M16, v1.26.0 (флаг packageAssign) / v1.27.0 (packageAssignMany): назначение пакета из «Мои пакеты».
// assign_package / unassign_package / list_package_template_clients, the proposed plan (the template's workouts in
// a cycle up to the number of sessions, every N days from the start: owner's В4, В6), the template list and the
// prefilled form of the client card, the plaque «Пакет: … · осталось N занятий» (owner's В7).
import { unwrap } from './client.js';

const esc = (/** @type {any} */ s) => String(s ?? '').replace(/[&<>"']/g, (c) => /** @type {Record<string, string>} */ ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
/** @param {number} n @param {[string, string, string]} f */
const plural = (n, f) => { const a = Math.abs(n) % 100, b = a % 10; return a > 10 && a < 20 ? f[2] : b === 1 ? f[0] : b > 1 && b < 5 ? f[1] : f[2]; };
const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** «2026-12-30» + 3 days (calendar days, no time zone shift). @param {string} iso @param {number} days */
export function addDays(iso, days) {
  const [y, m, d] = iso.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return t.toISOString().slice(0, 10);
}

/**
 * The proposed plan: the template's workouts in order, again and again up to sessionsTotal, every N days from the start.
 * @param {{ workoutIds: string[], sessionsTotal: number, startsOn: string, everyDays?: number }} p
 * @returns {Array<{ workoutId: string, on: string }>}
 */
export function proposeSchedule({ workoutIds, sessionsTotal, startsOn, everyDays = 2 }) {
  const ids = (workoutIds || []).filter(Boolean);
  const n = Math.max(0, Math.min(500, Math.floor(Number(sessionsTotal) || 0)));
  const step = Math.max(1, Math.min(30, Math.floor(Number(everyDays) || 1)));
  if (!ids.length || !ISO.test(startsOn || '')) return [];
  return Array.from({ length: n }, (_, i) => ({ workoutId: ids[i % ids.length], on: addDays(startsOn, i * step) }));
}

/** The package end for a term in days: start + days − 1 (14 days from the 1st = the 14th). @param {string} startsOn @param {number | null} days */
export function endsOnFor(startsOn, days) {
  return days && ISO.test(startsOn || '') ? addDays(startsOn, days - 1) : '';
}

/**
 * What is wrong with the plan (empty = fine).
 * @param {Array<{ on: string }>} rows @param {{ startsOn: string, endsOn?: string }} p
 */
export function scheduleProblem(rows, { startsOn, endsOn = '' }) {
  for (const [i, r] of rows.entries()) {
    if (!ISO.test(r.on || '')) return `Тренировка ${i + 1}: укажите дату`;
    if (r.on < startsOn) return `Тренировка ${i + 1}: дата раньше начала пакета`;
    if (endsOn && r.on > endsOn) return `Тренировка ${i + 1}: дата позже окончания пакета — увеличьте срок или уберите интервал`;
  }
  return '';
}

/** The schedule for assign_package. @param {Array<{ workoutId: string, on: string }>} rows */
export const schedulePayload = (rows) => rows.map((r) => ({ workout_template_id: r.workoutId, scheduled_on: r.on }));

/** @param {any} err */
export function assignErrorMessage(err) {
  const c = err?.cause || err;
  const code = c?.code, m = String(c?.message || err?.message || err || '');
  if (code === 'P0001' || /active_package_exists/.test(m)) return 'У клиента уже есть активный пакет — завершите текущий пакет';
  if (code === '42501') return /verified/.test(m) ? 'Назначать пакеты может только проверенный тренер' : 'Пакет можно назначить только своему активному клиенту';
  if (/not active/.test(m)) return 'Пакет не активен — включите его в «Мои пакеты»';
  if (/outside the package dates/.test(m)) return 'Дата тренировки вне срока пакета';
  if (/more workouts than sessions/.test(m)) return 'Тренировок больше, чем занятий в пакете';
  if (/already closed/.test(m)) return 'Пакет уже завершён';
  if (code === '22023') return m || 'Проверьте поля';
  return m || 'Не удалось назначить пакет';
}
/** @param {any} err @returns {never} */
function rethrow(err) { const e = new Error(assignErrorMessage(err)); /** @type {any} */ (e).cause = err?.cause || err; throw e; }

/**
 * @param {any} sb
 * @param {{ templateId: string | null, clientIds: string[], title: string, sessionsTotal: number, startsOn: string, endsOn?: string,
 *   paid?: boolean, note?: string, schedule?: Array<{ workoutId: string, on: string }> }} p
 * @returns {Promise<{ packages: Array<{ client_id: string, package_id: string }>, sessions: number }>}
 */
export async function assignPackage(sb, { templateId, clientIds, title, sessionsTotal, startsOn, endsOn = '', paid = false, note = '', schedule = [] }) {
  try {
    return unwrap(await sb.rpc('assign_package', {
      p_template_id: templateId, p_client_ids: clientIds, p_title: title, p_sessions_total: sessionsTotal, p_starts_on: startsOn || null,
      p_ends_on: endsOn || null, p_paid: !!paid, p_note: note || null, p_schedule: schedulePayload(schedule),
    }));
  } catch (err) { return rethrow(err); }
}

/** @param {any} sb @param {string} packageId @returns {Promise<{ cancelled: number, kept: number }>} */
export async function unassignPackage(sb, packageId) {
  try { return unwrap(await sb.rpc('unassign_package', { p_client_package_id: packageId })); } catch (err) { return rethrow(err); }
}

/** The active copies of a template. @param {any} sb @param {string} templateId */
export async function listTemplateClients(sb, templateId) {
  try { return unwrap(await sb.rpc('list_package_template_clients', { p_template_id: templateId })) || []; } catch (err) { return rethrow(err); }
}

/** «Пакет: Старт · осталось 5 занятий» (owner's В7), or '' without an active package. @param {any[]} packages */
export function packagePlaqueHtml(packages) {
  const p = (packages || []).find((x) => x.status === 'active');
  if (!p) return '';
  const left = Math.max(0, Number(p.sessions_total) - Number(p.sessions_used || 0));
  return `<p class="pkg-plaque" data-pkg-plaque><span>Пакет: <b>${esc(p.title)}</b> · осталось ${left} ${plural(left, ['занятие', 'занятия', 'занятий'])}</span></p>`;
}

/**
 * «＋ Новый пакет» in the client card: the trainer's active templates, then «＋ Создать новый пакет» (the old form).
 * @param {{ templates: any[], terms: (t: any) => string, busy?: boolean }} p
 */
export function templatePickerHtml({ templates, terms, busy = false }) {
  const on = (templates || []).filter((t) => t.active && (t.workoutIds || []).length);
  const dis = busy ? ' disabled' : '';
  const list = on.length
    ? `<ul class="pkg-pick" data-pkg-pick>${on.map((t) => `<li><button type="button" class="pkg-pick-item" data-pkg-template="${esc(t.id)}"${dis}><b>${esc(t.name)}</b><span class="mut">${esc(terms(t))}</span></button></li>`).join('')}</ul>`
    : '<p class="mut" data-pkg-pick-empty>В «Мои пакеты» нет активных пакетов — создайте пакет здесь или в разделе «Мои пакеты».</p>';
  return `<section class="card pkg-card" data-pkg-block><h2>Новый пакет</h2><p class="mut">Выберите готовый пакет — тренировки встанут в план клиента.</p>${list}
 <div class="row"><button type="button" data-pkg-action="blank"${dis}>＋ Создать новый пакет</button><button type="button" data-pkg-action="cancel"${dis}>Отмена</button></div></section>`;
}

/**
 * The prefilled form: package fields, «каждые N дней», the plan rows with editable dates.
 * @param {{ draft: { templateId: string, title: string, total: string | number, startsOn: string, endsOn: string, paid: boolean, note: string,
 *   every: string | number, rows: Array<{ workoutId: string, on: string }> }, titles: Record<string, string>, busy?: boolean, message?: string,
 *   heading?: string, submitLabel?: string, attrs?: string }} p
 */
export function assignFormHtml({ draft, titles, busy = false, message = '', heading = 'Назначить пакет', submitLabel = 'Назначить пакет', attrs = '' }) {
  const d = draft, dis = busy ? ' disabled' : '';
  const rows = d.rows.map((r, i) => `<li class="pkg-plan-row"><span class="exNum">${i + 1}</span><span class="pkg-plan-title">${esc(titles[r.workoutId] || 'Тренировка')}</span>
   <label class="pkg-plan-date"><span class="sr-only">Дата тренировки ${i + 1}</span><input type="date" name="on-${i}" value="${esc(r.on)}" data-plan-row="${i}"${dis}></label></li>`).join('');
  return `<section class="card pkg-card" data-pkg-block data-pkg-assign="${esc(d.templateId)}"${attrs}><h2>${esc(heading)}</h2>${message ? `<p class="pkg-message" role="alert">${esc(message)}</p>` : ''}
 <form data-pkg-assign-form>
  <label for="pa-title">Название</label><input id="pa-title" name="title" maxlength="120" required value="${esc(d.title)}">
  <div class="row"><label>Занятий в пакете<input id="pa-total" name="total" type="number" inputmode="numeric" min="1" max="500" required value="${esc(d.total)}"></label>
  <label>Начало<input id="pa-start" name="startsOn" type="date" required value="${esc(d.startsOn)}"></label>
  <label>Действует до <span class="mut">(необязательно)</span><input id="pa-end" name="endsOn" type="date" value="${esc(d.endsOn)}"></label></div>
  <label class="pkg-check"><input id="pa-paid" name="paid" type="checkbox"${d.paid ? ' checked' : ''}> Оплачен</label>
  <label for="pa-note">Заметка <span class="mut">(видна клиенту)</span></label><input id="pa-note" name="note" maxlength="500" value="${esc(d.note)}">
  <h3>Тренировки в плане клиента</h3>
  <div class="row pkg-plan-every"><label>Каждые<input id="pa-every" name="every" type="number" inputmode="numeric" min="1" max="30" value="${esc(d.every)}"></label><span class="mut">дн. от начала — даты можно поменять в каждой строке</span></div>
  ${d.rows.length ? `<ol class="pkg-plan" data-pkg-plan>${rows}</ol>` : '<p class="mut">В пакете нет тренировок — назначится только счётчик занятий.</p>'}
  <div class="row"><button class="pri" type="submit"${dis}>${esc(submitLabel)}</button><button type="button" data-pkg-action="cancel"${dis}>Отмена</button></div>
 </form></section>`;
}

/**
 * The form values → the draft; a changed start / interval / number of sessions proposes the dates again, a changed
 * row keeps its date.
 * @param {any} prev the draft before @param {{ title: string, total: string, startsOn: string, endsOn: string, paid: boolean, note: string,
 *   every: string, rowDates: string[] }} f @param {string[]} workoutIds
 */
export function nextAssignDraft(prev, f, workoutIds) {
  const replan = String(f.total) !== String(prev.total) || f.startsOn !== prev.startsOn || String(f.every) !== String(prev.every);
  const base = { ...prev, title: f.title, total: f.total, startsOn: f.startsOn, endsOn: f.endsOn, paid: f.paid, note: f.note, every: f.every };
  if (replan) return { ...base, rows: proposeSchedule({ workoutIds, sessionsTotal: Number(f.total), startsOn: f.startsOn, everyDays: Number(f.every) || 2 }) };
  return { ...base, rows: prev.rows.map((/** @type {any} */ r, /** @type {number} */ i) => ({ ...r, on: f.rowDates[i] ?? r.on })) };
}

/** The first draft from a template. @param {any} t the «Мои пакеты» template @param {string} today */
export function assignDraftFromTemplate(t, today) {
  const total = Number(t.sessionsTotal) || (t.workoutIds || []).length;
  return {
    templateId: t.id, title: t.name, total: String(total), startsOn: today, endsOn: endsOnFor(today, t.validDays ?? null), paid: false, note: t.note || '', every: '2',
    rows: proposeSchedule({ workoutIds: t.workoutIds, sessionsTotal: total, startsOn: today, everyDays: 2 }),
  };
}

/** «Пакет «Старт» назначен: 3 тренировки в плане». @param {string} title @param {number} sessions @param {number} [clients] */
export function assignedText(title, sessions, clients = 1) {
  const per = clients > 0 ? Math.round(sessions / clients) : sessions;
  const plan = per ? `${per} ${plural(per, ['тренировка', 'тренировки', 'тренировок'])} в плане` : 'без тренировок в плане';
  return clients > 1 ? `Пакет «${title}» назначен ${clients} ${plural(clients, ['клиенту', 'клиентам', 'клиентам'])}: ${plan}` : `Пакет «${title}» назначен: ${plan}`;
}

/** The client's toast for a package_assigned notification. @param {any} pkg the client_packages row (or null) */
export function packageAssignedNotificationText(pkg) {
  return pkg?.title ? `Тренер назначил пакет «${pkg.title}»: ${pkg.sessions_total} ${plural(Number(pkg.sessions_total), ['занятие', 'занятия', 'занятий'])}` : 'Тренер назначил вам пакет';
}
