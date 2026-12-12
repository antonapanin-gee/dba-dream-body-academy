// @ts-check
// Pure HTML renderers for catalogue cards on the home page (no I/O).
// All database values are HTML-escaped.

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

const ICON_PLUS = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 5v14M5 12h14"/></svg>';
const ICON_CHECK = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';

/**
 * Round «+» button that adds an exercise to the draft workout; once added it
 * shows a check mark (aria-pressed="true").
 * @param {{ id: string, name: string }} ex @param {boolean} added
 */
export function addButton(ex, added) {
  const label = added ? 'Добавлено в тренировку' : 'Добавить в тренировку';
  return `<button type="button" class="dba-add" data-add-exercise="${esc(ex.id)}" data-name="${esc(ex.name)}"`
    + ` aria-pressed="${added}" aria-label="${label}: ${esc(ex.name)}" title="${label}">${added ? ICON_CHECK : ICON_PLUS}</button>`;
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
 * @param {{ id: string, name: string, name_en?: string | null, owner_id?: string | null,
 *           default_sets?: number | null, default_reps?: number | null, default_notes?: string | null, muscle_group?: string | null, equipment?: string | null,
 *           description?: string | null, source?: string | null }} ex
 * @param {{ addable?: boolean, added?: boolean }} [opts]  addable: show the «+» button
 */
export function exerciseCard(ex, opts = {}) {
  const addable = typeof opts === 'object' && !!opts.addable;
  const tags = [ex.muscle_group, ex.equipment].flatMap((t) => String(t || '').split(', ')).filter(Boolean).map((t) => `<span class="tag">${esc(t)}</span>`).join('');
  const own = !!ex.owner_id;
  const target = targetText(ex.default_sets, ex.default_reps);
  return `<article class="dba-card${addable ? ' dba-card--add' : ''}${own ? ' dba-card--own' : ''}" data-kind="exercise" data-id="${esc(ex.id)}"`
    + `${ex.source ? ` data-source="${esc(ex.source)}"` : ''}${own ? ' data-own="true"' : ''}>`
    + `<b>${esc(ex.name)}</b>`
    + (own ? `<div><span class="tag dba-own-tag">Моё упражнение</span>${target ? `<span class="tag">${esc(target)}</span>` : ''}</div>` : '')
    + (own && ex.default_notes ? `<div class="mut dba-desc">${esc(ex.default_notes)}</div>` : '')
    + (ex.name_en && ex.name_en !== ex.name ? `<span class="mut" lang="en">${esc(ex.name_en)}</span>` : '')
    + (tags ? `<div>${tags}</div>` : '')
    + (ex.description ? `<div class="mut dba-desc">${esc(ex.description)}</div>` : '')
    + (addable ? addButton(ex, !!opts.added) : '')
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

