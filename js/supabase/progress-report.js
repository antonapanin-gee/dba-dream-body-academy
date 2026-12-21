// @ts-check
// Раунд 3, этап 3 — DBA-M18 «Отчёт о прогрессе» (migration 20261221090000, flag `progressReports`).
//   * The trainer (client card → «Отчёт о прогрессе», #/trainees/<id>/report) or the client
//     (#/client/report) picks a period (4 / 8 / 12 weeks or own dates) and the sections,
//     sees the report as an A4 sheet and prints it / saves it as PDF. Every export is written to
//     report_exports (the client sees who exported their report).
//   * Never in the report: the questionnaire (medical block), the chat. Photos only when ticked
//     (off by default, owner's decision 2026-12-21); the package only when ticked.
// Service functions take the supabase client first; the rest are pure (browser.js PURE).
import { unwrap } from './client.js';

/** @param {unknown} s */
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => /** @type {Record<string, string>} */ ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export const REPORT_SECTIONS = /** @type {const} */ (['summary', 'weight', 'exercises', 'weeks', 'photos', 'package']);
/** @typedef {typeof REPORT_SECTIONS[number]} ReportSection */
/** @typedef {Record<ReportSection, boolean>} ReportSections */
export const REPORT_SECTION_LABELS = /** @type {Record<ReportSection, string>} */ ({
  summary: 'Сводка', weight: 'Вес', exercises: 'Рабочие веса', weeks: 'Недели', photos: 'Фото «до / после»', package: 'Пакет занятий',
});
export const REPORT_PRESETS = /** @type {const} */ (['4', '8', '12', 'custom']);

/**
 * @typedef {{ on: string, sets: number, top_weight: number | null, top_reps: number | null, plan_weight: number | null }} ReportExec
 * @typedef {{ id: string, taken_on: string, angle: string, storage_path: string }} ReportPhoto
 * @typedef {{ client: { id: string, full_name: string | null } | null, trainer: { id: string, full_name: string | null } | null,
 *   period: { from: string, to: string }, generated_at: string,
 *   summary: { planned: number, completed: number, skipped: number, adherence_pct: number | null, tonnage_kg: number,
 *     weight_start: number | null, weight_end: number | null, weight_delta: number | null },
 *   weight: Array<{ measured_at: string, weight_kg: number }>,
 *   exercises: Array<{ name: string, times: number, first: ReportExec, last: ReportExec, best: { on: string, weight: number | null, reps: number | null } }>,
 *   weeks: Array<{ week_start: string, planned: number, completed: number, tonnage_kg: number }>,
 *   photos: { count: number, first: ReportPhoto, last: ReportPhoto } | null, photos_hidden: boolean,
 *   package: { title: string, sessions_total: number, sessions_used: number, starts_on: string, ends_on: string | null, paid_at: string | null } | null }} ProgressReport
 */

// ------------------------------------------------------------------ service

/**
 * @param {any} sb
 * @param {{ clientId: string, from: string, to: string, photos?: boolean, pkg?: boolean }} p
 * @returns {Promise<ProgressReport>}
 */
export async function getProgressReport(sb, { clientId, from, to, photos = false, pkg = false }) {
  return unwrap(await sb.rpc('get_progress_report', { p_client_id: clientId, p_from: from, p_to: to, p_photos: !!photos, p_package: !!pkg }));
}

/** @param {any} sb @param {{ clientId: string, from: string, to: string, sections: ReportSections }} p @returns {Promise<string>} */
export async function logReportExport(sb, { clientId, from, to, sections }) {
  return unwrap(await sb.rpc('log_report_export', { p_client_id: clientId, p_from: from, p_to: to, p_sections: reportSectionList(sections) }));
}

/** The journal of exports of one client's reports (the client: all; the trainer: their own). @param {any} sb @param {string} clientId */
export async function listReportExports(sb, clientId) {
  return unwrap(await sb.from('report_exports').select('id, generated_by, generated_by_name, period_from, period_to, sections, kind, created_at')
    .eq('client_id', clientId).order('created_at', { ascending: false }).limit(50)) || [];
}

// ------------------------------------------------------------------ pure

/** @param {Date} d */
function isoDate(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Period for a preset: the last N weeks up to today (local). @param {string} preset @param {Date} [today] */
export function reportPeriod(preset, today = new Date()) {
  const weeks = Number(preset) || 4;
  const from = new Date(today.getFullYear(), today.getMonth(), today.getDate() - weeks * 7 + 1);
  return { from: isoDate(from), to: isoDate(today) };
}

/** Defaults: everything but photos and the package. @returns {ReportSections} */
export function reportDefaultSections() {
  return { summary: true, weight: true, exercises: true, weeks: true, photos: false, package: false };
}

/** @param {Partial<ReportSections>} s @returns {ReportSection[]} */
export function reportSectionList(s) {
  return REPORT_SECTIONS.filter((k) => k === 'summary' || !!s?.[k]);
}

/** A problem with the chosen period, or null. @param {string} from @param {string} to */
export function reportPeriodProblem(from, to) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from || '') || !/^\d{4}-\d{2}-\d{2}$/.test(to || '')) return 'Укажите даты периода';
  if (to < from) return 'Конец периода раньше начала';
  if ((Date.parse(to) - Date.parse(from)) / 864e5 > 366) return 'Период — не больше года';
  return null;
}

/** @param {any} err */
export function reportErrorMessage(err) {
  const code = err?.code || '';
  const msg = String(err?.message || err || '');
  if (code === '42501' || /only the client or their active trainer/.test(msg)) return 'Отчёт доступен только клиенту и его активному тренеру';
  if (code === '22023' || /period/.test(msg)) return 'Проверьте период: начало раньше конца, не больше года';
  return 'Не удалось сформировать отчёт. Попробуйте ещё раз.';
}

const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
/** «20 декабря 2026» @param {string | null | undefined} day */
export function reportDate(day) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(day || ''));
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : '';
}
/** «20.12» @param {string} day */
export const reportShortDate = (day) => { const m = /^\d{4}-(\d{2})-(\d{2})/.exec(day || ''); return m ? `${m[2]}.${m[1]}` : ''; };
/** @param {number | null | undefined} n @param {number} [digits] */
export const reportNumber = (n, digits = 1) => (n === null || n === undefined || Number.isNaN(Number(n)) ? '—'
  : Number(n).toLocaleString('ru-RU', { maximumFractionDigits: digits }));
/** «−2,5 кг» / «+1 кг» / «без изменений» @param {number | null | undefined} d */
export function reportDeltaText(d) {
  if (d === null || d === undefined) return '—';
  if (Number(d) === 0) return 'без изменений';
  return `${Number(d) > 0 ? '+' : '−'}${reportNumber(Math.abs(Number(d)))} кг`;
}
/** @param {number} n */
export const reportWorkoutsWord = (n) => {
  const t = Math.abs(n) % 100; const o = t % 10;
  if (t > 10 && t < 20) return 'тренировок';
  return o === 1 ? 'тренировка' : o >= 2 && o <= 4 ? 'тренировки' : 'тренировок';
};

const TRANSLIT = /** @type {Record<string, string>} */ ({
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p',
  р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
});
/**
 * The file name, ASCII only (a non-ASCII download name falls back to «download» in some browsers):
 * «DBA-otchet-Anna-Petrova-2026-11-24-2026-12-21.pdf». @param {ProgressReport} r
 */
export function reportFileName(r) {
  const latin = [...String(r?.client?.full_name || '')].map((c) => {
    const low = c.toLowerCase(), t = TRANSLIT[low];
    if (t === undefined) return c;
    return c !== low && t ? t[0].toUpperCase() + t.slice(1) : t;
  }).join('');
  const name = latin.replace(/[^A-Za-z0-9 _-]+/g, '').trim().replace(/\s+/g, '-') || 'client';
  return `DBA-otchet-${name}-${r?.period?.from || ''}-${r?.period?.to || ''}.pdf`;
}

/**
 * The controls above the sheet: period and sections.
 * @param {{ preset: string, from: string, to: string, sections: ReportSections, busy?: boolean, message?: string, canExport?: boolean, exporting?: boolean, noPhotos?: boolean }} ui
 */
export function reportFormHtml(ui) {
  const opt = (v, t) => `<option value="${v}"${ui.preset === v ? ' selected' : ''}>${t}</option>`;
  const box = (k) => `<label class="pkg-check report-check"><input type="checkbox" name="sec-${k}"${ui.sections[k] ? ' checked' : ''}${k === 'summary' ? ' disabled' : ''}> ${esc(REPORT_SECTION_LABELS[k])}</label>`;
  const busy = ui.busy ? ' disabled' : '';
  return `<form class="card report-controls" data-report-form>
 <div class="row report-period">
  <label for="report-preset">Период</label>
  <select id="report-preset" name="preset">${opt('4', '4 недели')}${opt('8', '8 недель')}${opt('12', '12 недель')}${opt('custom', 'Свои даты')}</select>
  ${ui.preset === 'custom' ? `<label for="report-from">с</label><input id="report-from" name="from" type="date" value="${esc(ui.from)}">
  <label for="report-to">по</label><input id="report-to" name="to" type="date" value="${esc(ui.to)}">` : `<span class="mut" data-report-range>${esc(reportDate(ui.from))} — ${esc(reportDate(ui.to))}</span>`}
 </div>
 <fieldset class="report-sections"><legend>Разделы</legend>${REPORT_SECTIONS.filter((k) => !(ui.noPhotos && k === 'photos')).map(box).join('')}</fieldset>
 <p class="mut">${ui.noPhotos ? 'Отчёт для клуба: анкета, медицинский блок, фото и переписка в него не попадают.' : 'Медицинский блок анкеты и переписка в отчёт не попадают. Фото — только если отмечено.'}</p>
 <div class="row"><button class="pri" type="submit"${busy}>Сформировать</button>
 ${ui.canExport ? `<button type="button" data-report-download${ui.exporting || ui.busy ? ' disabled' : ''}>Скачать PDF</button>
 <button type="button" data-report-print${ui.exporting || ui.busy ? ' disabled' : ''}>Печать</button>` : ''}</div>
 ${ui.message ? `<p class="mut report-message" role="status">${esc(ui.message)}</p>` : ''}
</form>`;
}

/** Inline SVG line of the weight points. @param {ProgressReport['weight']} points */
function weightSvg(points) {
  if (!points || points.length < 2) return '';
  const w = 520, h = 140, pad = 24;
  const ys = points.map((p) => Number(p.weight_kg));
  const min = Math.min(...ys), max = Math.max(...ys), span = max - min || 1;
  const xy = points.map((p, i) => [pad + (i * (w - 2 * pad)) / (points.length - 1), h - pad - ((Number(p.weight_kg) - min) * (h - 2 * pad)) / span]);
  const path = xy.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  return `<svg class="report-chart" viewBox="0 0 ${w} ${h}" role="img" aria-label="Вес за период">
  <path d="${path}" fill="none" stroke="#5f8f1c" stroke-width="2.5"/>
  ${xy.map(([x, y]) => `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3.5" fill="#5f8f1c"/>`).join('')}
  <text x="${pad}" y="14" font-size="11" fill="#5b5f55">${esc(reportNumber(max))} кг</text><text x="${pad}" y="${h - 6}" font-size="11" fill="#5b5f55">${esc(reportNumber(min))} кг</text>
 </svg>`;
}

/** Bars of the weeks: done of due. @param {ProgressReport['weeks']} weeks */
function weeksSvg(weeks) {
  if (!weeks?.length) return '';
  const w = 520, h = 120, pad = 20, bw = Math.min(40, (w - 2 * pad) / weeks.length - 6);
  const max = Math.max(1, ...weeks.map((x) => Number(x.planned)));
  return `<svg class="report-chart" viewBox="0 0 ${w} ${h}" role="img" aria-label="Тренировки по неделям">
  ${weeks.map((x, i) => {
    const cx = pad + i * ((w - 2 * pad) / weeks.length);
    const ph = (Number(x.planned) / max) * (h - 2 * pad), dh = (Number(x.completed) / max) * (h - 2 * pad);
    return `<rect x="${cx.toFixed(1)}" y="${(h - pad - ph).toFixed(1)}" width="${bw.toFixed(1)}" height="${ph.toFixed(1)}" fill="#e2e6dc"/>
  <rect x="${cx.toFixed(1)}" y="${(h - pad - dh).toFixed(1)}" width="${bw.toFixed(1)}" height="${dh.toFixed(1)}" fill="#9fc92e"/>
  <text x="${cx.toFixed(1)}" y="${h - 5}" font-size="10" fill="#5b5f55">${esc(reportShortDate(x.week_start))}</text>`;
  }).join('')}
 </svg>`;
}

/** @param {ReportExec | null | undefined} e */
const execText = (e) => (e ? `${esc(reportNumber(e.top_weight))} кг × ${esc(e.top_reps ?? '—')} · ${esc(e.sets)} подх. <span class="mut">${esc(reportShortDate(e.on))}</span>` : '—');

/**
 * The report as an A4 sheet (screen preview and print).
 * @param {ProgressReport} r
 * @param {{ sections: ReportSections, photoUrls?: Record<string, string>, generatedOn?: string }} o
 */
export function reportSheetHtml(r, { sections, photoUrls = {}, generatedOn = '' }) {
  if (!r) return '';
  const s = r.summary || /** @type {any} */ ({});
  const parts = [];
  parts.push(`<header class="report-head"><div class="report-brand">DBA <span>· Dream Body Academy</span></div>
  <h2 data-report-title>Отчёт о прогрессе</h2>
  <p class="report-who"><b data-report-client>${esc(r.client?.full_name || 'Клиент')}</b>${r.trainer?.full_name ? ` · тренер ${esc(r.trainer.full_name)}` : ''}</p>
  <p class="mut">Период: ${esc(reportDate(r.period?.from))} — ${esc(reportDate(r.period?.to))}</p></header>`);
  parts.push(`<section class="report-sec" data-report-sec="summary"><h3>Сводка</h3><div class="report-kpis">
  <div><b data-report-done>${esc(s.completed ?? 0)}</b><span>из ${esc(s.planned ?? 0)} ${reportWorkoutsWord(Number(s.planned ?? 0))}</span></div>
  <div><b>${s.adherence_pct === null || s.adherence_pct === undefined ? '—' : esc(s.adherence_pct) + ' %'}</b><span>выполнено</span></div>
  <div><b>${esc(reportNumber(s.tonnage_kg, 0))} кг</b><span>тоннаж</span></div>
  <div><b data-report-delta>${esc(reportDeltaText(s.weight_delta))}</b><span>вес${s.weight_start !== null && s.weight_start !== undefined ? ` ${esc(reportNumber(s.weight_start))} → ${esc(reportNumber(s.weight_end))} кг` : ''}</span></div>
 </div>${s.skipped ? `<p class="mut">Пропущено: ${esc(s.skipped)}</p>` : ''}</section>`);
  if (sections.weight) {
    parts.push(`<section class="report-sec" data-report-sec="weight"><h3>Вес</h3>${r.weight?.length
      ? `${weightSvg(r.weight)}<table class="report-table"><tr><th>Дата</th><th>Вес</th></tr>${r.weight.map((p) => `<tr><td>${esc(reportDate(String(p.measured_at).slice(0, 10)))}</td><td>${esc(reportNumber(p.weight_kg))} кг</td></tr>`).join('')}</table>`
      : '<p class="mut">За период замеров веса нет.</p>'}</section>`);
  }
  if (sections.exercises) {
    parts.push(`<section class="report-sec" data-report-sec="exercises"><h3>Рабочие веса</h3>${r.exercises?.length
      ? `<table class="report-table"><tr><th>Упражнение</th><th>Раз</th><th>В начале</th><th>В конце</th><th>План</th><th>Лучший</th></tr>${r.exercises.map((x) => `<tr data-report-exercise>
   <td>${esc(x.name)}</td><td>${esc(x.times)}</td><td>${execText(x.first)}</td><td>${execText(x.last)}</td>
   <td>${x.last?.plan_weight === null || x.last?.plan_weight === undefined ? '—' : esc(reportNumber(x.last.plan_weight)) + ' кг'}</td>
   <td>${x.best?.weight === null || x.best?.weight === undefined ? '—' : `${esc(reportNumber(x.best.weight))} кг × ${esc(x.best.reps ?? '—')}`}</td></tr>`).join('')}</table>`
      : '<p class="mut">За период выполненных упражнений нет.</p>'}</section>`);
  }
  if (sections.weeks) {
    parts.push(`<section class="report-sec" data-report-sec="weeks"><h3>Недели</h3>${weeksSvg(r.weeks)}
  <table class="report-table"><tr><th>Неделя с</th><th>Выполнено / план</th><th>Тоннаж</th></tr>${(r.weeks || []).map((w) => `<tr><td>${esc(reportDate(w.week_start))}</td><td>${esc(w.completed)} / ${esc(w.planned)}</td><td>${esc(reportNumber(w.tonnage_kg, 0))} кг</td></tr>`).join('')}</table></section>`);
  }
  if (sections.photos) {
    const ph = r.photos;
    const img = (p, cap) => {
      const src = p && photoUrls[p.storage_path];
      return `<figure>${src ? `<img src="${esc(src)}" alt="${esc(cap)}" data-report-photo="${esc(p.id)}">` : '<div class="report-photo-missing">нет фото</div>'}<figcaption>${esc(cap)}${p ? ` · ${esc(reportDate(p.taken_on))}` : ''}</figcaption></figure>`;
    };
    parts.push(`<section class="report-sec" data-report-sec="photos"><h3>Фото «до / после»</h3>${r.photos_hidden
      ? '<p class="mut" data-report-photos-hidden>Клиент скрыл фотографии от тренера.</p>'
      : ph ? `<div class="report-photos">${img(ph.first, 'До')}${ph.count > 1 ? img(ph.last, 'После') : ''}</div>` : '<p class="mut">За период фотографий нет.</p>'}</section>`);
  }
  if (sections.package) {
    const p = r.package;
    parts.push(`<section class="report-sec" data-report-sec="package"><h3>Пакет занятий</h3>${p
      ? `<p><b>${esc(p.title)}</b>: использовано ${esc(p.sessions_used)} из ${esc(p.sessions_total)}${p.ends_on ? `, до ${esc(reportDate(p.ends_on))}` : ''}; ${p.paid_at ? 'оплачен' : 'не оплачен'}</p>`
      : '<p class="mut">Активного пакета нет.</p>'}</section>`);
  }
  parts.push(`<footer class="report-foot">Сформировано в DBA ${esc(generatedOn || reportDate(String(r.generated_at || '').slice(0, 10)))} · Конфиденциально</footer>`);
  return `<article class="report-sheet" data-report-sheet>${parts.join('\n')}</article>`;
}

/** The client's journal «Кто выгружал мои отчёты». @param {Array<any>} rows */
export function reportExportsHtml(rows) {
  if (!rows?.length) return '<p class="mut" data-report-exports-empty>Отчёты ещё никто не выгружал.</p>';
  return `<ul class="report-exports" data-report-exports>${rows.map((x) => `<li><b>${esc(x.generated_by_name || 'Пользователь')}</b> · ${esc(reportDate(String(x.created_at).slice(0, 10)))}
   <span class="mut">${x.kind === 'link' ? 'ссылка на отчёт · ' : ''}период ${esc(reportDate(x.period_from))} — ${esc(reportDate(x.period_to))}; ${esc((x.sections || []).map((k) => REPORT_SECTION_LABELS[/** @type {ReportSection} */ (k)] || k).join(', '))}</span></li>`).join('')}</ul>`;
}
