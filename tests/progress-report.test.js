import test from 'node:test';
import assert from 'node:assert/strict';
import { createFakeSupabase } from './fake-supabase.js';
import {
  REPORT_SECTIONS, reportPeriod, reportDefaultSections, reportSectionList, reportPeriodProblem, reportErrorMessage,
  reportDate, reportDeltaText, reportFileName, reportFormHtml, reportSheetHtml, reportExportsHtml,
  getProgressReport, logReportExport, listReportExports,
} from '../js/supabase/progress-report.js';

/** @returns {import('../js/supabase/progress-report.js').ProgressReport} */
const report = (over = {}) => /** @type {any} */ ({
  client: { id: 'c1', full_name: 'Анна <Петрова>' }, trainer: { id: 't1', full_name: 'Иван' },
  period: { from: '2026-11-24', to: '2026-12-21' }, generated_at: '2026-12-21T10:00:00Z',
  summary: { planned: 3, completed: 2, skipped: 1, adherence_pct: 67, tonnage_kg: 2350, weight_start: 70, weight_end: 67.5, weight_delta: -2.5 },
  weight: [{ measured_at: '2026-11-25T08:00:00Z', weight_kg: 70 }, { measured_at: '2026-12-20T08:00:00Z', weight_kg: 67.5 }],
  exercises: [{ name: 'Присед', times: 2, first: { on: '2026-11-26', sets: 3, top_weight: 50, top_reps: 8, plan_weight: 50 },
    last: { on: '2026-12-19', sets: 3, top_weight: 62.5, top_reps: 6, plan_weight: 60 }, best: { on: '2026-12-19', weight: 62.5, reps: 6 } }],
  weeks: [{ week_start: '2026-11-23', planned: 1, completed: 1, tonnage_kg: 1000 }, { week_start: '2026-12-14', planned: 2, completed: 1, tonnage_kg: 1350 }],
  photos: null, photos_hidden: false, package: null, ...over,
});

test('reportPeriod: last N weeks up to today, inclusive (local dates)', () => {
  const today = new Date(2026, 11, 21);
  assert.deepEqual(reportPeriod('4', today), { from: '2026-11-24', to: '2026-12-21' });
  assert.deepEqual(reportPeriod('12', today), { from: '2026-09-29', to: '2026-12-21' });
  assert.deepEqual(reportPeriod('bogus', today), reportPeriod('4', today));
});

test('sections: photos and package off by default; summary always on', () => {
  const d = reportDefaultSections();
  assert.equal(d.photos, false);
  assert.equal(d.package, false);
  assert.deepEqual(reportSectionList(d), ['summary', 'weight', 'exercises', 'weeks']);
  assert.deepEqual(reportSectionList(/** @type {any} */ ({ photos: true })), ['summary', 'photos']);
  assert.deepEqual(REPORT_SECTIONS, ['summary', 'weight', 'exercises', 'weeks', 'photos', 'package']);
});

test('reportPeriodProblem / reportErrorMessage', () => {
  assert.equal(reportPeriodProblem('2026-12-01', '2026-12-21'), null);
  assert.match(String(reportPeriodProblem('', '2026-12-21')), /даты/);
  assert.match(String(reportPeriodProblem('2026-12-21', '2026-12-01')), /раньше/);
  assert.match(String(reportPeriodProblem('2025-01-01', '2026-12-21')), /года/);
  assert.equal(reportPeriodProblem('2025-12-21', '2026-12-21'), null);
  assert.match(reportErrorMessage({ code: '42501' }), /активному тренеру/);
  assert.match(reportErrorMessage({ code: '22023' }), /период/);
  assert.match(reportErrorMessage(new Error('boom')), /Не удалось/);
});

test('reportDate / reportDeltaText / reportFileName', () => {
  assert.equal(reportDate('2026-12-01'), '1 декабря 2026');
  assert.equal(reportDate(null), '');
  assert.equal(reportDeltaText(-2.5), '−2,5 кг');
  assert.equal(reportDeltaText(1), '+1 кг');
  assert.equal(reportDeltaText(0), 'без изменений');
  assert.equal(reportDeltaText(null), '—');
  assert.equal(reportFileName(report()), 'DBA-otchet-Anna-Petrova-2026-11-24-2026-12-21.pdf');
  assert.equal(reportFileName(/** @type {any} */ ({ client: { full_name: 'Щукина Юлия-Ёлка' }, period: { from: 'a', to: 'b' } })), 'DBA-otchet-Shchukina-Yuliya-Elka-a-b.pdf');
  assert.equal(reportFileName(/** @type {any} */ ({ client: null, period: { from: 'a', to: 'b' } })), 'DBA-otchet-client-a-b.pdf');
});

test('reportFormHtml: presets, custom dates, disabled summary, print only when ready', () => {
  const ui = { preset: '4', from: '2026-11-24', to: '2026-12-21', sections: reportDefaultSections() };
  const html = reportFormHtml(ui);
  assert.match(html, /data-report-form/);
  assert.match(html, /<option value="4" selected>/);
  assert.match(html, /name="sec-summary" checked disabled/);
  assert.doesNotMatch(html, /name="sec-photos" checked/);
  assert.doesNotMatch(html, /data-report-(print|download)/);
  assert.doesNotMatch(html, /id="report-from"/);
  const custom = reportFormHtml({ ...ui, preset: 'custom', canExport: true, message: 'Готово <ok>' });
  assert.match(custom, /id="report-from"[^>]*value="2026-11-24"/);
  assert.match(custom, /data-report-download[^>]*>Скачать PDF/);
  assert.match(custom, /data-report-print[^>]*>Печать</);
  assert.match(custom, /Готово &lt;ok&gt;/);
});

test('reportSheetHtml: escaped, sections follow the ticks, no photos / package by default', () => {
  const html = reportSheetHtml(report(), { sections: reportDefaultSections() });
  assert.match(html, /data-report-client>Анна &lt;Петрова&gt;/);
  assert.match(html, /data-report-done>2</);
  assert.match(html, /из 3 тренировки/);
  assert.match(html, /67 %/);
  assert.match(html, /data-report-delta>−2,5 кг/);
  assert.match(html, /data-report-sec="weight"/);
  assert.match(html, /<svg class="report-chart"/);
  assert.equal((html.match(/data-report-exercise/g) || []).length, 1);
  assert.match(html, /62,5 кг × 6/);
  assert.doesNotMatch(html, /data-report-sec="photos"/);
  assert.doesNotMatch(html, /data-report-sec="package"/);
  assert.match(html, /Конфиденциально/);
  const lean = reportSheetHtml(report(), { sections: { ...reportDefaultSections(), weight: false, exercises: false, weeks: false } });
  assert.match(lean, /data-report-sec="summary"/);
  assert.doesNotMatch(lean, /data-report-sec="(weight|exercises|weeks)"/);
});

test('reportSheetHtml: photos when ticked (signed URL), hidden notice, package', () => {
  const photos = { count: 2, first: { id: 'f1', taken_on: '2026-11-25', angle: 'front', storage_path: 'c1/a.jpg' },
    last: { id: 'f2', taken_on: '2026-12-20', angle: 'front', storage_path: 'c1/b.jpg' } };
  const sections = { ...reportDefaultSections(), photos: true, package: true };
  const html = reportSheetHtml(report({ photos, package: { title: 'Пакет 8', sessions_total: 8, sessions_used: 3, starts_on: '2026-12-01', ends_on: null, paid_at: null } }),
    { sections, photoUrls: { 'c1/a.jpg': 'https://x/a?t=1&s=2' } });
  assert.match(html, /<img src="https:\/\/x\/a\?t=1&amp;s=2"[^>]*data-report-photo="f1"/);
  assert.match(html, /нет фото/);
  assert.match(html, /использовано 3 из 8; не оплачен/);
  const hidden = reportSheetHtml(report({ photos_hidden: true }), { sections });
  assert.match(hidden, /data-report-photos-hidden/);
  assert.doesNotMatch(hidden, /<img/);
  assert.match(reportSheetHtml(report(), { sections }), /Активного пакета нет/);
});

test('reportExportsHtml', () => {
  assert.match(reportExportsHtml([]), /data-report-exports-empty/);
  const html = reportExportsHtml([{ generated_by_name: 'Иван <T>', created_at: '2026-12-21T09:00:00Z', period_from: '2026-11-24', period_to: '2026-12-21', sections: ['summary', 'photos'] }]);
  assert.match(html, /Иван &lt;T&gt;/);
  assert.match(html, /Сводка, Фото «до \/ после»/);
});

test('service calls: rpc args and the journal query', async () => {
  const sb = createFakeSupabase({ results: { 'rpc:get_progress_report': [{ data: report(), error: null }], 'rpc:log_report_export': [{ data: 'e1', error: null }] } });
  const r = await getProgressReport(sb, { clientId: 'c1', from: '2026-11-24', to: '2026-12-21', photos: true });
  assert.equal(r.summary.completed, 2);
  assert.deepEqual(sb.calls[0], { type: 'rpc', fn: 'get_progress_report', args: { p_client_id: 'c1', p_from: '2026-11-24', p_to: '2026-12-21', p_photos: true, p_package: false } });
  assert.equal(await logReportExport(sb, { clientId: 'c1', from: '2026-11-24', to: '2026-12-21', sections: { ...reportDefaultSections(), weeks: false, package: true } }), 'e1');
  assert.deepEqual(sb.calls[1].args.p_sections, ['summary', 'weight', 'exercises', 'package']);
  const sb2 = createFakeSupabase({ results: { 'from:report_exports': [{ data: [{ id: 'e1' }], error: null }] } });
  assert.deepEqual(await listReportExports(sb2, 'c1'), [{ id: 'e1' }]);
  assert.equal(sb2.calls[0].table, 'report_exports');
});

test('reportFormHtml: the club report has no photo box and says what it never carries', () => {
  const ui = { preset: '4', from: '2026-11-24', to: '2026-12-21', sections: { summary: true, weight: true, exercises: true, weeks: true, photos: false, package: false }, noPhotos: true };
  const html = reportFormHtml(/** @type {any} */ (ui));
  assert.doesNotMatch(html, /name="sec-photos"/);
  assert.match(html, /name="sec-weight"/);
  assert.match(html, /Отчёт для клуба: анкета, медицинский блок, фото и переписка в него не попадают/);
});
