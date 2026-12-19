// @ts-check
// DBA-M08 раунд 2, правка 2 (owner-approved 2026-12-19): the current week in the MIDDLE of
// «Недели: выполнено / запланировано» and «Тоннаж по неделям» — 5 weeks back, the current one,
// 5 weeks ahead (get_trainee_progress, migration 20261219100000). Both rows use the same column
// grid, so every tonnage bar sits under its week; the current week stays highlighted and future
// weeks show what is planned. On a phone the rows scroll sideways and the page centres the
// current week when it opens (index.html: centerWeekStrips()).
import { esc } from './catalogue-cards.js';

/**
 * Centre the window on the current week: keep at most 5 weeks on each side of it (an older
 * payload had 12 weeks ending with the current one — then only the past half is there).
 * @param {any[]} weeks
 */
export function centeredWeeks(weeks) {
  const list = Array.isArray(weeks) ? weeks : [];
  const cur = list.findIndex((w) => w?.is_current);
  if (cur < 0) return list.slice(-11);
  return list.slice(Math.max(0, cur - 5), cur + 6);
}

const weekKind = (/** @type {any} */ w) => (w?.is_current ? 'current' : w?.is_future ? 'future' : 'past');

/**
 * @param {any[]} weeks
 * @param {{ dayLabel: (d: any) => string }} o
 */
export function weeksStripHtml(weeks, { dayLabel }) {
  const list = centeredWeeks(weeks);
  if (!list.length) return '';
  const cols = `style="grid-template-columns:repeat(${list.length},minmax(58px,1fr))"`;
  const cells = list.map((w) => {
    const kind = weekKind(w);
    const label = kind === 'current' ? 'эта неделя' : esc(dayLabel(w.week_start));
    const value = kind === 'future'
      ? (Number(w.scheduled) ? `<b>план ${esc(w.scheduled)}</b>` : '<span class="mut">—</span>')
      : `<b>${esc(Number(w.completed) || 0)}/${esc(Number(w.scheduled) || 0)}</b>`;
    return `<div class="wk-cell wk-${kind}" title="Неделя с ${esc(dayLabel(w.week_start))}"${kind === 'current' ? ' data-wk-current aria-current="date"' : ''}><div class="wk-date">${label}</div>${value}</div>`;
  }).join('');
  const max = Math.max(1, ...list.map((w) => Number(w.tonnage_kg) || 0));
  const bars = list.map((w) => {
    const kind = weekKind(w);
    const t = Number(w.tonnage_kg) || 0;
    const h = t ? Math.max(4, Math.round((t / max) * 100)) : 0;
    return `<div class="wk-bar wk-${kind}" title="${esc(dayLabel(w.week_start))}: ${esc(Math.round(t))} кг"${kind === 'current' ? ' data-wk-current' : ''}><div class="wk-bar-fill" style="height:${h}%"></div><div class="wk-bar-val">${t ? esc(Math.round(t)) : ''}</div></div>`;
  }).join('');
  return `<h3>Недели: выполнено / запланировано</h3><div class="wk-scroll" data-wk-scroll><div class="wk-grid" ${cols}>${cells}</div></div>
<h3>Тоннаж по неделям, кг</h3><div class="wk-scroll" data-wk-scroll><div class="wk-grid wk-bars" ${cols}>${bars}</div></div>`;
}
