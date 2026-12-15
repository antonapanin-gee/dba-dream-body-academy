// @ts-check
// Pure HTML for the trainer tools above the exercise catalogue: the tool
// buttons and the «Создать своё упражнение» form (the «Избранные упражнения»
// panel is in favourites-view.js). No I/O; database values are escaped.
import { esc, groupChipsHtml } from './catalogue-cards.js';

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
 * Trainer tool buttons above the catalogue: «★ Избранные упражнения (N)» (when
 * favourites are available on the server) and «Создать своё упражнение».
 * @param {{ count: number, favOpen: boolean, ownOpen: boolean, favourites?: boolean }} p
 */
export function toolsHtml({ count, favOpen, ownOpen, favourites = true }) {
  return (favourites ? `<button type="button" id="dba-fav-toggle" class="dba-tool${favOpen ? ' on' : ''}" aria-expanded="${favOpen}" aria-controls="dba-fav">`
    + `<span aria-hidden="true">★</span> Избранные упражнения <span class="dba-count${count ? '' : ' dba-count--zero'}" id="dba-fav-badge" aria-label="${count} ${exercisesWord(count)}">${count}</span></button>` : '')
    + `<button type="button" id="dba-own-toggle" class="dba-tool${ownOpen ? ' on' : ''}" aria-expanded="${ownOpen}" aria-controls="dba-own">`
    + '<span aria-hidden="true">＋</span> Создать своё упражнение</button>';
}

/**
 * «Создать своё упражнение» form. `chips: false` hides the muscle-group chips
 * (server without the muscle-group migration).
 * @param {{ busy?: boolean, error?: string, groups?: string[], chips?: boolean }} [p]
 */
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
    ${p.chips === false ? '' : groupChipsHtml({ name: 'groups', idPrefix: 'dba-own-group', picked: p.groups || [] })}
    <p class="dba-own-msg" id="dba-own-msg" role="alert">${esc(p.error || '')}</p>
    <div class="dba-build-actions"><button class="pri" type="submit" id="dba-own-save"${p.busy ? ' disabled' : ''}>Сохранить упражнение</button>
    <button type="button" data-own-cancel>Отмена</button></div>
  </form>`;
}
