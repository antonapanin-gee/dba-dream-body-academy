// @ts-check
// Pure HTML for the exercise-name autocomplete dropdown (no I/O). All values
// from the database are HTML-escaped.
import { esc, targetText } from './catalogue-cards.js';
import { groupLabels } from './muscle-groups.js';

export const AC_LIMIT = 8;
export const AC_MIN_CHARS = 2;

/**
 * Escaped text with every case-insensitive occurrence of `query` wrapped in <mark>.
 * @param {string} text @param {string} query
 */
export function highlight(text, query) {
  const t = String(text ?? '');
  const q = String(query ?? '').trim();
  if (!q) return esc(t);
  const lower = t.toLowerCase();
  const needle = q.toLowerCase();
  let out = '';
  let i = 0;
  for (let at = lower.indexOf(needle); at !== -1; at = lower.indexOf(needle, i)) {
    out += esc(t.slice(i, at)) + `<mark>${esc(t.slice(at, at + q.length))}</mark>`;
    i = at + q.length;
  }
  return out + esc(t.slice(i));
}

/**
 * One option row: name, original name + muscle groups + equipment, and a «+» badge
 * (a check mark if the exercise is already in the workout).
 * @param {{ id: string, name: string, name_en?: string | null, muscle_group?: string | null, muscle_groups?: string[] | null, equipment?: string | null,
 *           owner_id?: string | null, default_sets?: number | null, default_reps?: number | null }} ex
 * @param {number} index @param {string} listId @param {string} query @param {number} inWorkout  block number or 0
 */
export function suggestionRow(ex, index, listId, query, inWorkout) {
  const own = !!ex.owner_id;
  const meta = [ex.name_en && ex.name_en !== ex.name ? ex.name_en : '', groupLabels(ex).join(', '), ex.equipment,
    own ? targetText(ex.default_sets, ex.default_reps) : ''].filter(Boolean);
  const label = inWorkout ? `Уже в тренировке (упражнение ${inWorkout})` : 'Добавить в тренировку';
  return `<li role="option" id="${listId}-opt-${index}" class="dba-ac-opt${inWorkout ? ' is-added' : ''}" aria-selected="false"`
    + ` data-index="${index}" data-id="${esc(ex.id)}" title="${label}">`
    + `<span class="dba-ac-text"><span class="dba-ac-name">${highlight(ex.name, query)}${own ? ' <span class="dba-ac-own">моё</span>' : ''}</span>`
    + (meta.length ? `<span class="dba-ac-meta">${meta.map((m) => highlight(String(m), query)).join(' · ')}</span>` : '')
    + '</span>'
    + `<span class="dba-ac-badge" aria-hidden="true">${inWorkout ? '✓' : '+'}</span>`
    + (inWorkout ? `<span class="dba-ac-sr">, ${label}</span>` : '')
    + '</li>';
}

/**
 * Dropdown body for a state.
 * @param {{ state: 'signin' | 'loading' | 'empty' | 'error' | 'results',
 *           rows?: any[], total?: number, query?: string, listId: string, error?: string,
 *           inWorkout?: (ex: any) => number }} p
 */
export function dropdownHtml(p) {
  const note = (/** @type {string} */ cls, /** @type {string} */ html) => `<li class="dba-ac-note ${cls}" role="presentation">${html}</li>`;
  switch (p.state) {
    case 'signin':
      return note('dba-ac-signin', 'Поиск по каталогу упражнений доступен после входа. '
        + '<a href="account.html?next=./" data-ac-signin>Войти в аккаунт Fito</a> · можно ввести своё название.');
    case 'loading':
      return note('dba-ac-loading', 'Поиск…');
    case 'error':
      return note('dba-ac-error', `Каталог недоступен: ${esc(p.error || 'ошибка')}. Можно ввести своё название.`);
    case 'empty':
      return note('dba-ac-empty', `Ничего не найдено по «${esc(p.query || '')}». Можно оставить своё название.`);
    default: {
      const rows = p.rows || [];
      const more = Math.max(0, (p.total ?? rows.length) - rows.length);
      return rows.map((ex, i) => suggestionRow(ex, i, p.listId, p.query || '', p.inWorkout ? p.inWorkout(ex) : 0)).join('')
        + (more ? note('dba-ac-more', `Ещё ${more} — уточните запрос`) : '');
    }
  }
}
