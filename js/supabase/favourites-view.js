// @ts-check
// DBA-M05 «Избранные упражнения» (the trainer's favourite exercises): pure
// helpers and HTML (no I/O; database values are escaped). Used by the catalogue
// panel on the home page (js/home-supabase.js) and by the favourites list at the
// top of the workout constructor (js/favourites-picker.js).
import { esc, targetText, favStarButton } from './catalogue-cards.js';
import { exercisesWord } from './draft-view.js';
import { BIG_GROUPS, NO_GROUP, bigGroupCounts, bigGroupLabel, groupLabels, groupsOf, inBigGroup, toBigFilter } from './muscle-groups.js';

/** @typedef {{ id: string, name: string, name_en?: string | null, muscle_group?: string | null, muscle_groups?: string[] | null, big_group?: string | null, equipment?: string | null,
 *   owner_id?: string | null, default_sets?: number | null, default_reps?: number | null, default_notes?: string | null,
 *   use_count?: number | null, uses?: number }} Favourite */

/** Lower case, «ё» → «е», single spaces. @param {unknown} s */
export function normName(s) {
  return String(s ?? '').toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();
}

/** «1 раз», «2 раза», «5 раз». @param {number} n */
export function timesWord(n) {
  const m10 = n % 10, m100 = n % 100;
  return m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? 'раза' : 'раз';
}

/** «Использовано 3 раза» / «Ещё не использовалось». @param {number} n */
export function usesText(n) {
  return n > 0 ? `Использовано ${n} ${timesWord(n)}` : 'Ещё не использовалось';
}

/**
 * How many times each exercise is placed in the trainer's constructor workouts
 * (the «Мои тренировки» prototype keeps them in the browser): by catalogue id,
 * and by name for blocks typed by hand.
 * @param {Array<{ exercises?: any[] }> | null | undefined} workouts
 * @returns {{ byId: Record<string, number>, byName: Record<string, number> }}
 */
export function localUseCounts(workouts) {
  /** @type {Record<string, number>} */ const byId = {};
  /** @type {Record<string, number>} */ const byName = {};
  for (const w of workouts || []) {
    for (const e of w?.exercises || []) {
      const id = e && !Array.isArray(e) ? e.exerciseId : '';
      const name = normName(Array.isArray(e) ? e[0] : e?.name);
      if (id) byId[id] = (byId[id] || 0) + 1;
      else if (name) byName[name] = (byName[name] || 0) + 1;
    }
  }
  return { byId, byName };
}

/**
 * Favourites with `uses` = placements in saved workouts (server `use_count`)
 * + placements in the constructor workouts; most used first, then by name.
 * @param {Favourite[]} items @param {{ byId: Record<string, number>, byName: Record<string, number> }} [local]
 * @returns {Favourite[]}
 */
export function rankFavourites(items, local = { byId: {}, byName: {} }) {
  return (items || [])
    .map((f) => ({ ...f, uses: (Number(f.use_count) || 0) + (local.byId[f.id] || 0) + (local.byName[normName(f.name)] || 0) }))
    .sort((a, b) => (b.uses - a.uses) || a.name.localeCompare(b.name, 'ru') || String(a.id).localeCompare(String(b.id)));
}

/**
 * Quick search (Russian or original name, «ё» = «е») and muscle-group filter
 * (`muscle` = a group code, NO_GROUP for exercises without a group, '' = any).
 * @param {Favourite[]} items @param {{ query?: string, muscle?: string }} f
 */
export function filterFavourites(items, { query = '', muscle = '' } = {}) {
  const q = normName(query);
  return (items || []).filter((f) => (!q || normName(f.name).includes(q) || normName(f.name_en).includes(q))
    && inBigGroup(f, muscle));
}

/**
 * Options of a muscle-group select (правка 4): the 8 BIG groups (Ноги,
 * Ягодицы, Грудь, Спина, Руки, Плечи, Кор, Кардио), each with how many of
 * `items` it holds when `items` is given («Грудь · 3»), and «Без группы» when
 * some items have no group (or it is the current choice).
 * @param {{ muscle?: string, emptyLabel: string, items?: Favourite[] | null, noGroup?: boolean }} p
 */
export function muscleOptionsHtml({ muscle: raw = '', emptyLabel, items = null, noGroup = false }) {
  const muscle = toBigFilter(raw);
  const counts = items ? bigGroupCounts(items) : null;
  const opt = (/** @type {string} */ value, /** @type {string} */ label) =>
    `<option value="${esc(value)}"${value && value === muscle ? ' selected' : ''}>${esc(label)}</option>`;
  const none = counts ? counts.none : 0;
  return opt('', emptyLabel)
    + BIG_GROUPS.map((g) => opt(g.code, counts ? `${g.name} · ${counts.byCode[g.code]}` : g.name)).join('')
    + (none || noGroup || muscle === NO_GROUP ? opt(NO_GROUP, counts ? `Без группы · ${none}` : 'Без группы') : '');
}

/**
 * Search box + muscle-group select. `prefix` keeps ids unique per place.
 * @param {{ prefix: string, query?: string, muscle?: string, items: Favourite[], emptyLabel?: string }} p
 */
export function favFiltersHtml({ prefix, query = '', muscle = '', items, emptyLabel = 'Все группы мышц' }) {
  return `<div class="dba-fav-filters">`
    + `<input type="search" id="${prefix}-search" data-fav-search value="${esc(query)}" placeholder="Быстрый поиск по названию" autocomplete="off" aria-label="Поиск в избранных упражнениях">`
    + `<select id="${prefix}-muscle" data-fav-muscle aria-label="Группа мышц">${muscleOptionsHtml({ muscle, emptyLabel, items })}</select></div>`;
}

/** Own favourites without a muscle group: a hint that links to them in the catalogue. @param {Favourite[]} items */
export function noGroupHintHtml(items) {
  const n = (items || []).filter((f) => f.owner_id && !groupsOf(f).length).length;
  if (!n) return '';
  const what = n === 1 ? '1 своё упражнение' : `${n} ${n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'своих упражнения' : 'своих упражнений'}`;
  return `<p class="mut dba-nogroup-hint" data-fav-nogroup="${n}">${what} без группы мышц — <a href="#/catalogue?muscle=${NO_GROUP}">укажите группу</a>, чтобы ${n === 1 ? 'оно появлялось' : 'они появлялись'} в фильтре.</p>`;
}

/** @param {Favourite} f */
function favMeta(f) {
  const t = f.owner_id ? targetText(f.default_sets, f.default_reps) : '';
  return [f.owner_id ? '<span class="tag dba-own-tag">моё</span>' : '',
    groupLabels(f).length ? `<span>${esc(groupLabels(f).join(', '))}</span>` : '',
    t ? `<span class="dba-draft-target">${esc(t)}</span>` : '',
    `<span class="dba-fav-uses">${usesText(f.uses ?? Number(f.use_count) ?? 0)}</span>`].filter(Boolean).join(' ');
}

const EMPTY_HINT = 'Пока пусто. Отмечайте упражнения звёздочкой ★ на карточках каталога — они появятся здесь.';

/**
 * The list part of the catalogue panel (re-rendered while typing in the search box).
 * @param {{ items: Favourite[], shown: Favourite[], picked: string[] }} p
 */
export function favResultsHtml({ items, shown, picked }) {
  if (!items.length) return `<p class="mut" id="dba-fav-empty">${EMPTY_HINT}</p>`;
  if (!shown.length) return '<p class="mut" id="dba-fav-nomatch">Ничего не найдено в избранном. Измените поиск или группу мышц.</p>';
  return `<ol id="dba-fav-list">${shown.map((f) => {
    const on = picked.includes(f.id);
    return `<li data-exercise-id="${esc(f.id)}"${on ? ' class="is-picked"' : ''}>`
      + `<label class="dba-fav-pick"><input type="checkbox" data-fav-pick="${esc(f.id)}"${on ? ' checked' : ''} aria-label="В тренировку: ${esc(f.name)}">`
      + `<span class="dba-draft-main"><span class="dba-draft-name">${esc(f.name)}</span><span class="dba-draft-meta">${favMeta(f)}</span></span></label>`
      + favStarButton(f, true).replace('class="dba-fav"', 'class="dba-fav dba-fav--row"')
      + '</li>';
  }).join('')}</ol>`;
}

/** Build button / title form. @param {{ picked: string[], building?: boolean, title?: string, busy?: boolean }} p */
export function favBuildHtml({ picked, building, title = '', busy }) {
  const n = picked.length;
  if (building && n) {
    return `<form id="dba-build-form" class="dba-build">
      <label for="dba-build-title">Название тренировки</label>
      <input id="dba-build-title" maxlength="120" value="${esc(title)}" placeholder="Например, Ноги и ягодицы" required>
      <div class="dba-build-actions"><button class="pri" type="submit" id="dba-build-save"${busy ? ' disabled' : ''}>Сохранить тренировку (${n} ${exercisesWord(n)})</button>
      <button type="button" data-build-cancel>Отмена</button></div>
      <p class="mut">Упражнения встанут в тренировку в том порядке, в котором вы их отметили. Избранное не меняется.</p></form>`;
  }
  return `<div class="dba-build-actions"><button type="button" class="pri" id="dba-build-btn"${n ? '' : ' disabled aria-disabled="true"'}>`
    + `Собрать тренировку${n ? ` (${n} ${exercisesWord(n)})` : ''}</button>`
    + (n ? '<button type="button" data-fav-clear>Снять отметки</button>' : '')
    + `</div>${n ? '' : '<p class="mut" id="dba-build-hint">Отметьте упражнения галочкой, чтобы собрать из них тренировку.</p>'}`;
}

/**
 * Catalogue panel «Избранные упражнения».
 * @param {{ items: Favourite[], query?: string, muscle?: string, picked?: string[], building?: boolean, title?: string, busy?: boolean,
 *           saved?: Array<{ id: string, title: string, items: any[] }> | null, lastBuiltId?: string | null }} p
 */
export function favPanelHtml(p) {
  const items = p.items || [];
  const picked = p.picked || [];
  const shown = filterFavourites(items, p);
  let html = `<div class="dba-draft-head"><h3><span aria-hidden="true">★</span> Избранные упражнения <span class="tag" id="dba-fav-count">${items.length}</span></h3>`
    + '<button type="button" class="dba-draft-close" data-fav-close aria-label="Свернуть избранные упражнения">Свернуть</button></div>';
  if (items.length) {
    html += '<p class="mut">Сверху — упражнения, которые вы чаще всего ставите в тренировки.</p>'
      + favFiltersHtml({ prefix: 'dba-fav', query: p.query, muscle: p.muscle, items })
      + noGroupHintHtml(items);
  }
  html += `<div id="dba-fav-results">${favResultsHtml({ items, shown, picked })}</div>`;
  if (items.length) html += `<div id="dba-fav-build">${favBuildHtml({ picked, building: p.building, title: p.title, busy: p.busy })}</div>`;
  return html + `<div id="dba-fav-saved">${savedWorkoutsHtml(p.saved, p.lastBuiltId)}</div>`;
}

/**
 * @param {Array<{ id: string, title: string, items: any[] }> | null | undefined} saved
 * @param {string | null} [lastBuiltId]
 */
export function savedWorkoutsHtml(saved, lastBuiltId) {
  if (!saved?.length) return '';
  return `<div class="dba-saved" id="dba-saved"><h4>Мои собранные тренировки</h4><ul>${saved.map((w) => `<li data-workout-id="${esc(w.id)}"${w.id === lastBuiltId ? ' class="dba-saved--new"' : ''}>`
      + `<b>${esc(w.title)}</b> <span class="mut">${w.items.length} ${exercisesWord(w.items.length)}</span>`
      + `<div class="mut">${w.items.map((i) => esc(i.name) + (targetText(i.sets, i.reps) ? ` (${esc(targetText(i.sets, i.reps))})` : '')).join(' · ')}</div></li>`).join('')}</ul></div>`;
}

/**
 * The picker rows at the top of the workout constructor.
 * @param {{ items: Favourite[], shown: Favourite[], inWorkout: (f: Favourite) => number, query?: string, muscle?: string }} p
 */
export function favPickerResultsHtml({ items, shown, inWorkout, query = '', muscle = '' }) {
  if (!items.length) return `<p class="mut" data-fav-state="empty">${EMPTY_HINT}</p>`;
  if (!normName(query) && !muscle) return '<p class="mut" data-fav-state="select-muscle">Выберите группу мышц, чтобы увидеть избранные упражнения.</p>';
  if (!shown.length && muscle && !normName(query)) {
    if (muscle === NO_GROUP) return '<p class="mut" data-fav-state="group-empty">Все избранные упражнения разнесены по группам мышц.</p>';
    return '<p class="mut" data-fav-state="group-empty">В этой группе пока нет избранных упражнений.</p>';
  }
  if (!shown.length) return '<p class="mut" data-fav-state="nomatch">Ничего не найдено в избранном.</p>';
  return shown.map((f) => {
    const n = inWorkout(f);
    const label = n ? `Уже в тренировке (упражнение ${n})` : 'Добавить в тренировку';
    return `<button type="button" class="dba-favpick-item${n ? ' is-added' : ''}" data-favpick="${esc(f.id)}" title="${label}"`
      + ` aria-label="${label}: ${esc(f.name)}">`
      + `<span class="dba-ac-text"><span class="dba-ac-name">${esc(f.name)}${f.owner_id ? ' <span class="dba-ac-own">моё</span>' : ''}</span>`
      + `<span class="dba-ac-meta">${[esc(usesText(f.uses ?? 0)), esc(groupLabels(f).join(', '))].filter(Boolean).join(' · ')}</span></span>`
      + `<span class="dba-ac-badge" aria-hidden="true">${n ? '✓' : '+'}</span></button>`;
  }).join('');
}

/**
 * «Найти в каталоге: <группа>» under the picker rows (DBA-M05, owner decision
 * 2026-12-17): shown for EVERY selected muscle group — with favourites in it or
 * not — so the trainer can open the full catalogue of that group in one click.
 * Nothing for «Выберите группу мышц» or «Без группы» (no catalogue group).
 * @param {string} [muscle]
 */
export function favFindLinkHtml(muscle = '') {
  const big = toBigFilter(muscle);
  if (!big || big === NO_GROUP) return '';
  return `<p class="dba-favpick-find"><a href="#/catalogue?muscle=${esc(big)}" target="_blank" rel="noopener" data-fav-find>Найти в каталоге: ${esc(bigGroupLabel(big))}</a>`
    + ' <span class="dba-ac-sr">(откроется в новой вкладке; тренировка здесь не потеряется)</span></p>';
}

/**
 * «Избранные упражнения» block shown first in the workout constructor.
 * @param {{ state: 'loading' | 'signin' | 'trainer-only' | 'unavailable' | 'error' | 'ready',
 *           items?: Favourite[], query?: string, muscle?: string, error?: string, inWorkout?: (f: Favourite) => number }} p
 */
export function favPickerHtml(p) {
  const head = `<h3 id="dba-favpick-h"><span aria-hidden="true">★</span> Избранные упражнения${p.state === 'ready' ? ` <span class="tag">${(p.items || []).length}</span>` : ''}</h3>`;
  const note = (/** @type {string} */ t) => `${head}<p class="mut" data-fav-state="${p.state}">${t}</p>`;
  switch (p.state) {
    case 'loading': return note('Загрузка…');
    case 'signin': return note('Войдите аккаунтом тренера (кнопка «Войти» вверху страницы), чтобы видеть свои избранные упражнения.');
    case 'trainer-only': return note('Избранные упражнения есть только у аккаунта тренера.');
    case 'unavailable': return note('Избранные упражнения появятся после обновления сервера.');
    case 'error': return note(`Не удалось загрузить избранное: ${esc(p.error || '')}`);
    default: {
      const items = p.items || [];
      const shown = filterFavourites(items, p);
      const inWorkout = p.inWorkout || (() => 0);
      return head
        + (items.length ? '<p class="mut">Нажмите на упражнение — оно встанет в тренировку. Сверху — те, что вы используете чаще всего.</p>' : '')
        + favFiltersHtml({ prefix: 'dba-favpick', query: p.query, muscle: p.muscle,
          items, emptyLabel: 'Выберите группу мышц' })
        + `<div class="dba-favpick-list" id="dba-favpick-results" data-fav-state="${items.length ? 'ready' : 'empty'}">${favPickerResultsHtml({ items, shown, inWorkout, query: p.query, muscle: p.muscle })}</div>`
        + `<div id="dba-favpick-find">${favFindLinkHtml(p.muscle)}</div>`;
    }
  }
}
