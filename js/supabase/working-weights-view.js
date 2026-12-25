// @ts-check
// DBA-M08 раунд 2, правка 1 (owner-approved 2026-12-19): «Рабочие веса» as a list — one block per
// exercise the client actually performed (get_trainee_progress → working_weights.exercises,
// freshest first): the last execution (sets × weight) with its date, the trainer's plan and the
// plan→fact delta, a mini line of the last 3 executions. Tapping a block opens the weight chart.
// Pure HTML builders: index.html passes its own date label and chart renderers.
import { esc } from './catalogue-cards.js';

/** «32,5» / «40» — Russian decimal comma, no trailing zeros; '' for a missing value. */
export function formatKg(/** @type {any} */ v) {
  if (v === null || v === undefined || v === '') return '';
  const n = Number(v);
  if (!Number.isFinite(n)) return '';
  return String(Math.round(n * 100) / 100).replace('.', ',');
}

/** «4×32,5» (kg implied), «4 подх.» without a weight, '' without sets. */
export function setsWeight(/** @type {any} */ x) {
  const sets = Number(x?.sets) || 0;
  const kg = formatKg(x?.weight_kg);
  if (!sets && !kg) return '';
  if (!kg) return `${sets} подх.`;
  return sets ? `${sets}×${kg}` : `${kg} кг`;
}

/**
 * Plan → fact: the weight decides, equal weights fall back to the number of sets.
 * @param {any} plan @param {any} last
 * @returns {{ text: string, dir: 'up' | 'down' | 'same' | null }}
 */
export function planDelta(plan, last) {
  if (!plan || !last) return { text: '', dir: null };
  const p = setsWeight(plan);
  const f = setsWeight(last);
  if (!p || !f) return { text: '', dir: null };
  const pw = Number(plan.weight_kg);
  const fw = Number(last.weight_kg);
  let dir = /** @type {'up' | 'down' | 'same'} */ ('same');
  if (Number.isFinite(pw) && Number.isFinite(fw) && plan.weight_kg != null && last.weight_kg != null && pw !== fw) dir = fw > pw ? 'up' : 'down';
  else if ((Number(last.sets) || 0) !== (Number(plan.sets) || 0)) dir = (Number(last.sets) || 0) > (Number(plan.sets) || 0) ? 'up' : 'down';
  const arrow = dir === 'up' ? ' ↑' : dir === 'down' ? ' ↓' : ' =';
  return { text: `план ${p} · факт ${f}${arrow}`, dir };
}

/** Exercises with at least one execution, freshest first (the RPC already sorts; kept for old payloads). */
export function performedExercises(/** @type {any[]} */ list) {
  return (Array.isArray(list) ? list : [])
    .filter((e) => e && (e.last || (Array.isArray(e.points) && e.points.length)))
    .map((e) => {
      const pts = Array.isArray(e.points) ? e.points : [];
      const lastPoint = pts[pts.length - 1];
      const last = e.last || (lastPoint ? { on: lastPoint.on, weight_kg: lastPoint.max_weight_kg, sets: null } : null);
      const history = Array.isArray(e.history) && e.history.length ? e.history
        : pts.slice(-3).reverse().map((/** @type {any} */ p) => ({ on: p.on, weight_kg: p.max_weight_kg }));
      return { ...e, last, history, last_on: e.last_on || last?.on || null };
    })
    .sort((a, b) => String(b.last_on || '').localeCompare(String(a.last_on || '')) || String(a.name || '').localeCompare(String(b.name || ''), 'ru'));
}

/**
 * The «Рабочие веса» list.
 * @param {any[]} exercises working_weights.exercises
 * @param {{ dated?: boolean, openId?: string, onToggle: string, dayLabel: (d: any) => string, chartHtml: (values: number[]) => string }} o
 */
export function workingWeightsHtml(exercises, { dated = false, openId = '', onToggle, dayLabel, chartHtml }) {
  const list = performedExercises(exercises);
  if (!list.length) return '';
  const items = list.map((e) => {
    const open = e.exercise_id === openId;
    const last = setsWeight(e.last);
    const delta = planDelta(e.plan, e.last);
    const plan = e.plan ? `план ${esc(setsWeight(e.plan))}` : '<span class="mut">без плана тренера</span>';
    const hist = (e.history || []).map((/** @type {any} */ h) => `${esc(dayLabel(h.on))} · ${esc(formatKg(h.weight_kg) || setsWeight(h) || '—')}`).join(' &nbsp;|&nbsp; ');
    const points = Array.isArray(e.points) ? e.points : [];
    const datedPoints = points.filter((/** @type {any} */ p) => formatKg(p.max_weight_kg) !== '');
    const dates = dated && open && datedPoints.length
      ? `<details open data-ww-dates><summary>Максимальный вес по датам</summary><ol>${datedPoints.slice().reverse().map(
        (/** @type {any} */ p) => `<li>${esc(dayLabel(p.on))} · <b>${esc(formatKg(p.max_weight_kg))} кг</b></li>`
      ).join('')}</ol></details>` : '';
    const pts = (dated ? datedPoints : points).map((/** @type {any} */ p) => Number(p.max_weight_kg)).filter(Number.isFinite);
    const chart = !open ? '' : pts.length >= 2
      ? `<div class="ww-chart" data-ww-chart="${esc(e.exercise_id)}">${chartHtml(pts)}<p class="mut">${esc(formatKg(pts[0]))} кг → ${esc(formatKg(pts[pts.length - 1]))} кг · ${pts.length} трен.</p></div>`
      : `<div class="ww-chart" data-ww-chart="${esc(e.exercise_id)}"><p class="mut">График появится со второй тренировкой с весом.</p></div>`;
    return `<div class="ww-item${open ? ' is-open' : ''}" data-ww="${esc(e.exercise_id)}">
<button type="button" class="ww-head" aria-expanded="${open}" onclick="${onToggle}('${esc(e.exercise_id)}')">
<span class="ww-name">${esc(e.name || 'Упражнение')}</span>
<span class="ww-last"><b>${esc(last ? `${last}${last.includes('×') ? ' кг' : ''}` : '—')}</b> <span class="mut">· ${esc(dayLabel(e.last_on))}</span></span>
<span class="ww-plan${delta.dir ? ` ww-${delta.dir}` : ''}">${delta.text ? esc(delta.text) : plan}</span>
${hist && !dates ? `<span class="ww-hist mut">${hist}</span>` : ''}
<span class="ww-chev" aria-hidden="true">${open ? '▾' : '▸'}</span>
</button>${chart}${dates}</div>`;
  }).join('');
  return `<h3>Рабочие веса</h3><p class="mut ww-hint">Все выполненные упражнения, свежие сверху. Нажмите на упражнение — откроется график весов.</p><div class="ww-list">${items}</div>`;
}
