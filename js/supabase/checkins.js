// @ts-check
// Раунд 4, этап 2, пункт 4 (owner-approved 2026-12-21), DBA-M21 v1.20.0: check-ins on a schedule.
// Data: checkin_templates / checkin_schedules / checkin_responses and the RPCs save_checkin_template,
// delete_checkin_template, create_checkin_schedule, stop_checkin_schedule, list_checkins, submit_checkin
// (migration 20261221180000). The trainer builds the questions (constructor), gives a client a schedule
// (daily or on weekdays); the client answers only today's check-in; weight goes to «Вес тела», photos to
// «Мои фотографии». Missed days come from list_checkins (status done / due / missed / upcoming).
// Pure helpers are exported for tests and the page.
import { unwrap } from './client.js';
import { esc } from './catalogue-cards.js';

/**
 * @typedef {{ id: string, type: string, label: string, required: boolean, unit?: string, measure?: string, angle?: string }} CheckinQuestion
 * @typedef {{ id: string, client_id: string, trainer_id: string, template_id: string | null, title: string,
 *   questions_snapshot: CheckinQuestion[], frequency: 'daily' | 'weekly', weekdays: number[] | null, remind_at: string | null,
 *   starts_on: string, ends_on: string | null, is_active: boolean, created_at: string }} CheckinSchedule
 * @typedef {{ schedule_id: string, trainer_id: string, title: string, frequency: string, due_on: string,
 *   status: 'done' | 'due' | 'missed' | 'upcoming', response_id: string | null, submitted_at: string | null,
 *   answers: Record<string, any> | null, questions: CheckinQuestion[], reviewed_at: string | null }} CheckinRow
 */

/** Question types offered by the constructor. */
export const QUESTION_TYPES = /** @type {const} */ ([
  ['scale5', 'Шкала 1–5'], ['scale10', 'Шкала 1–10'], ['number', 'Число'], ['text', 'Текст'], ['measure', 'Замер'], ['photo', 'Фото'],
]);
/** Body measures: label, unit, allowed range (as on the server). */
export const MEASURES = /** @type {Record<string, { label: string, unit: string, min: number, max: number }>} */ ({
  weight: { label: 'Вес', unit: 'кг', min: 20, max: 400 },
  waist: { label: 'Талия', unit: 'см', min: 30, max: 250 },
  hips: { label: 'Бёдра', unit: 'см', min: 30, max: 250 },
  chest: { label: 'Грудь', unit: 'см', min: 30, max: 250 },
  arm: { label: 'Рука', unit: 'см', min: 10, max: 100 },
  thigh: { label: 'Бедро', unit: 'см', min: 20, max: 150 },
});
export const ANGLES = /** @type {Record<string, string>} */ ({ front: 'спереди', side: 'сбоку', back: 'сзади' });
export const WEEKDAYS = /** @type {const} */ (['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс']);
export const STATUS_LABELS = /** @type {Record<string, string>} */ ({ done: 'отправлен', due: 'ждёт ответа', missed: 'пропущен', upcoming: 'впереди' });

/** @param {any} err */
const missing = (err) => !!err && ['PGRST202', 'PGRST205', '42883', '42P01'].includes(err.code);

// ------------------------------------------------------------------ service

/** The trainer's own templates. null = the server has no check-ins yet. @param {any} sb */
export async function listCheckinTemplates(sb) {
  const res = await sb.from('checkin_templates').select('id, title, questions, created_at').order('created_at', { ascending: false }).limit(50);
  if (missing(res?.error)) return null;
  return unwrap(res) || [];
}
/** @param {any} sb @param {{ title: string, questions: CheckinQuestion[] }} p */
export async function saveCheckinTemplate(sb, { title, questions }) {
  return unwrap(await sb.rpc('save_checkin_template', { p_title: title, p_questions: questions }));
}
/** @param {any} sb @param {string} id */
export async function deleteCheckinTemplate(sb, id) {
  return unwrap(await sb.rpc('delete_checkin_template', { p_id: id }));
}
/** A client's schedules (the trainer sees their own; the client all). null = no check-ins on the server. @param {any} sb @param {string} clientId */
export async function listCheckinSchedules(sb, clientId) {
  const res = await sb.from('checkin_schedules')
    .select('id, client_id, trainer_id, template_id, title, questions_snapshot, frequency, weekdays, remind_at, starts_on, ends_on, is_active, created_at')
    .eq('client_id', clientId).order('created_at', { ascending: false }).limit(50);
  if (missing(res?.error)) return null;
  return unwrap(res) || [];
}
/**
 * @param {any} sb
 * @param {{ clientId: string, title: string, questions: CheckinQuestion[], frequency: string, weekdays?: number[] | null,
 *   remindAt?: string | null, startsOn: string, templateId?: string | null }} p
 */
export async function createCheckinSchedule(sb, { clientId, title, questions, frequency, weekdays = null, remindAt = null, startsOn, templateId = null }) {
  return unwrap(await sb.rpc('create_checkin_schedule', {
    p_client_id: clientId, p_title: title, p_questions: questions, p_frequency: frequency,
    p_weekdays: frequency === 'weekly' ? weekdays : null, p_remind_at: remindAt || null, p_starts_on: startsOn, p_template_id: templateId || null,
  }));
}
/** @param {any} sb @param {string} id */
export async function stopCheckinSchedule(sb, id) {
  return unwrap(await sb.rpc('stop_checkin_schedule', { p_id: id }));
}
/**
 * Dates with statuses. null = no check-ins on the server.
 * @param {any} sb @param {{ clientId: string, from: string, to: string }} p @returns {Promise<CheckinRow[] | null>}
 */
export async function listCheckins(sb, { clientId, from, to }) {
  const res = await sb.rpc('list_checkins', { p_client_id: clientId, p_from: from, p_to: to });
  if (missing(res?.error)) return null;
  return unwrap(res) || [];
}
/** @param {any} sb @param {{ scheduleId: string, dueOn: string, answers: Record<string, any> }} p */
export async function submitCheckin(sb, { scheduleId, dueOn, answers }) {
  return unwrap(await sb.rpc('submit_checkin', { p_schedule_id: scheduleId, p_due_on: dueOn, p_answers: answers }));
}
/**
 * v1.21.0: missed / answered check-ins of the trainer's own schedules per active client over N days.
 * Returns { [clientId]: { missed, done, last_missed } }; null = the server does not have it yet.
 * @param {any} sb @param {number} [days]
 */
export async function listCheckinMisses(sb, days = 14) {
  const res = await sb.rpc('list_checkin_misses', { p_days: days });
  if (missing(res?.error)) return null;
  const rows = unwrap(res) || [];
  return Object.fromEntries((Array.isArray(rows) ? rows : []).map((r) => [r.client_id,
    { missed: Number(r.missed) || 0, done: Number(r.done) || 0, last_missed: r.last_missed || null }]));
}
/** The schedule of a check-in reminder (title, for the toast). @param {any} sb @param {{ checkin_schedule_id?: string }} n */
export async function getReminderSchedule(sb, n) {
  if (!n?.checkin_schedule_id) return null;
  const res = await sb.from('checkin_schedules').select('id, title').eq('id', n.checkin_schedule_id).maybeSingle();
  return res?.error ? null : res?.data || null;
}

// ------------------------------------------------------------------ pure

/** YYYY-MM-DD of a local day shifted by n days. @param {Date} d @param {number} [n] */
export function dayIso(d, n = 0) {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
}

/** A new constructor question. @param {string} type @param {number} n @returns {CheckinQuestion} */
export function newQuestion(type = 'scale5', n = 1) {
  const q = /** @type {CheckinQuestion} */ ({ id: `q${n}`, type, label: '', required: true });
  if (type === 'measure') { q.measure = 'weight'; q.label = MEASURES.weight.label; }
  if (type === 'photo') { q.angle = 'front'; q.label = 'Фото спереди'; q.required = false; }
  if (type === 'text') q.required = false;
  return q;
}

/**
 * The questions as the server takes them: ids q1…qN in order, labels trimmed, only the keys of the type.
 * @param {CheckinQuestion[]} list @returns {CheckinQuestion[]}
 */
export function normalizeQuestions(list) {
  return (list || []).map((q, i) => {
    const out = /** @type {CheckinQuestion} */ ({ id: `q${i + 1}`, type: q.type, label: String(q.label || '').trim(), required: !!q.required });
    if (q.type === 'number' && String(q.unit || '').trim()) out.unit = String(q.unit).trim().slice(0, 16);
    if (q.type === 'measure') out.measure = q.measure || 'weight';
    if (q.type === 'photo') out.angle = q.angle || 'front';
    return out;
  });
}

/** What is wrong with the constructor, in Russian ('' = fine). @param {CheckinQuestion[]} list */
export function questionsProblem(list) {
  if (!list?.length) return 'Добавьте хотя бы один вопрос.';
  if (list.length > 20) return 'Не больше 20 вопросов.';
  const meas = new Set();
  for (const q of list) {
    if (!String(q.label || '').trim()) return 'У каждого вопроса должен быть текст.';
    if (String(q.label).trim().length > 120) return 'Текст вопроса — до 120 символов.';
    if (q.type === 'measure') { if (meas.has(q.measure)) return 'Один и тот же замер встречается дважды.'; meas.add(q.measure); }
  }
  return '';
}

/** «каждый день» / «по пн, чт». @param {{ frequency: string, weekdays?: number[] | null }} s */
export function frequencyText(s) {
  if (s.frequency === 'daily') return 'каждый день';
  const days = [...(s.weekdays || [])].sort((a, b) => a - b).map((d) => WEEKDAYS[d - 1]).filter(Boolean);
  return days.length === 1 ? `раз в неделю: ${days[0]}` : `по ${days.join(', ')}`;
}

/** The range hint of a question. @param {CheckinQuestion} q */
function rangeOf(q) {
  if (q.type === 'scale5') return { min: 1, max: 5 };
  if (q.type === 'scale10') return { min: 1, max: 10 };
  if (q.type === 'measure') return MEASURES[q.measure || 'weight'];
  return null;
}

/**
 * The answers object from the form values (strings), or a problem in Russian. Photos are passed as
 * already uploaded photo ids.
 * @param {CheckinQuestion[]} questions @param {Record<string, string>} values
 * @returns {{ answers: Record<string, any>, problem: string }}
 */
export function answersFromForm(questions, values) {
  /** @type {Record<string, any>} */
  const answers = {};
  for (const q of questions) {
    const raw = String(values?.[q.id] ?? '').trim();
    if (!raw) {
      if (q.required) return { answers: {}, problem: `Ответьте на вопрос «${q.label}».` };
      continue;
    }
    if (['scale5', 'scale10', 'number', 'measure'].includes(q.type)) {
      const n = Number(raw.replace(',', '.'));
      const r = rangeOf(q);
      if (!Number.isFinite(n)) return { answers: {}, problem: `«${q.label}» — укажите число.` };
      if (r && (n < r.min || n > r.max)) return { answers: {}, problem: `«${q.label}» — от ${r.min} до ${r.max}.` };
      if (q.type.startsWith('scale') && !Number.isInteger(n)) return { answers: {}, problem: `«${q.label}» — целое число.` };
      answers[q.id] = q.type === 'measure' ? Math.round(n * 10) / 10 : n;
    } else if (q.type === 'text') {
      if (raw.length > 1000) return { answers: {}, problem: `«${q.label}» — не больше 1000 символов.` };
      answers[q.id] = raw;
    } else answers[q.id] = raw;
  }
  return { answers, problem: '' };
}

/** How an answer reads. @param {CheckinQuestion} q @param {any} v */
export function answerText(q, v) {
  if (v === null || v === undefined || v === '') return '—';
  const num = (/** @type {number} */ n) => String(n).replace('.', ',');
  if (q.type === 'scale5') return `${v} из 5`;
  if (q.type === 'scale10') return `${v} из 10`;
  if (q.type === 'measure') return `${num(v)} ${MEASURES[q.measure || 'weight']?.unit || ''}`.trim();
  if (q.type === 'number') return `${num(v)}${q.unit ? ' ' + q.unit : ''}`;
  if (q.type === 'photo') return 'фото приложено';
  return String(v);
}

/** A readable message for errors of the check-in calls. @param {any} err */
export function checkinErrorMessage(err) {
  const code = err?.cause?.code || err?.code || '';
  const msg = String(err?.message || err || '');
  if (code === '23505') return 'Этот чек-ин уже отправлен.';
  if (code === '42501') return 'Нет доступа: чек-ины доступны клиенту и его активному тренеру.';
  if (/not due today/.test(msg)) return 'Этот чек-ин сегодня не ожидается.';
  if (/at most 5 active/.test(msg)) return 'У клиента уже 5 активных чек-инов — остановите один.';
  if (/start is today/.test(msg)) return 'Начало — сегодня или в ближайшие 90 дней.';
  if (/weekdays/.test(msg)) return 'Выберите дни недели.';
  if (code === '22023') return 'Проверьте ответы и попробуйте ещё раз.';
  return msg || 'Не удалось выполнить действие.';
}

/** «21 дек» for a YYYY-MM-DD. @param {string} iso */
export function shortDay(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
  if (!m) return '';
  const months = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
  return `${Number(m[3])} ${months[Number(m[2]) - 1]}`;
}

/** The answers of one row as «Вопрос: ответ» lines. @param {CheckinRow} row */
export function answerLinesHtml(row) {
  const a = row.answers || {};
  return `<dl class="checkin-answers">${(row.questions || []).map((q) => `<dt>${esc(q.label)}</dt><dd>${esc(answerText(q, a[q.id]))}</dd>`).join('')}</dl>`;
}

/**
 * The constructor form (the trainer). ui: { title, frequency, weekdays, remindAt, startsOn, questions, templateId,
 * saveTemplate, busy, message, templates }.
 * @param {{ title?: string, frequency?: string, weekdays?: number[], remindAt?: string, startsOn?: string, questions?: CheckinQuestion[],
 *   templateId?: string, saveTemplate?: boolean, busy?: boolean, message?: string, templates?: { id: string, title: string }[] }} ui
 */
export function checkinBuilderHtml(ui) {
  const qs = ui.questions || [];
  const opt = (/** @type {string} */ v, /** @type {string} */ label, /** @type {string | undefined} */ cur) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(label)}</option>`;
  const tpl = (ui.templates || []).length
    ? `<label>Из шаблона <select data-checkin-template><option value="">— свой набор —</option>${(ui.templates || []).map((t) => opt(t.id, t.title, ui.templateId)).join('')}</select></label>`
    : '';
  const days = WEEKDAYS.map((d, i) => `<label class="checkin-day"><input type="checkbox" data-checkin-weekday="${i + 1}"${(ui.weekdays || []).includes(i + 1) ? ' checked' : ''}> ${d}</label>`).join('');
  const rows = qs.map((q, i) => {
    const extra = q.type === 'number' ? `<input type="text" maxlength="16" placeholder="единица (шагов, л)" value="${esc(q.unit || '')}" data-checkin-q-unit="${i}" aria-label="Единица">`
      : q.type === 'measure' ? `<select data-checkin-q-measure="${i}" aria-label="Замер">${Object.entries(MEASURES).map(([k, m]) => opt(k, `${m.label}, ${m.unit}`, q.measure)).join('')}</select>`
        : q.type === 'photo' ? `<select data-checkin-q-angle="${i}" aria-label="Ракурс">${Object.entries(ANGLES).map(([k, a]) => opt(k, a, q.angle)).join('')}</select>` : '';
    return `<li class="checkin-q" data-checkin-q="${i}"><select data-checkin-q-type="${i}" aria-label="Тип вопроса">${QUESTION_TYPES.map(([k, l]) => opt(k, l, q.type)).join('')}</select>
   <input type="text" maxlength="120" placeholder="Вопрос" value="${esc(q.label)}" data-checkin-q-label="${i}" aria-label="Текст вопроса">${extra}
   <label class="checkin-req"><input type="checkbox" data-checkin-q-required="${i}"${q.required ? ' checked' : ''}> обязательный</label>
   <button type="button" class="checkin-q-del" data-checkin-q-del="${i}" aria-label="Убрать вопрос">✕</button></li>`;
  }).join('');
  return `<form class="checkin-builder" data-checkin-builder onsubmit="return false">
  <label>Название <input type="text" maxlength="80" value="${esc(ui.title || '')}" data-checkin-title placeholder="Например, «Утренний чек-ин»"></label>
  ${tpl}
  <fieldset class="checkin-when"><legend>Когда</legend>
   <label><input type="radio" name="checkin-frequency" value="daily" data-checkin-frequency${ui.frequency !== 'weekly' ? ' checked' : ''}> каждый день</label>
   <label><input type="radio" name="checkin-frequency" value="weekly" data-checkin-frequency${ui.frequency === 'weekly' ? ' checked' : ''}> по дням недели</label>
   ${ui.frequency === 'weekly' ? `<div class="checkin-days">${days}</div>` : ''}
   <label>Начать с <input type="date" value="${esc(ui.startsOn || '')}" data-checkin-starts></label>
   <label>Напоминание <input type="time" value="${esc(ui.remindAt || '')}" data-checkin-remind></label></fieldset>
  <h3>Вопросы</h3><ol class="checkin-qs">${rows}</ol>
  <p><button type="button" data-checkin-q-add>＋ Вопрос</button></p>
  <label class="checkin-req"><input type="checkbox" data-checkin-save-template${ui.saveTemplate ? ' checked' : ''}> сохранить как мой шаблон</label>
  ${ui.message ? `<p class="session-message" role="alert">${esc(ui.message)}</p>` : ''}
  <p><button type="button" class="pri" data-checkin-create${ui.busy ? ' disabled' : ''}>${ui.busy ? 'Назначаем…' : 'Назначить чек-ин'}</button>
   <button type="button" data-checkin-cancel>Отмена</button></p></form>`;
}

/**
 * The «Чек-ины» card in the trainer's client card.
 * @param {{ schedules: CheckinSchedule[], rows: CheckinRow[], active: boolean, builder?: any, busyId?: string, message?: string, today?: string }} p
 */
export function trainerCheckinsHtml({ schedules, rows, active, builder = null, busyId = '', message = '', today = '' }) {
  const live = schedules.filter((s) => s.is_active);
  const list = live.length
    ? `<ul class="checkin-schedules" data-checkin-schedules>${live.map((s) => `<li data-checkin-schedule="${esc(s.id)}"><b>${esc(s.title)}</b>
   <span class="mut">${esc(frequencyText(s))} · вопросов: ${(s.questions_snapshot || []).length} · с ${esc(shortDay(s.starts_on))}</span>
   ${active ? `<button type="button" data-checkin-stop="${esc(s.id)}"${busyId === s.id ? ' disabled' : ''}>${busyId === s.id ? 'Останавливаем…' : 'Остановить'}</button>` : ''}</li>`).join('')}</ul>`
    : '<p class="mut" data-checkin-none>Чек-инов пока нет.</p>';
  const done = rows.filter((r) => r.status === 'done').sort((a, b) => String(b.due_on).localeCompare(String(a.due_on))).slice(0, 10);
  const answers = done.length
    ? `<h3>Ответы</h3><ul class="checkin-done" data-checkin-done>${done.map((r) => `<li data-checkin-response="${esc(r.response_id || '')}"><b>${esc(shortDay(r.due_on))} · ${esc(r.title)}</b>${answerLinesHtml(r)}</li>`).join('')}</ul>`
    : '';
  const add = active && !builder ? '<p><button type="button" class="pri" data-checkin-new>＋ Назначить чек-ин</button></p>' : '';
  const strip = today && (schedules.length || rows.length) ? checkinStripHtml(rows, today) : '';
  return `<section class="card checkin-card" data-checkin-block><h2>Чек-ины</h2>${strip}${message ? `<p class="session-message" role="alert">${esc(message)}</p>` : ''}${list}${add}${builder ? checkinBuilderHtml(builder) : ''}${answers}</section>`;
}

/**
 * «Чек-ин на сегодня» on the client's card: today's rows (due → «Заполнить», done → «✓ Отправлен»)
 * and the last days' statuses.
 * @param {CheckinRow[]} rows @param {string} today
 */
export function clientCheckinCardHtml(rows, today) {
  const todays = rows.filter((r) => r.due_on === today && (r.status === 'due' || r.status === 'done'));
  const past = rows.filter((r) => r.due_on < today).sort((a, b) => String(b.due_on).localeCompare(String(a.due_on))).slice(0, 7);
  if (!todays.length && !past.length) return '';
  const now = todays.map((r) => `<li data-checkin-today="${esc(r.schedule_id)}" data-status="${r.status}"><b>${esc(r.title)}</b>
   ${r.status === 'done' ? '<span class="tag tag-checkin-done">✓ Отправлен</span>' : `<a class="btnlink pri" href="#/checkin/${encodeURIComponent(r.schedule_id)}">Заполнить</a>`}</li>`).join('');
  const hist = past.length
    ? `<p class="mut checkin-history" data-checkin-history>${past.map((r) => `<span class="tag tag-checkin-${r.status}" data-checkin-day="${esc(r.due_on)}">${esc(shortDay(r.due_on))} · ${esc(STATUS_LABELS[r.status] || r.status)}</span>`).join(' ')}</p>`
    : '';
  return `<section class="card checkin-card" data-checkin-client><h2>Чек-ин на сегодня</h2>${now ? `<ul class="checkin-today">${now}</ul>` : '<p class="mut">Сегодня чек-ина нет.</p>'}${hist}</section>`;
}

/**
 * The client's form for one check-in. values: the current inputs; files: question id → chosen file name.
 * @param {CheckinRow} row @param {{ values?: Record<string, string>, files?: Record<string, string>, busy?: boolean, message?: string }} ui
 */
export function checkinFormHtml(row, ui = {}) {
  const v = ui.values || {};
  const field = (/** @type {CheckinQuestion} */ q) => {
    const req = q.required ? ' <span class="req" aria-hidden="true">*</span>' : '';
    const label = `<span class="checkin-label">${esc(q.label)}${req}</span>`;
    if (q.type === 'scale5' || q.type === 'scale10') {
      const max = q.type === 'scale5' ? 5 : 10;
      const opts = Array.from({ length: max }, (_, i) => `<label class="checkin-scale-opt"><input type="radio" name="${esc(q.id)}" value="${i + 1}" data-checkin-answer="${esc(q.id)}"${v[q.id] === String(i + 1) ? ' checked' : ''}><span>${i + 1}</span></label>`).join('');
      return `<fieldset class="checkin-field" data-checkin-field="${esc(q.id)}"><legend>${esc(q.label)}${req}</legend><div class="checkin-scale">${opts}</div></fieldset>`;
    }
    if (q.type === 'text') return `<label class="checkin-field" data-checkin-field="${esc(q.id)}">${label}<textarea maxlength="1000" rows="3" data-checkin-answer="${esc(q.id)}">${esc(v[q.id] || '')}</textarea></label>`;
    if (q.type === 'photo') {
      return `<label class="checkin-field" data-checkin-field="${esc(q.id)}">${label} <span class="mut">(${esc(ANGLES[q.angle || 'front'] || '')}; попадёт в «Мои фотографии»)</span>
   <input type="file" accept="image/jpeg,image/png,image/webp" data-checkin-photo="${esc(q.id)}">${ui.files?.[q.id] ? `<span class="mut" data-checkin-photo-name>${esc(ui.files[q.id])}</span>` : ''}</label>`;
    }
    const unit = q.type === 'measure' ? MEASURES[q.measure || 'weight']?.unit : q.unit || '';
    return `<label class="checkin-field" data-checkin-field="${esc(q.id)}">${label}<span class="checkin-num"><input type="text" inputmode="decimal" value="${esc(v[q.id] || '')}" data-checkin-answer="${esc(q.id)}">${unit ? `<span class="mut">${esc(unit)}</span>` : ''}</span></label>`;
  };
  return `<form class="card checkin-form" data-checkin-form="${esc(row.schedule_id)}" onsubmit="return false">
  <p class="mut">${esc(shortDay(row.due_on))} · ответить можно до конца дня</p>
  ${(row.questions || []).map(field).join('')}
  ${ui.message ? `<p class="session-message" role="alert">${esc(ui.message)}</p>` : ''}
  <p><button type="button" class="pri" data-checkin-submit${ui.busy ? ' disabled' : ''}>${ui.busy ? 'Отправляем…' : 'Отправить'}</button></p></form>`;
}

/** «Пропущено чек-инов: 3» (neutral wording). @param {number} n */
export function missedText(n) {
  return `Пропущено чек-инов: ${n}`;
}

/** The tag in «Мои подопечные»; '' when nothing is missed. @param {{ missed: number } | null | undefined} m */
export function missesTagHtml(m) {
  return m && m.missed > 0 ? `<span class="tag tag-checkin-missed" data-checkin-misses="${m.missed}">${esc(missedText(m.missed))}</span>` : '';
}

/**
 * The strip of the last N days in the trainer's card: ✓ answered, ✕ missed, • waiting today, — no check-in.
 * Several check-ins on a day: a miss wins over an answer (the day is not complete).
 * @param {CheckinRow[]} rows @param {string} today @param {number} [days]
 */
export function checkinStripHtml(rows, today, days = 14) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(today || ''));
  if (!m) return '';
  const end = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const cells = [];
  let missed = 0, done = 0;
  for (let i = days - 1; i >= 0; i -= 1) {
    const day = dayIso(end, -i);
    const of = rows.filter((r) => r.due_on === day);
    const st = of.some((r) => r.status === 'missed') ? 'missed' : of.some((r) => r.status === 'due') ? 'due' : of.some((r) => r.status === 'done') ? 'done' : 'none';
    if (st === 'missed') missed += 1;
    if (st === 'done') done += 1;
    const sign = { missed: '✕', due: '•', done: '✓', none: '—' }[st];
    const title = `${shortDay(day)}: ${{ missed: 'пропущен', due: 'ждёт ответа', done: 'отправлен', none: 'нет чек-ина' }[st]}`;
    cells.push(`<span class="checkin-cell is-${st}" data-strip-day="${day}" data-strip-status="${st}" title="${esc(title)}">${sign}</span>`);
  }
  return `<div class="checkin-strip" data-checkin-strip aria-label="Чек-ины за ${days} дней: отправлено дней ${done}, пропущено ${missed}">${cells.join('')}</div>
  <p class="mut checkin-strip-note">За ${days} дней: отправлено ${done}, пропущено ${missed}.</p>`;
}

/** The toast of a check-in reminder. @param {{ title?: string } | null} schedule */
export function checkinReminderText(schedule) {
  return schedule?.title ? `Пора заполнить чек-ин «${schedule.title}»` : 'Пора заполнить чек-ин';
}
