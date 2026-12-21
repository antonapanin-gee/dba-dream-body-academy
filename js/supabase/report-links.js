// @ts-check
// Раунд 4, этап 2, пункт 6 (owner-approved 2026-12-21), дополнение DBA-M18: «Ссылка на отчёт».
// The client shares a SNAPSHOT of their progress report by a link that opens without signing in
// (report.html#t=<token>). Data: create_report_link / revoke_report_link / get_shared_report and the
// table report_links (migration 20261221170000). The token is returned once and lives only in the
// URL fragment (never sent to a server by the browser). Photos never go by link.
import { unwrap } from './client.js';
import { esc } from './catalogue-cards.js';
import { REPORT_SECTION_LABELS, reportDate } from './progress-report.js';

/** How long a link lives (days); 14 by default (owner: «предлагаем 14 дней, максимум 30»). */
export const REPORT_LINK_DAYS = /** @type {const} */ ([7, 14, 30]);
export const DEFAULT_LINK_DAYS = 14;
/** Sections a link may carry, in report order (no photos). */
export const LINK_SECTIONS = /** @type {const} */ (['summary', 'weight', 'exercises', 'weeks', 'package']);

/**
 * @typedef {{ id: string, client_id: string, created_by: string | null, period_from: string, period_to: string,
 *   sections: string[], expires_at: string, revoked_at: string | null, view_count: number, last_viewed_at: string | null,
 *   created_at: string }} ReportLink
 */

/** @param {any} err */
const missing = (err) => !!err && ['PGRST202', 'PGRST205', '42883', '42P01'].includes(err.code);

/**
 * The sections of a link from the report form's ticks (summary always, photos never).
 * @param {Record<string, boolean> | null | undefined} sections @returns {string[]}
 */
export function linkSections(sections) {
  return LINK_SECTIONS.filter((k) => k === 'summary' || !!sections?.[k]);
}

/**
 * The report screen's ticks for a shared report (photos off).
 * @param {string[] | null | undefined} list @returns {Record<string, boolean>}
 */
export function sectionsFromList(list) {
  const set = new Set(Array.isArray(list) ? list : []);
  return { summary: true, weight: set.has('weight'), exercises: set.has('exercises'), weeks: set.has('weeks'), photos: false, package: set.has('package') };
}

/**
 * Create a link to the current report. Returns { id, token, expires_at, sections } — the token only now.
 * @param {any} sb @param {{ clientId: string, from: string, to: string, sections: Record<string, boolean>, days?: number }} p
 */
export async function createReportLink(sb, { clientId, from, to, sections, days = DEFAULT_LINK_DAYS }) {
  return unwrap(await sb.rpc('create_report_link', { p_client_id: clientId, p_from: from, p_to: to, p_sections: linkSections(sections), p_days: days }));
}

/**
 * The links to one client's report (the client sees all). null = the server has no links yet.
 * @param {any} sb @param {string} clientId @returns {Promise<ReportLink[] | null>}
 */
export async function listReportLinks(sb, clientId) {
  const res = await sb.from('report_links')
    .select('id, client_id, created_by, period_from, period_to, sections, expires_at, revoked_at, view_count, last_viewed_at, created_at')
    .eq('client_id', clientId).order('created_at', { ascending: false }).limit(50);
  if (missing(res?.error)) return null;
  return unwrap(res) || [];
}

/** @param {any} sb @param {string} id */
export async function revokeReportLink(sb, id) {
  return unwrap(await sb.rpc('revoke_report_link', { p_id: id }));
}

/**
 * The shared report behind a token (anyone): { report, sections, expires_at, created_at }.
 * @param {any} sb @param {string} token
 */
export async function getSharedReport(sb, token) {
  return unwrap(await sb.rpc('get_shared_report', { p_token: token }));
}

// ------------------------------------------------------------------ pure

/**
 * The public address of a link: <site>/report.html#t=<token>.
 * @param {string} pageHref the current page (location.href) @param {string} token
 */
export function reportLinkUrl(pageHref, token) {
  const u = new URL('report.html', pageHref);
  u.search = '';
  u.hash = `t=${token}`;
  return u.toString();
}

/** The token from report.html's fragment (#t=…); '' when there is none. @param {string} hash */
export function tokenFromHash(hash) {
  const m = /(?:^#|&)t=([A-Za-z0-9_-]{43})(?:&|$)/.exec(String(hash || ''));
  return m ? m[1] : '';
}

/** active / expired / revoked. @param {Pick<ReportLink, 'expires_at' | 'revoked_at'>} l @param {Date} [now] */
export function linkState(l, now = new Date()) {
  if (l.revoked_at) return 'revoked';
  return Date.parse(l.expires_at) > now.getTime() ? 'active' : 'expired';
}

/** «до 4 января, 14:05». @param {string} iso */
export function linkExpiryText(iso) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }).format(d);
}

/** «3 открытия». @param {number} n */
export function viewsText(n) {
  const v = Math.max(0, Number(n) || 0), d = v % 10, h = v % 100;
  const w = d === 1 && h !== 11 ? 'открытие' : d >= 2 && d <= 4 && (h < 12 || h > 14) ? 'открытия' : 'открытий';
  return `${v} ${w}`;
}

/** A readable message for errors of the link calls. @param {any} err */
export function reportLinkErrorMessage(err) {
  const code = err?.cause?.code || err?.code || '';
  const msg = String(err?.message || err || '');
  if (code === 'P0002') return 'Ссылка недействительна: её отозвали, срок истёк или адрес скопирован не полностью.';
  if (code === '42501') return 'Ссылку на отчёт может создать только сам клиент.';
  if (/20 links/.test(msg)) return 'Действует уже 20 ссылок — отзовите старую, чтобы создать новую.';
  if (code === '22023') return 'Проверьте период и разделы отчёта.';
  return msg || 'Не удалось выполнить действие со ссылкой.';
}

/**
 * The «Ссылка на отчёт» block under the report form (the client).
 * @param {{ days?: number, busy?: boolean, created?: { url: string, expires_at: string } | null, message?: string,
 *   photosTicked?: boolean, canShare?: boolean, ready?: boolean }} ui
 */
export function reportLinkFormHtml(ui) {
  const days = ui.days || DEFAULT_LINK_DAYS;
  const options = REPORT_LINK_DAYS.map((d) => `<option value="${d}"${d === days ? ' selected' : ''}>${d} дней</option>`).join('');
  const created = ui.created
    ? `<div class="report-link-made" data-report-link-made><p>Ссылка готова, действует до <b>${esc(linkExpiryText(ui.created.expires_at))}</b>. Скопируйте её сейчас — потом адрес не показывается.</p>
   <input type="text" readonly value="${esc(ui.created.url)}" data-report-link-url aria-label="Ссылка на отчёт" onfocus="this.select()">
   <div class="report-link-actions"><button type="button" class="pri" data-report-link-copy>Копировать</button>${ui.canShare ? '<button type="button" data-report-link-share>Поделиться</button>' : ''}</div></div>`
    : '';
  return `<section class="card report-link" data-report-link><h2>Ссылка на отчёт</h2>
  <p class="mut">Отчёт откроется по ссылке без входа — ровно таким, как сейчас (новые данные по ссылке не появятся). Фото «до / после» по ссылке не показываются никогда. Ссылку можно отозвать в любой момент.</p>
  ${ui.photosTicked ? '<p class="mut" data-report-link-photos>Фото в ссылку не войдут.</p>' : ''}
  <div class="report-link-row"><label>Срок <select data-report-link-days>${options}</select></label>
  <button type="button" class="pri" data-report-link-create${ui.busy || !ui.ready ? ' disabled' : ''}>${ui.busy ? 'Создаём…' : 'Создать ссылку'}</button></div>
  ${ui.message ? `<p class="session-message" role="alert">${esc(ui.message)}</p>` : ''}${created}</section>`;
}

/**
 * The list of links to the client's report: period, sections, created, expiry, openings, «Отозвать».
 * @param {ReportLink[]} rows @param {{ busyId?: string, now?: Date, selfId?: string }} [opts]
 */
export function reportLinksHtml(rows, { busyId = '', now = new Date(), selfId = '' } = {}) {
  if (!rows.length) return '<p class="mut" data-report-links-empty>Ссылок на отчёт пока нет.</p>';
  const label = { active: 'действует', expired: 'срок истёк', revoked: 'отозвана' };
  return `<ul class="report-links" data-report-links>${rows.map((l) => {
    const st = linkState(l, now);
    const who = l.created_by && selfId && l.created_by !== selfId ? ' · создал тренер' : '';
    return `<li data-report-link-row="${esc(l.id)}" data-state="${st}"><div><b>${esc(reportDate(l.period_from))} — ${esc(reportDate(l.period_to))}</b>
   <span class="tag tag-link-${st}">${label[st]}</span></div>
   <div class="mut">${esc((l.sections || []).map((k) => /** @type {Record<string, string>} */ (REPORT_SECTION_LABELS)[k] || k).join(', '))}</div>
   <div class="mut">Создана ${esc(reportDate(String(l.created_at).slice(0, 10)))}${who}${st === 'active' ? ` · до ${esc(linkExpiryText(l.expires_at))}` : ''} · ${esc(viewsText(l.view_count))}</div>
   ${st === 'active' ? `<button type="button" data-report-link-revoke="${esc(l.id)}"${busyId === l.id ? ' disabled' : ''}>${busyId === l.id ? 'Отзываем…' : 'Отозвать'}</button>` : ''}</li>`;
  }).join('')}</ul>`;
}
