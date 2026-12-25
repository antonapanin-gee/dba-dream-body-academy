// @ts-check
// DBA-M06 (правка 3): pure HTML for the client running a workout — the
// workout screen (every exercise is a button), the exercise screen (plan,
// recommendation, «В прошлый раз», fact per set, rest timer) and the
// questionnaire. No I/O; index.html wires the handlers. All values escaped.
import { esc } from './catalogue-cards.js';
import { demoVideoHtml, exerciseVideoUrl } from './exercise-video.js';
import { sourceTagHtml } from './own-workouts-view.js';
import { exercisePlanText, feedbackHtml, repsWeightText, sessionDateText, sessionStatusText, setCompareHtml } from './session-view.js';

export { feedbackHtml };
import {
  NEXT_LOAD, REST_PRESETS, SESSION_RPE_OPTIONS, SET_RPE_OPTIONS, canRunSession, exerciseNeighbours, exerciseProgress, formatRest,
  lastSetFor, rpeText, sessionProgress,
} from './session-run.js';

/** @param {unknown} v */
const num = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
/** @param {number} n */
const fmt = (n) => String(Math.round(n * 100) / 100).replace('.', ',');
/** «10 × 60 кг», «10 × —», «— × 60 кг». @param {{ reps: any, weight_kg: any }} s */
export function setFactText(s) {
  const w = num(s.weight_kg);
  return `${num(s.reps) === null ? '—' : num(s.reps)} × ${w === null ? '—' : fmt(w) + ' кг'}`;
}

/** @param {string} sid @param {string} eid */
export function exerciseHref(sid, eid) {
  return `#/client/sessions/${encodeURIComponent(sid)}/exercises/${encodeURIComponent(eid)}`;
}

/**
 * @typedef {{ energy?: string, fatigue?: string, nextLoad?: string, notes?: string, effort?: string }} FinishDraft
 */

/**
 * Раунд 4 (пункт 1): «Было 8 × 37,5 кг · RPE 8» — set N of the last time, '' when there was none.
 * @param {LastState | null | undefined} last @param {number} setNumber
 */
export function setWasText(last, setNumber) {
  if (!last || last.status !== 'ready') return '';
  const prev = lastSetFor(last.fact, setNumber);
  if (!prev) return '';
  const rpe = rpeText(prev.rpe);
  return `Было ${repsWeightText(prev.reps, prev.weight_kg)}${rpe ? ` · ${rpe}` : ''}`;
}

/**
 * The questionnaire after «Завершить тренировку».
 * @param {FinishDraft} draft @param {{ busy?: boolean, message?: string, rpe?: boolean }} [opts]
 *   rpe — раунд 4 (флаг rpeInput): the optional «Тяжесть тренировки (RPE) 1–10».
 */
export function questionnaireHtml(draft, { busy = false, message = '', rpe = false } = {}) {
  const scale = (/** @type {'energy' | 'fatigue'} */ name, /** @type {string} */ legend, /** @type {string} */ hint) => `
    <fieldset class="finish-scale" data-finish-scale="${name}">
      <legend>${esc(legend)}</legend>
      <div class="finish-options">${[1, 2, 3, 4, 5].map((n) => `
        <label class="finish-option"><input type="radio" name="finish-${name}" value="${n}"${String(draft[name] ?? '') === String(n) ? ' checked' : ''} onchange="setFinishField('${name}',this.value)"><span>${n}</span></label>`).join('')}
      </div>
      <p class="mut finish-hint">${esc(hint)}</p>
    </fieldset>`;
  return `<form class="session-finish" id="session-finish-form" onsubmit="submitFinish(event)" novalidate>
    <h2>Как прошла тренировка?</h2>
    ${scale('energy', 'Энергия', '1 — сил не было · 5 — полон сил')}
    ${scale('fatigue', 'Усталость после тренировки', '1 — почти не устал · 5 — очень устал')}
    ${rpe ? `<fieldset class="finish-scale" data-finish-scale="effort">
      <legend>Тяжесть тренировки (RPE) <span class="mut">— по желанию</span></legend>
      <div class="finish-options finish-options-rpe">${SESSION_RPE_OPTIONS.map((n) => `
        <label class="finish-option"><input type="radio" name="finish-effort" value="${n}"${String(draft.effort ?? '') === String(n) ? ' checked' : ''} onchange="setFinishField('effort',this.value)"><span>${n}</span></label>`).join('')}
      </div>
      <p class="mut finish-hint">1 — очень легко · 7 — тяжело, но с запасом · 10 — максимум, больше не смог бы</p>
    </fieldset>` : ''}
    <fieldset class="finish-scale" data-finish-scale="next">
      <legend>В следующий раз нагрузку сделать</legend>
      <div class="finish-options finish-options-wide">${NEXT_LOAD.map((o) => `
        <label class="finish-option"><input type="radio" name="finish-next" value="${o.value}"${draft.nextLoad === o.value ? ' checked' : ''} onchange="setFinishField('nextLoad',this.value)"><span>${esc(o.label)}</span></label>`).join('')}
      </div>
    </fieldset>
    <label for="finish-notes">Комментарий тренеру <span class="mut">(необязательно)</span></label>
    <textarea id="finish-notes" maxlength="2000" rows="3" placeholder="Что получилось, что было тяжело" oninput="setFinishField('notes',this.value)">${esc(draft.notes || '')}</textarea>
    ${message ? `<p class="form-msg" role="alert" data-state="error">${esc(message)}</p>` : ''}
    <div class="session-finish-actions">
      <button type="submit" class="pri" data-finish-submit${busy ? ' disabled' : ''}>${busy ? 'Отправляем…' : 'Завершить и отправить тренеру'}</button>
      <button type="button" onclick="cancelFinish()"${busy ? ' disabled' : ''}>Отмена</button>
    </div>
  </form>`;
}

/**
 * The client's workout screen: every exercise is a button that opens it.
 * @param {import('./session-editor.js').SessionDetail} detail
 * @param {{ backHref: string, backLabel: string, finishing?: boolean, finishDraft?: FinishDraft, rpe?: boolean,
 *   busy?: boolean, message?: string, own?: { canEdit: boolean, repeatHref: string, share?: { can: boolean, hint: string, busy?: boolean } } | null }} opts
 *   own — правка 2: the client's own workout gets «Редактировать» (until started), «Повторить» and
 *   «Показать тренеру» (share — disabled with a hint without an active trainer).
 */
export function runSessionHtml(detail, { backHref, backLabel, finishing = false, finishDraft = {}, busy = false, message = '', own = null, rpe = false }) {
  const p = sessionProgress(detail);
  const runnable = canRunSession(detail);
  const list = detail.exercises.length
    ? `<ol class="session-ex-list session-run-list">${detail.exercises.map((e, i) => {
      const plan = exercisePlanText(e);
      const ep = exerciseProgress(e);
      const state = ep.total ? `${ep.done} из ${ep.total}` : '';
      return `<li class="session-ex"><a class="session-ex-open" href="${esc(exerciseHref(detail.id, e.id))}" data-session-ex-open="${esc(e.id)}"${ep.complete ? ' data-done="true"' : ''}>
        <span class="session-ex-num" aria-hidden="true">${ep.complete ? '✓' : i + 1}</span>
        <span class="session-ex-main"><b>${esc(e.name)}</b>${plan ? `<span class="session-ex-plan">${esc(plan)}</span>` : ''}${e.recommendation ? '<span class="session-ex-has-rec">есть рекомендация тренера</span>' : ''}</span>
        ${state ? `<span class="session-ex-state" aria-label="Сделано ${esc(state)} подходов">${esc(state)}</span>` : ''}
        <span class="session-ex-chevron" aria-hidden="true">›</span>
      </a></li>`;
    }).join('')}</ol>`
    : '<p class="mut">В тренировке пока нет упражнений.</p>';
  const bar = p.total
    ? `<div class="run-progress" role="progressbar" aria-label="Сделано подходов" aria-valuemin="0" aria-valuemax="${p.total}" aria-valuenow="${p.done}">
        <span style="width:${Math.round((p.done / p.total) * 100)}%"></span></div>
       <p class="mut run-progress-text">Сделано подходов: ${p.done} из ${p.total}</p>` : '';
  let footer = '';
  if (runnable && finishing) footer = questionnaireHtml(finishDraft, { busy, message, rpe });
  else if (runnable) {
    footer = p.done
      ? '<button type="button" class="pri" data-session-finish onclick="openFinish()">Завершить тренировку</button>'
      : `<p class="mut run-hint">Нажмите на упражнение, чтобы открыть его: ${own ? 'план и подходы' : 'план, рекомендация тренера и подходы'}. «Завершить тренировку» появится после первого отмеченного подхода.</p>`;
    if (message) footer = `<p class="form-msg" role="alert" data-state="error">${esc(message)}</p>` + footer;
  } else if (detail.status === 'completed') {
    footer = feedbackHtml(detail.feedback, { title: 'Ваш отзыв' }) || '<p class="mut">Тренировка выполнена.</p>';
  }
  return `<a class="session-back" href="${esc(backHref)}">${esc(backLabel)}</a>
  <div class="card session-detail session-run" data-session-id="${esc(detail.id)}" data-status="${esc(detail.status)}">
    <h1 class="session-title">${esc(detail.title)}${sourceTagHtml(detail.source, 'client')}</h1>
    <p class="mut">${esc(sessionDateText(detail.scheduled_on))} · <span data-session-status>${esc(sessionStatusText(detail.status))}</span> · ${detail.exercises.length} упр.</p>
    ${bar}
    ${list}
    ${footer}
    ${own && !finishing ? `<div class="session-own-actions">
      ${own.canEdit ? '<button type="button" data-own-edit onclick="editSession()">Редактировать</button>' : ''}
      <a class="btnlink ghost" href="${esc(own.repeatHref)}" data-own-repeat>Повторить</a>
      ${own.share ? `<button type="button" data-own-share onclick="shareWithTrainer()"${own.share.can && !own.share.busy ? '' : ' disabled'}${own.share.hint ? ' aria-describedby="own-share-hint"' : ''}>${own.share.busy ? 'Отправляем…' : 'Показать тренеру'}</button>` : ''}
    </div>
    ${own.share?.hint ? `<p class="mut" id="own-share-hint" data-own-share-hint>${esc(own.share.hint)}</p>` : ''}` : ''}
  </div>`;
}

/**
 * @typedef {{ status: 'idle' | 'loading' | 'ready' | 'error', fact: import('./session-run.js').LastFact | null }} LastState
 * @typedef {{ preset: number, running: boolean, done: boolean, text: string }} RestView
 */

/**
 * «В прошлый раз» block.
 * @param {LastState} last
 */
export function lastFactHtml(last) {
  let body;
  if (!last || last.status === 'loading' || last.status === 'idle') body = '<p class="mut">Загрузка…</p>';
  else if (last.status === 'error') body = '<p class="mut">Не удалось загрузить прошлый результат.</p>';
  else if (!last.fact) body = '<p class="mut">Это упражнение вы ещё не выполняли — сегодня будет первый результат.</p>';
  else {
    body = `<p class="mut">${esc(sessionDateText(last.fact.on))}</p>
      <ol class="ex-last-sets">${last.fact.sets.map((s) => `<li><span class="set-num">${s.set_number}</span>${esc(setFactText(s))}</li>`).join('')}</ol>`;
  }
  return `<section class="ex-last" data-ex-last><h2>В прошлый раз</h2>${body}</section>`;
}

/**
 * Rest timer: presets 60 / 90 / 120 s, starts by itself when a set is ticked.
 * The value is redrawn every second by index.html (#rest-timer-value).
 * @param {RestView} rest
 */
export function restTimerHtml(rest, compact = false) {
  return `<section class="rest-timer" data-rest-timer data-running="${rest.running}" data-done="${rest.done}">
    ${compact ? '' : '<h2>Отдых между подходами</h2>'}
    <div class="rest-row">
      <output id="rest-timer-value" class="rest-value" aria-live="off">${esc(rest.text)}</output>
      ${rest.running
    ? compact ? '<button type="button" onclick="extendRest()" aria-label="Продлить отдых на 15 секунд">+15 с</button><button type="button" data-rest-stop onclick="stopRest()">Пропустить</button>'
      : '<button type="button" data-rest-stop onclick="stopRest()">Стоп</button>'
    : '<button type="button" data-rest-start onclick="startRest()">Старт</button>'}
    </div>
    <p id="rest-timer-status" class="mut rest-status" role="status">${rest.done ? 'Отдых окончен — следующий подход!' : rest.running ? 'Отдыхаем…' : 'Таймер запустится сам, когда вы отметите подход.'}</p>
    <div class="rest-presets" role="group" aria-label="Время отдыха">${REST_PRESETS.map((s) => `
      <button type="button" data-rest-preset="${s}" aria-pressed="${rest.preset === s}" onclick="setRestPreset(${s})">${formatRest(s)}</button>`).join('')}
    </div>
  </section>`;
}

/**
 * One exercise of the workout: plan, recommendation, last time, the fact of
 * every set and the rest timer.
 * @param {import('./session-editor.js').SessionDetail} detail
 * @param {string} exerciseId
 * @param {{ last: LastState, rest: RestView, inputs?: Record<string, { reps?: string, weight?: string, rpe?: string }>,
 *   busySetId?: string, message?: string, rpe?: boolean, compare?: boolean, compact?: boolean, video?: boolean, videoOpen?: boolean }} opts
 *   video — раунд 4, п. 3 (флаг exerciseDemoVideo): «▶ Как выполнять» from the workout's link, else the catalogue's.
 *   rpe — раунд 4 (флаг rpeInput): an RPE choice per set; compare — раунд 4 (флаг setCompare):
 *   «Было …» under every set and plan → fact with ↑ / ↓ / = for a done set.
 */
export function exerciseRunHtml(detail, exerciseId, { last, rest, inputs = {}, busySetId = '', message = '', rpe = false, compare = false, compact = false, video = false, videoOpen = false }) {
  const back = `#/client/sessions/${encodeURIComponent(detail.id)}`;
  const nb = exerciseNeighbours(detail, exerciseId);
  const ex = detail.exercises[nb.index];
  if (!ex) {
    return `<a class="session-back" href="${esc(back)}">← К тренировке</a>
      <div class="card"><h1>Упражнение не найдено</h1><p class="mut">Возможно, тренер изменил тренировку.</p></div>`;
  }
  const runnable = canRunSession(detail);
  const plan = exercisePlanText(ex);
  const ep = exerciseProgress(ex);
  const sets = ex.sets.length
    ? `<ol class="set-list">${ex.sets.map((s) => {
      const id = s.id || '';
      const typed = inputs[id] || {};
      const reps = typed.reps ?? (num(s.reps) === null ? '' : String(num(s.reps)));
      const weight = typed.weight ?? (num(s.weight_kg) === null ? '' : fmt(/** @type {number} */ (num(s.weight_kg))));
      const tr = num(s.target_reps), tw = num(s.target_weight_kg);
      const planHint = `${tr === null ? '—' : tr} × ${tw === null ? '—' : fmt(tw) + ' кг'}`;
      const busy = busySetId === id;
      const dis = !runnable || busy ? ' disabled' : '';
      const rpeValue = String(typed.rpe ?? (s.rpe === null || s.rpe === undefined ? '' : s.rpe));
      const rpeField = rpe && runnable
        ? `<label>RPE<select data-set-rpe="${esc(id)}" onchange="setSetInput('${esc(id)}','rpe',this.value)" aria-label="Тяжесть подхода ${s.set_number}, RPE"${busy ? ' disabled' : ''}>
            <option value="">—</option>${SET_RPE_OPTIONS.map((v) => `<option value="${v}"${rpeValue !== '' && Number(rpeValue) === v ? ' selected' : ''}>${String(v).replace('.', ',')}</option>`).join('')}
          </select></label>` : '';
      const was = compare ? `<span class="set-was mut" data-set-was="${s.set_number}">${esc(setWasText(last, s.set_number))}</span>` : '';
      const planLine = compare && s.is_completed
        ? setCompareHtml(s)
        : (tr === null && tw === null ? '' : `<span class="set-plan mut">план ${esc(planHint)}</span>`);
      const btn = !runnable ? ''
        : s.is_completed
          ? `<button type="button" class="set-btn" data-set-save="${esc(id)}" onclick="tickSet('${esc(id)}',true)"${dis}>Сохранить</button>
             <button type="button" class="set-undo" data-set-undo="${esc(id)}" onclick="tickSet('${esc(id)}',false)" aria-label="Снять отметку с подхода ${s.set_number}"${dis}>Снять</button>`
          : `<button type="button" class="set-btn pri" data-set-done="${esc(id)}" onclick="tickSet('${esc(id)}',true)"${dis}>${busy ? '…' : '✓ Подход'}</button>`;
      return `<li class="set-row" data-set-row="${s.set_number}" data-done="${s.is_completed}">
        <span class="set-num" aria-label="Подход ${s.set_number}">${s.is_completed ? '✓' : s.set_number}</span>
        <div class="set-fields">
          <label>Повторы<input type="text" inputmode="numeric" autocomplete="off" data-set-reps="${esc(id)}" value="${esc(reps)}" placeholder="${tr === null ? '' : tr}" oninput="setSetInput('${esc(id)}','reps',this.value)"${!runnable ? ' disabled' : ''}></label>
          <label>Вес, кг<input type="text" inputmode="decimal" autocomplete="off" data-set-weight="${esc(id)}" value="${esc(weight)}" placeholder="${tw === null ? '' : fmt(tw)}" oninput="setSetInput('${esc(id)}','weight',this.value)"${!runnable ? ' disabled' : ''}></label>
          ${rpeField}
        </div>
        ${planLine}${was}
        <div class="set-actions">${btn}</div>
      </li>`;
    }).join('')}</ol>`
    : '<p class="mut">Тренер не задал подходы для этого упражнения.</p>';
  const navLinks = `<nav class="ex-nav" aria-label="Упражнения тренировки">
    ${nb.prev ? `<a class="btnlink ghost" href="${esc(exerciseHref(detail.id, nb.prev))}" data-ex-prev>← Предыдущее</a>` : `<a class="btnlink ghost" href="${esc(back)}">← К тренировке</a>`}
    ${nb.next ? `<a class="btnlink" href="${esc(exerciseHref(detail.id, nb.next))}" data-ex-next>Следующее упражнение →</a>`
    : `<a class="btnlink" href="${esc(back)}" data-ex-finish>${runnable ? 'К завершению тренировки →' : 'К тренировке →'}</a>`}
  </nav>`;
  return `<a class="session-back" href="${esc(back)}">← К тренировке</a>
  <div class="card session-exercise${compact ? ' compact-sets' : ''}" data-session-exercise="${esc(ex.id)}">
    <p class="mut ex-kicker">Упражнение ${nb.index + 1} из ${detail.exercises.length} · ${esc(detail.title)}</p>
    <h1 class="ex-title">${esc(ex.name)}</h1>
    <div class="ex-plan-box" data-ex-plan><span class="mut">План тренера</span><b>${esc(plan || 'без плана')}</b></div>
    ${ex.notes ? `<p class="mut ex-notes">${esc(ex.notes)}</p>` : ''}
    ${ex.recommendation ? `<div class="session-ex-rec" data-ex-rec><b>Рекомендация тренера:</b> ${esc(ex.recommendation)}</div>` : ''}
    ${video ? demoVideoHtml(exerciseVideoUrl(ex), { open: videoOpen, id: ex.id }) : ''}
    ${lastFactHtml(last)}
    ${runnable && compact ? restTimerHtml(rest, true) : ''}
    <section class="ex-sets"><h2>Подходы <span class="mut">· сделано ${ep.done} из ${ep.total}</span></h2>
      ${runnable ? '<p class="mut">Впишите, сколько сделали, и нажмите «✓ Подход». Пустое поле = как в плане.</p>' : ''}
      ${runnable && rpe ? '<p class="mut set-rpe-hint">RPE — насколько тяжело: 10 — больше ни одного повтора, 8 — оставалось 2 в запасе. По желанию.</p>' : ''}
      ${message ? `<p class="form-msg" role="alert" data-state="error">${esc(message)}</p>` : ''}
      ${sets}
    </section>
    ${runnable && !compact ? restTimerHtml(rest) : ''}
    ${navLinks}
  </div>`;
}
