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

/**
 * @param {{ id: string, name: string, name_en?: string | null, muscle_group?: string | null, equipment?: string | null,
 *           description?: string | null, source?: string | null }} ex
 */
export function exerciseCard(ex) {
  const tags = [ex.muscle_group, ex.equipment].flatMap((t) => String(t || '').split(', ')).filter(Boolean).map((t) => `<span class="tag">${esc(t)}</span>`).join('');
  return `<article class="dba-card" data-kind="exercise" data-id="${esc(ex.id)}"${ex.source ? ` data-source="${esc(ex.source)}"` : ''}>`
    + `<b>${esc(ex.name)}</b>`
    + (ex.name_en && ex.name_en !== ex.name ? `<span class="mut" lang="en">${esc(ex.name_en)}</span>` : '')
    + (tags ? `<div>${tags}</div>` : '')
    + (ex.description ? `<div class="mut dba-desc">${esc(ex.description)}</div>` : '')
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

