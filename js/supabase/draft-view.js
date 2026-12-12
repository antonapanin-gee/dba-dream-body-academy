// @ts-check
// Pure HTML for the trainer tools above the exercise catalogue: the
// «Черновик упражнений» panel (with «Собрать тренировку») and the
// «Создать своё упражнение» form. No I/O; database values are escaped.
import { esc, targetText } from './catalogue-cards.js';

/** @param {number} n */
export function exercisesWord(n) {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return 'упражнение';
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return 'упражнения';
  return 'упражнений';
}

/** Default title for «Собрать тренировку». @param {Date} [d] */
export function defaultWorkoutTitle(d = new Date()) {
  const p = (/** @type {number} */ x) => String(x).padStart(2, '0');
  return `Тренировка ${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()}`;
}

/**
 * The two buttons. `count` is the number of exercises in the draft.
 * @param {{ count: number, draftOpen: boolean, ownOpen: boolean }} p
 */
export function toolsHtml({ count, draftOpen, ownOpen }) {
  return `<button type="button" id="dba-draft-toggle" class="dba-tool${draftOpen ? ' on' : ''}" aria-expanded="${draftOpen}" aria-controls="dba-draft">`
    + `Черновик упражнений <span class="dba-count${count ? '' : ' dba-count--zero'}" id="dba-draft-badge" aria-label="${count} ${exercisesWord(count)}">${count}</span></button>`
    + `<button type="button" id="dba-own-toggle" class="dba-tool${ownOpen ? ' on' : ''}" aria-expanded="${ownOpen}" aria-controls="dba-own">`
    + '<span aria-hidden="true">＋</span> Создать своё упражнение</button>';
}

/** @param {{ name: string, sets?: number | null, reps?: number | null, notes?: string | null, own?: boolean }} i */
function itemMeta(i) {
  const t = targetText(i.sets, i.reps);
  return [i.own ? '<span class="tag dba-own-tag">моё</span>' : '', t ? `<span class="dba-draft-target">${esc(t)}</span>` : '',
    i.notes ? `<span class="mut dba-draft-note">${esc(i.notes)}</span>` : ''].filter(Boolean).join(' ');
}

/**
 * Draft panel body.
 * @param {{ items: Array<{ id: string, exercise_id: string, name: string, sets?: number | null, reps?: number | null, notes?: string | null, own?: boolean }>,
 *           building?: boolean, title?: string, busy?: boolean,
 *           saved?: Array<{ id: string, title: string, items: any[] }> | null, lastBuiltId?: string | null }} p
 */
export function draftPanelHtml(p) {
  const items = p.items || [];
  let html = `<div class="dba-draft-head"><h3>Черновик упражнений <span class="tag" id="dba-draft-count">${items.length}</span></h3>`
    + '<button type="button" class="dba-draft-close" data-draft-close aria-label="Свернуть черновик">Свернуть</button></div>';
  if (!items.length) {
    html += '<p class="mut" id="dba-draft-empty">Черновик пуст. Нажмите «+» на карточке упражнения в каталоге ниже, чтобы добавить его сюда, '
      + 'а затем «Собрать тренировку».</p>';
  } else {
    html += `<ol id="dba-draft-list">${items.map((i, n) => `<li data-exercise-id="${esc(i.exercise_id)}"><span class="dba-draft-num">${n + 1}.</span>`
      + `<span class="dba-draft-main"><span class="dba-draft-name">${esc(i.name)}</span>${itemMeta(i) ? `<span class="dba-draft-meta">${itemMeta(i)}</span>` : ''}</span>`
      + `<button type="button" class="dba-draft-remove" data-remove-item="${esc(i.id)}" aria-label="Убрать из черновика: ${esc(i.name)}" title="Убрать из черновика">×</button></li>`).join('')}</ol>`;
  }
  if (p.building && items.length) {
    html += `<form id="dba-build-form" class="dba-build">
      <label for="dba-build-title">Название тренировки</label>
      <input id="dba-build-title" maxlength="120" value="${esc(p.title || '')}" placeholder="Например, Ноги и ягодицы" required>
      <div class="dba-build-actions"><button class="pri" type="submit" id="dba-build-save"${p.busy ? ' disabled' : ''}>Сохранить тренировку (${items.length} ${exercisesWord(items.length)})</button>
      <button type="button" data-build-cancel>Отмена</button></div>
      <p class="mut">После сохранения упражнения переходят в тренировку, а черновик очищается.</p></form>`;
  } else {
    html += `<div class="dba-build-actions"><button type="button" class="pri" id="dba-build-btn"${items.length ? '' : ' disabled aria-disabled="true"'}>Собрать тренировку</button></div>`;
  }
  if (p.saved && p.saved.length) {
    html += `<div class="dba-saved" id="dba-saved"><h4>Мои собранные тренировки</h4><ul>${p.saved.map((w) => `<li data-workout-id="${esc(w.id)}"${w.id === p.lastBuiltId ? ' class="dba-saved--new"' : ''}>`
      + `<b>${esc(w.title)}</b> <span class="mut">${w.items.length} ${exercisesWord(w.items.length)}</span>`
      + `<div class="mut">${w.items.map((i) => esc(i.name) + (targetText(i.sets, i.reps) ? ` (${esc(targetText(i.sets, i.reps))})` : '')).join(' · ')}</div></li>`).join('')}</ul></div>`;
  }
  return html;
}

/** «Создать своё упражнение» form. @param {{ busy?: boolean, error?: string }} [p] */
export function ownFormHtml(p = {}) {
  return `<form id="dba-own-form" novalidate>
    <h3>Своё упражнение</h3>
    <p class="mut">Сохранится в вашем личном каталоге: его видите только вы (и ваши клиенты в назначенных тренировках).</p>
    <label for="dba-own-name">Название <span aria-hidden="true">*</span></label>
    <input id="dba-own-name" name="name" maxlength="120" required autocomplete="off" placeholder="Например, Жим гантелей 30°">
    <div class="dba-own-grid">
      <div><label for="dba-own-sets">Подходы</label><input id="dba-own-sets" name="sets" type="number" inputmode="numeric" min="1" max="50" step="1" value="3"></div>
      <div><label for="dba-own-reps">Повторы</label><input id="dba-own-reps" name="reps" type="number" inputmode="numeric" min="1" max="1000" step="1" value="10"></div>
    </div>
    <label for="dba-own-notes">Заметки</label>
    <textarea id="dba-own-notes" name="notes" maxlength="1000" rows="2" placeholder="Темп, отдых, техника…"></textarea>
    <p class="dba-own-msg" id="dba-own-msg" role="alert">${esc(p.error || '')}</p>
    <div class="dba-build-actions"><button class="pri" type="submit" id="dba-own-save"${p.busy ? ' disabled' : ''}>Сохранить упражнение</button>
    <button type="button" data-own-cancel>Отмена</button></div>
  </form>`;
}
