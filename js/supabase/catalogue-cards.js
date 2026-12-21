// @ts-check
// Pure HTML renderers for catalogue cards on the home page (no I/O).
// All database values are HTML-escaped.
import { MUSCLE_GROUPS, MAX_OWN_GROUPS, groupLabels, groupsOf } from './muscle-groups.js';

/** @param {unknown} v */
export function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] || c));
}

/** @param {unknown} n */
function num(n) {
  const x = Number(n);
  return Number.isFinite(x) ? String(Math.round(x * 10) / 10).replace('.', ',') : '—';
}

const STAR = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 3.4l2.6 5.6 6.1.7-4.5 4.2 1.2 6-5.4-3-5.4 3 1.2-6-4.5-4.2 6.1-.7z"/></svg>';

/**
 * ★ on a catalogue card: adds / removes the exercise from favourites.
 * @param {{ id: string, name: string }} ex @param {boolean} on
 */
export function favStarButton(ex, on) {
  const label = on ? 'Убрать из избранного' : 'Добавить в избранное';
  return `<button type="button" class="dba-fav" data-fav-exercise="${esc(ex.id)}" data-name="${esc(ex.name)}"`
    + ` aria-pressed="${on}" aria-label="${label}: ${esc(ex.name)}" title="${label}">${STAR}</button>`;
}

/**
 * «4 × 12» / «3 подхода» / «12 повт.» / '' for a set/rep target.
 * @param {number | null | undefined} sets @param {number | null | undefined} reps
 */
export function targetText(sets, reps) {
  if (sets && reps) return `${sets} × ${reps}`;
  if (sets) return `${sets} подх.`;
  if (reps) return `${reps} повт.`;
  return '';
}

/**
 * Muscle-group chips (checkboxes, at most `max` ticked; the others are disabled
 * once the limit is reached). `picked` is in picking order: the first is the
 * main group.
 * @param {{ name: string, idPrefix: string, picked?: string[], max?: number, legend?: string }} p
 */
export function groupChipsHtml({ name, idPrefix, picked = [], max = MAX_OWN_GROUPS, legend = 'Группы мышц' }) {
  const full = picked.length >= max;
  return `<fieldset class="dba-chips" data-group-chips="${esc(name)}"><legend>${esc(legend)} <span class="mut">(до ${max}; первая — основная)</span></legend>`
    + MUSCLE_GROUPS.map((g) => {
      const at = picked.indexOf(g.code);
      const on = at >= 0;
      return `<label class="dba-chip${on ? ' on' : ''}${on && at === 0 ? ' main' : ''}" for="${esc(idPrefix)}-${g.code}">`
        + `<input type="checkbox" id="${esc(idPrefix)}-${g.code}" name="${esc(name)}" value="${g.code}"${on ? ' checked' : ''}${!on && full ? ' disabled' : ''}>`
        + `${esc(g.name)}</label>`;
    }).join('')
    + '</fieldset>';
}

/**
 * Inline editor of an own exercise's muscle groups (inside its card).
 * @param {{ id: string, name: string }} ex @param {string[]} picked @param {{ busy?: boolean, error?: string }} [p]
 */
export function groupEditorHtml(ex, picked, p = {}) {
  return `<form class="dba-group-edit" data-group-edit="${esc(ex.id)}">`
    + groupChipsHtml({ name: 'groups', idPrefix: `dba-ge-${ex.id}`, picked, legend: `Группы мышц: ${ex.name}` })
    + `<p class="dba-own-msg" role="alert">${esc(p.error || '')}</p>`
    + `<div class="dba-build-actions"><button class="pri" type="submit"${p.busy ? ' disabled' : ''}>Сохранить группы</button>`
    + '<button type="button" data-group-cancel>Отмена</button></div></form>';
}

/**
 * @param {{ id: string, name: string, name_en?: string | null, owner_id?: string | null,
 *           default_sets?: number | null, default_reps?: number | null, default_notes?: string | null, muscle_group?: string | null,
 *           muscle_groups?: string[] | null, equipment?: string | null, description?: string | null, source?: string | null }} ex
 * @param {{ favable?: boolean, favorite?: boolean, editGroups?: boolean, extraHtml?: string }} [opts]  favable: show the ★ (favourites) button;
 *   editGroups: the viewer owns the exercise and may set its muscle groups; extraHtml: trusted markup added
 *   before the ★ (раунд 4, п. 3: «▶ Видео-пример» built by exercise-video.js, values escaped there)
 */
export function exerciseCard(ex, opts = {}) {
  const favable = typeof opts === 'object' && !!opts.favable;
  const tags = [...groupLabels(ex), ...String(ex.equipment || '').split(', ')].filter(Boolean).map((t) => `<span class="tag">${esc(t)}</span>`).join('');
  const own = !!ex.owner_id;
  const hasGroups = groupsOf(ex).length > 0;
  const groupBtn = own && opts.editGroups
    ? `<button type="button" class="dba-group-btn${hasGroups ? '' : ' dba-group-btn--none'}" data-own-groups="${esc(ex.id)}">${hasGroups ? 'Изменить группы мышц' : 'Указать группу мышц'}</button>`
    : '';
  const target = targetText(ex.default_sets, ex.default_reps);
  return `<article class="dba-card${favable ? ' dba-card--fav' : ''}${own ? ' dba-card--own' : ''}" data-kind="exercise" data-id="${esc(ex.id)}"`
    + `${ex.source ? ` data-source="${esc(ex.source)}"` : ''}${own ? ' data-own="true"' : ''}>`
    + `<b>${esc(ex.name)}</b>`
    + (own ? `<div><span class="tag dba-own-tag">Моё упражнение</span>${target ? `<span class="tag">${esc(target)}</span>` : ''}</div>` : '')
    + (own && ex.default_notes ? `<div class="mut dba-desc">${esc(ex.default_notes)}</div>` : '')
    + (ex.name_en && ex.name_en !== ex.name ? `<span class="mut" lang="en">${esc(ex.name_en)}</span>` : '')
    + (tags ? `<div>${tags}</div>` : '')
    + (own && opts.editGroups && !hasGroups ? '<div class="mut dba-nogroup">Без группы мышц — не видно в фильтрах по группам.</div>' : '')
    + groupBtn
    + (ex.description ? `<div class="mut dba-desc">${esc(ex.description)}</div>` : '')
    + (typeof opts === 'object' && opts.extraHtml ? opts.extraHtml : '')
    + (favable ? favStarButton(ex, !!opts.favorite) : '')
    + '</article>';
}

/**
 * @param {{ id: string, name: string, brand?: string | null, calories_per_100g: number,
 *           protein_per_100g: number, fat_per_100g: number, carbs_per_100g: number }} f
 */
export function foodCard(f) {
  return `<article class="dba-card" data-kind="food" data-id="${esc(f.id)}">`
    + `<b>${esc(f.name)}</b>${f.brand ? ` <span class="mut">${esc(f.brand)}</span>` : ''}`
    + `<div class="dba-kbju"><span><b>${num(f.calories_per_100g)}</b> ккал</span>`
    + `<span>Б ${num(f.protein_per_100g)}</span><span>Ж ${num(f.fat_per_100g)}</span><span>У ${num(f.carbs_per_100g)}</span></div>`
    + '<div class="mut">на 100 г</div></article>';
}

