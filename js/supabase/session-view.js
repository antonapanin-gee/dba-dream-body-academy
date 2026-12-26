// @ts-check
// DBA-M06 (task 3): pure HTML renderers (no I/O) for one assigned workout —
// opened from the client card by the trainer (#/trainees/<id>/sessions/<sid>)
// or the client (#/client/sessions/<sid>). All values are HTML-escaped.
import { esc } from './catalogue-cards.js';
import { NEXT_LOAD, rpeText, setTrend } from './session-run.js';
import { sourceTagHtml } from './own-workouts-view.js';

/** @param {string} status */
export function sessionStatusText(status) {
  return /** @type {Record<string, string>} */ ({
    planned: 'запланирована', in_progress: 'идёт сейчас', completed: 'выполнена', skipped: 'пропущена', cancelled: 'отменена',
  })[status] || status;
}

/** @param {unknown} v */
const num = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
/** @param {number} n */
const fmt = (n) => String(Math.round(n * 100) / 100).replace('.', ',');

/** «8 × 37,5 кг», «8 × —», «— × 37,5 кг». @param {unknown} reps @param {unknown} weight */
export function repsWeightText(reps, weight) {
  const r = num(reps), w = num(weight);
  return `${r === null ? '—' : r} × ${w === null ? '—' : fmt(w) + ' кг'}`;
}

const TREND = /** @type {Record<string, [string, string]>} */ ({
  up: ['↑', 'больше плана'], down: ['↓', 'меньше плана'], same: ['=', 'как в плане'],
});

/**
 * Раунд 4 (пункт 1): one done set against the plan — «план 8 × 35 кг → факт 8 × 37,5 кг ↑ · RPE 8».
 * Without a plan — «факт 8 × 37,5 кг».
 * @param {{ target_reps: any, target_weight_kg: any, reps: any, weight_kg: any, rpe?: any, is_completed: boolean }} s
 */
export function setCompareHtml(s) {
  const hasPlan = num(s.target_reps) !== null || num(s.target_weight_kg) !== null;
  const t = setTrend(s);
  const rpe = rpeText(s.rpe);
  const mark = t ? ` <b class="set-trend" aria-label="${esc(TREND[t][1])}">${TREND[t][0]}</b>` : '';
  return `<span class="set-compare" data-set-compare data-trend="${esc(t || '')}">`
    + `${hasPlan ? `план ${esc(repsWeightText(s.target_reps, s.target_weight_kg))} → ` : ''}факт ${esc(repsWeightText(s.reps, s.weight_kg))}`
    + `${mark}${rpe ? ` · ${esc(rpe)}` : ''}</span>`;
}

/** @param {string | null} day */
export function sessionDateText(day) {
  if (!day) return 'без даты';
  const d = new Date(day + 'T12:00:00');
  if (Number.isNaN(d.getTime())) return String(day);
  return new Intl.DateTimeFormat('ru-RU', { weekday: 'short', day: 'numeric', month: 'long' }).format(d);
}

/**
 * «4 × 10 · 32,5 кг» — the plan of one exercise. Different reps or weights
 * per set are listed («10/8/6»).
 * @param {{ sets: Array<{ target_reps: any, target_weight_kg: any }> }} ex
 */
export function exercisePlanText(ex) {
  const sets = ex.sets || [];
  if (!sets.length) return '';
  const uniq = (/** @type {Array<number | null>} */ list) => [...new Set(list.map((v) => (v === null ? '' : fmt(v))))];
  const reps = uniq(sets.map((s) => num(s.target_reps)));
  const weights = uniq(sets.map((s) => num(s.target_weight_kg)));
  let text = `${sets.length} ×`;
  text += reps.length === 1 ? (reps[0] ? ` ${reps[0]}` : ' —') : ` ${reps.map((r) => r || '—').join('/')}`;
  if (weights.some((w) => w)) {
    text += ` · ${weights.length === 1 ? weights[0] : weights.map((w) => w || '—').join('/')} кг`;
  }
  return text;
}

/** @param {string | null | undefined} v */
const nextLoadText = (v) => NEXT_LOAD.find((o) => o.value === v)?.label || '';

/**
 * The client's answers after the workout — shown to the client and to the trainer.
 * @param {import('./session-editor.js').SessionFeedback | null | undefined} fb
 * @param {{ title?: string }} [opts]
 */
export function feedbackHtml(fb, { title = 'Отзыв клиента после тренировки' } = {}) {
  if (!fb) return '';
  const rows = [
    fb.energy !== null ? `<div><dt>Энергия</dt><dd>${esc(fb.energy)} из 5</dd></div>` : '',
    fb.fatigue !== null ? `<div><dt>Усталость</dt><dd>${esc(fb.fatigue)} из 5</dd></div>` : '',
    fb.next_load ? `<div><dt>В следующий раз</dt><dd>${esc(nextLoadText(fb.next_load))}</dd></div>` : '',
    fb.effort !== null && fb.effort !== undefined ? `<div data-feedback-effort><dt>Тяжесть (RPE)</dt><dd>${esc(fb.effort)} из 10</dd></div>` : '',
  ].join('');
  return `<section class="session-feedback" data-session-feedback>
    <h2>${esc(title)}</h2>
    ${rows ? `<dl class="session-feedback-grid">${rows}</dl>` : ''}
    ${fb.notes ? `<p class="session-feedback-note">«${esc(fb.notes)}»</p>` : ''}
  </section>`;
}

/**
 * The opened workout: title, date, status and every exercise with its plan
 * (sets × reps · weight), notes and — for completed sets — the logged fact.
 * @param {import('./session-editor.js').SessionDetail} detail
 * @param {{ canEdit?: boolean, lockedNote?: string, backHref: string, backLabel: string, viewer?: 'trainer' | 'client', compactReview?: boolean, compare?: boolean }} opts
 *   compare — раунд 4 (флаг setCompare): done sets one per line, plan → fact with ↑ / ↓ / = and RPE.
 */
export function sessionDetailHtml(detail, { canEdit = false, lockedNote = '', backHref, backLabel, viewer = 'trainer', compactReview = false, compare = false }) {
  const list = detail.exercises.length
    ? `<ol class="session-ex-list">${detail.exercises.map((e) => {
      const plan = exercisePlanText(e);
      const done = e.sets.filter((s) => s.is_completed);
      const fact = !done.length ? ''
        : compare
          ? `<ol class="set-compare-list" data-set-compare-list>${done.map((s) => `<li><span class="set-num">${s.set_number}</span>${setCompareHtml(s)}</li>`).join('')}</ol>`
          : `<div class="mut">Факт: ${done.map((s) => esc(`${s.reps ?? '—'} × ${num(s.weight_kg) === null ? '—' : fmt(/** @type {number} */ (num(s.weight_kg)))} кг${rpeText(s.rpe) ? ` (${rpeText(s.rpe)})` : ''}`)).join(', ')}</div>`;
      const rec = e.recommendation ? `<div class="session-ex-rec"><b>Рекомендация тренера:</b> ${esc(e.recommendation)}</div>` : '';
      return `<li class="session-ex"><div class="session-ex-head"><b>${esc(e.name)}</b>${plan ? `<span class="session-ex-plan">${esc(plan)}</span>` : ''}</div>${e.notes ? `<div class="mut">${esc(e.notes)}</div>` : ''}${rec}${fact}</li>`;
    }).join('')}</ol>`
    : '<p class="mut">В тренировке пока нет упражнений.</p>';
  const action = canEdit
    ? '<button type="button" class="pri" data-session-edit onclick="editSession()">Редактировать тренировку</button>'
    : (lockedNote ? `<p class="mut">${esc(lockedNote)}</p>` : '');
  const compact = compactReview && viewer === 'trainer' && detail.status === 'completed' && !canEdit;
  const facts = compact ? `<details class="session-facts"><summary>Сравнить план и результат</summary>${list}${action}</details>` : list;
  return `<a class="session-back" href="${esc(backHref)}">${esc(backLabel)}</a>
  <div class="card session-detail" data-session-id="${esc(detail.id)}">
    <h1 class="session-title">${esc(detail.title)}${sourceTagHtml(detail.source, viewer)}</h1>
    <p class="mut">${esc(sessionDateText(detail.scheduled_on))} · ${esc(sessionStatusText(detail.status))} · ${detail.exercises.length} упр.</p>
    ${facts}
    ${detail.status === 'completed' ? feedbackHtml(detail.feedback) : ''}
    ${compact ? '' : action}
  </div>`;
}
